import { EmbedBuilder, type Client, type GuildChannel } from "discord.js";
import { prisma, type AuditLog } from "@ng/db";
import { formatDate, getSettings, isException, routeAudit, typeLabel, type LogKind } from "@ng/core";
import { reportError } from "./errors.js";
import { env } from "./env.js";
import { decorate, withBrandFiles } from "./brand.js";
import { ensureMentionPermission } from "./exceptions.js";

const INTERVAL_MS = 5_000;
const BATCH = 20;
const MAX_TRIES = 5;

const COLORS: Record<LogKind, number> = {
  errors: 0xed4245, join: 0x57f287, promote: 0x3ba55d, demote: 0xed4245,
  warnings: 0xfee75c, blacklist: 0x23272a, leaves: 0x5865f2, maintenance: 0x99aab5, leaveRequests: 0x5865f2,
};

const SOURCE: Record<string, string> = { DISCORD: "דיסקורד", WEB: "אתר", SYSTEM: "מערכת", IMPORT: "ייבוא" };

/** כל כמה שניות: שולח שורות חדשות מ-AuditLog לערוץ הלוג המתאים. */
export function startAuditRelay(client: Client) {
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    relayOnce(client).catch((e) => reportError("ממסר לוגים", e)).finally(() => { running = false; });
  }, INTERVAL_MS);
}

export async function relayOnce(client: Client) {
  const rows = await prisma.auditLog.findMany({
    where: { postedAt: null, postTries: { lt: MAX_TRIES } },
    orderBy: { createdAt: "asc" },
    take: BATCH,
  });
  if (!rows.length) return;
  // Dry-Run: לא שולחים לערוצי הלוג. מסמנים כנשלח, כדי שהלוגים של תקופת הבדיקה לא יוצפו אחר כך
  if (env.dryRun()) {
    console.log(`[dry-run] ${rows.length} log entries not posted`);
    await prisma.auditLog.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { postedAt: new Date() } });
    return;
  }
  const [{ logChannels, exceptionsChannelId, exceptionsRoleId }, ranks] = await Promise.all([getSettings(), prisma.rankConfig.findMany()]);
  const levels = Object.fromEntries(ranks.map((r) => [r.key, r.level]));
  const rankName = Object.fromEntries(ranks.map((r) => [r.key, r.displayName]));

  for (const row of rows) {
    const kind = routeAudit(row, levels);
    const channelId = kind ? logChannels[kind] : null;
    // חריג (רשימה שחורה, עיכוב דרגה, קידום מוקדם): עותק לערוץ החריגים עם תיוג, בנוסף ללוג הרגיל
    if (exceptionsChannelId && isException(row)) {
      await relayException(client, row, kind ?? "maintenance", rankName, exceptionsChannelId, exceptionsRoleId);
    }
    if (!kind || !channelId) {
      // לא נשלח (כפילות / אין ערוץ מוגדר): מסמנים כדי לא לחזור עליו
      await prisma.auditLog.update({ where: { id: row.id }, data: { postedAt: new Date() } });
      continue;
    }
    try {
      const ch = await client.channels.fetch(channelId);
      if (!ch?.isTextBased() || !("send" in ch)) throw new Error(`ערוץ הלוג ${channelId} לא נמצא או שאין גישה`);
      await ch.send(withBrandFiles({ embeds: [await buildEmbed(row, kind, rankName)], allowedMentions: { parse: [] } }));
      await prisma.auditLog.update({ where: { id: row.id }, data: { postedAt: new Date() } });
    } catch (e) {
      const tries = row.postTries + 1;
      await prisma.auditLog.update({ where: { id: row.id }, data: { postTries: tries } });
      if (tries >= MAX_TRIES) await reportError(`ממסר לוגים · ${row.action} · ערוץ ${kind}`, e);
    }
  }
}

/** עותק של הכרטיס לערוץ החריגים. פעם אחת לכל שורה (גם אם הלוג הרגיל נשלח שוב). כשל מדווח, לא עוצר. */
async function relayException(
  client: Client, row: AuditLog, kind: LogKind, rankName: Record<string, string>, channelId: string, roleId: string | null,
) {
  const key = `exception:${row.id}`;
  if (await prisma.notificationLog.findUnique({ where: { key } })) return;
  try {
    const ch = await client.channels.fetch(channelId);
    if (!ch?.isTextBased() || !("send" in ch)) throw new Error(`ערוץ החריגים ${channelId} לא נמצא או שאין גישה`);
    if (roleId && "permissionOverwrites" in ch) await ensureMentionPermission(ch as GuildChannel);
    const embed = await buildEmbed(row, kind, rankName);
    const early = ((row.payload ?? {}) as { early?: { daysInRank: number; minDays: number } }).early;
    if (early) embed.addFields({ name: "⚠️ קידום לפני זמן המינימום", value: `${early.daysInRank} ימים בדרגה מתוך ${early.minDays} הנדרשים` });
    await ch.send(withBrandFiles({
      ...(roleId ? { content: `<@&${roleId}>` } : {}),
      embeds: [embed],
      allowedMentions: roleId ? { roles: [roleId] } : { parse: [] },
    }));
    await prisma.notificationLog.create({ data: { key } });
  } catch (e) {
    await reportError(`ערוץ החריגים · ${row.action}`, e);
  }
}

async function buildEmbed(row: AuditLog, kind: LogKind, rankName: Record<string, string>): Promise<EmbedBuilder> {
  const p = (row.payload ?? {}) as Record<string, unknown>;
  const rank = (k: unknown) => rankName[String(k)] ?? String(k ?? "-");
  const date = (v: unknown) => (v ? formatDate(new Date(String(v))) : null);
  const target = row.target && /^\d+$/.test(row.target) ? row.target : null;
  const staff = target ? await prisma.staffMember.findUnique({ where: { discordId: target } }) : null;
  const warnType = (t: unknown) => (t ? typeLabel(t as never) : "-");

  let title = row.action;
  const fields: { name: string; value: string; inline?: boolean }[] = [];
  switch (row.action) {
    case "staff.add": title = "📥 נכנס לצוות"; fields.push({ name: "דרגה", value: rank(p.rank), inline: true }); break;
    case "staff.setrank":
      title = kind === "promote" ? "⬆️ העלאה בדרגה" : "⬇️ הורדה בדרגה";
      fields.push({ name: "דרגה", value: `${rank(p.from)} ← ${rank(p.to)}`, inline: true });
      break;
    case "staff.remove":
      title = "📤 הוסר מהצוות";
      fields.push({ name: "דרגה", value: rank(p.rank), inline: true });
      if (p.via === "role-removed") fields.push({ name: "איך", value: "רול הדרגה הורד ידנית", inline: true });
      break;
    case "channel.archive": title = "📦 החדר האישי הועבר לארכיון"; break;
    case "channel.delete": title = "🗑️ החדר האישי נמחק"; break;
    case "channel.keep": title = "📁 החדר האישי נשאר"; break;
    case "warn.give":
      title = `⚠️ אזהרה ${p.number ? `#${p.number}` : ""} ניתנה`;
      fields.push({ name: "סוג", value: warnType(p.type), inline: true }, { name: "סיבה", value: String(p.reason ?? "-") });
      fields.push({ name: "תרד", value: date(p.expiresAt) ?? "ללא תפוגה", inline: true });
      break;
    case "warn.remove":
      title = `✅ אזהרה ${p.number ? `#${p.number}` : ""} הוסרה`;
      fields.push({ name: "סוג", value: warnType(p.type), inline: true }, { name: "האזהרה", value: String(p.reason ?? "-") });
      if (p.why) fields.push({ name: "סיבת ההסרה", value: String(p.why) });
      break;
    case "warn.expire":
      title = `⌛ אזהרה ${p.number ? `#${p.number}` : ""} ירדה (פג תוקף)`;
      fields.push({ name: "סוג", value: warnType(p.type), inline: true }, { name: "האזהרה", value: String(p.reason ?? "-") });
      break;
    case "blacklist.add":
      title = `⛔ נוסף לרשימה השחורה #${p.number ?? ""}`;
      fields.push({ name: "עד", value: date(p.expiresAt) ?? "לתמיד", inline: true });
      if (p.rank) fields.push({ name: "היה בצוות", value: rank(p.rank), inline: true });
      fields.push({ name: "סיבה", value: String(p.reason ?? "-") });
      break;
    case "blacklist.lift":
      title = `✅ הורד מהרשימה השחורה #${p.number ?? ""}`;
      fields.push({ name: "החסימה", value: String(p.reason ?? "-") });
      if (p.why) fields.push({ name: "סיבת ההורדה", value: String(p.why) });
      break;
    case "blacklist.expire":
      title = `⌛ החסימה ברשימה השחורה הסתיימה #${p.number ?? ""}`;
      fields.push({ name: "החסימה", value: String(p.reason ?? "-") });
      break;
    case "rankhold.add":
      title = `⏸️ קידום עוכב #${p.number ?? ""}`;
      fields.push({ name: "עד", value: date(p.expiresAt) ?? "לתמיד", inline: true }, { name: "סיבה", value: String(p.reason ?? "-") });
      break;
    case "rankhold.lift":
      title = `▶️ עיכוב קידום הוסר #${p.number ?? ""}`;
      fields.push({ name: "העיכוב", value: String(p.reason ?? "-") });
      if (p.why) fields.push({ name: "סיבת ההסרה", value: String(p.why) });
      break;
    case "rankhold.expire":
      title = `⏯️ עיכוב קידום הסתיים #${p.number ?? ""}`;
      fields.push({ name: "העיכוב", value: String(p.reason ?? "-") });
      break;
    case "leave.add":
      title = "🗓️ היעדרות חדשה";
      fields.push({ name: "מתאריך", value: date(p.fromDate) ?? "-", inline: true }, { name: "עד", value: date(p.toDate) ?? "-", inline: true });
      if (p.reason) fields.push({ name: "סיבה", value: String(p.reason) });
      break;
    case "leave.end": title = "🔙 היעדרות הסתיימה מוקדם"; break;
    case "leave.start":
      title = "🗓️ היעדרות התחילה";
      fields.push({ name: "עד", value: date(p.toDate) ?? "-", inline: true });
      break;
    case "leave.request":
      title = `📝 בקשת היעדרות #${p.number ?? ""}`;
      fields.push({ name: "מתאריך", value: date(p.fromDate) ?? "-", inline: true }, { name: "עד", value: date(p.toDate) ?? "-", inline: true });
      if (p.reason) fields.push({ name: "סיבה", value: String(p.reason) });
      break;
    case "leave.cancel":
      title = `🚫 בקשת היעדרות #${p.number ?? ""} בוטלה על ידי המבקש`;
      fields.push({ name: "מתאריך", value: date(p.fromDate) ?? "-", inline: true }, { name: "עד", value: date(p.toDate) ?? "-", inline: true });
      break;
    case "leave.deny":
      title = `❌ בקשת היעדרות #${p.number ?? ""} נדחתה`;
      fields.push({ name: "מתאריך", value: date(p.fromDate) ?? "-", inline: true }, { name: "עד", value: date(p.toDate) ?? "-", inline: true });
      if (p.denyReason) fields.push({ name: "סיבת הדחייה", value: String(p.denyReason) });
      break;
    case "leave.expire": title = "🔙 היעדרות הסתיימה"; fields.push({ name: "עד", value: date(p.toDate) ?? "-", inline: true }); break;
    default: {
      title = `⚙️ ${row.action.startsWith("cmd.") ? "/" + row.action.slice(4).replace(/\./g, " ") : row.action}`;
      const details = Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== "");
      if (details.length) {
        fields.push({ name: "פרטים", value: details.map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join("\n").slice(0, 1024) });
      }
    }
  }

  const embed = new EmbedBuilder().setColor(COLORS[kind]).setTitle(title.replace(/\s+/g, " ").trim()).setTimestamp(row.createdAt);
  if (target) embed.setDescription(`**חבר צוות:** <@${target}>${staff ? ` · ${staff.niceName}` : ""}`);
  else if (row.target) embed.setDescription(/^\d{17,20}$/.test(row.target) ? `<#${row.target}>` : row.target);
  embed.addFields(...fields.map((f) => ({ ...f, value: f.value.slice(0, 1024) || "-" })));
  const actor = row.actor === "system" || row.actor === "cli" ? "אוטומטי" : `<@${row.actor}>`;
  embed.addFields({ name: "בוצע על ידי", value: `${actor} · ${SOURCE[row.source] ?? row.source}`, inline: false });
  return decorate(embed);
}

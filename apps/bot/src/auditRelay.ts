import { EmbedBuilder, type Client, type GuildChannel } from "discord.js";
import { prisma, type AuditLog } from "@ng/db";
import { backoffMs, describeAudit, getSettings, isException, routeAudit, type LogKind } from "@ng/core";
import { reportError } from "./errors.js";
import { env } from "./env.js";
import { decorate, withBrandFiles } from "./brand.js";
import { ensureMentionPermission } from "./exceptions.js";

const INTERVAL_MS = 5_000;
const BATCH = 20;
const MAX_TRIES = 8;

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

export async function relayOnce(client: Client, now = new Date()) {
  const rows = await prisma.auditLog.findMany({
    where: { postedAt: null, postTries: { lt: MAX_TRIES }, OR: [{ nextPostAt: null }, { nextPostAt: { lte: now } }] },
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
      try {
        await relayException(client, row, kind ?? "maintenance", rankName, exceptionsChannelId, exceptionsRoleId);
      } catch (e) {
        // נכשל: השורה תישלח שוב, כולל העותק. אחרי הניסיון האחרון מדווחים וממשיכים ללוג הרגיל
        const tries = row.postTries + 1;
        if (tries >= MAX_TRIES) {
          await reportError(`ערוץ החריגים · ${row.action}`, e);
        } else {
          await prisma.auditLog.update({ where: { id: row.id }, data: { postTries: tries, nextPostAt: new Date(+now + backoffMs(tries)) } });
          continue;
        }
      }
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
      await prisma.auditLog.update({ where: { id: row.id }, data: { postTries: tries, nextPostAt: new Date(+now + backoffMs(tries)) } });
      if (tries >= MAX_TRIES) await reportError(`ממסר לוגים · ${row.action} · ערוץ ${kind}`, e);
    }
  }
}

/** עותק של הכרטיס לערוץ החריגים. פעם אחת לכל שורה (גם אם הלוג הרגיל נשלח שוב). כשל נזרק, והשורה תנוסה שוב. */
async function relayException(
  client: Client, row: AuditLog, kind: LogKind, rankName: Record<string, string>, channelId: string, roleId: string | null,
) {
  const key = `exception:${row.id}`;
  if (await prisma.notificationLog.findUnique({ where: { key } })) return;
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
}

async function buildEmbed(row: AuditLog, kind: LogKind, rankName: Record<string, string>): Promise<EmbedBuilder> {
  const target = row.target && /^\d+$/.test(row.target) ? row.target : null;
  const staff = target ? await prisma.staffMember.findUnique({ where: { discordId: target } }) : null;
  const { title, fields } = describeAudit(row, kind, rankName);

  const embed = new EmbedBuilder().setColor(COLORS[kind]).setTitle(title).setTimestamp(row.createdAt);
  if (target) embed.setDescription(`**חבר צוות:** <@${target}>${staff ? ` · ${staff.niceName}` : ""}`);
  else if (row.target) embed.setDescription(/^\d{17,20}$/.test(row.target) ? `<#${row.target}>` : row.target);
  embed.addFields(...fields.map((f) => ({ ...f, value: f.value.slice(0, 1024) || "-" })));
  const actor = row.actor === "system" || row.actor === "cli" ? "אוטומטי" : `<@${row.actor}>`;
  embed.addFields({ name: "בוצע על ידי", value: `${actor} · ${SOURCE[row.source] ?? row.source}`, inline: false });
  return decorate(embed);
}

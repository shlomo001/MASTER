import {
  SlashCommandBuilder, EmbedBuilder, MessageFlags,
  type ChatInputCommandInteraction, type AutocompleteInteraction, type GuildMember,
} from "discord.js";
import { prisma } from "@ng/db";
import {
  addLeave, addNote, addStaff, endLeave, eligibleForPromotion, formatDate, getSettings, giveWarning,
  NgError, parseLooseDate, removeStaff, removeWarning, SCORE_LABELS, setActivity, setNiceName, setNotSlot,
  setRank, typeLabel, updateRank, warningSummary, type Actor, type DiscordGateway,
} from "@ng/core";
import { env } from "./env.js";
import { buildWeeklyReport } from "./scheduler.js";
import { promptChannelDecision } from "./events.js";

const RANK_CHOICES = [
  { name: "אדמין ראשי", value: "senior_admin" },
  { name: "אדמין", value: "admin" },
  { name: "מודרייטור", value: "moderator" },
  { name: "הלפר", value: "helper" },
];
const ACTIVITY_CHOICES = [
  { name: "פעיל", value: "ACTIVE" },
  { name: "פעיל חלקית", value: "PARTIAL" },
  { name: "לא פעיל", value: "INACTIVE" },
];

export const commandData = [
  new SlashCommandBuilder().setName("staff").setDescription("ניהול צוות").setDefaultMemberPermissions(0)
    .addSubcommand((s) => s.setName("list").setDescription("רשימת הצוות")
      .addStringOption((o) => o.setName("rank").setDescription("דרגה").addChoices(...RANK_CHOICES))
      .addStringOption((o) => o.setName("activity").setDescription("פעילות").addChoices(...ACTIVITY_CHOICES)))
    .addSubcommand((s) => s.setName("view").setDescription("מצב חבר צוות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true)))
    .addSubcommand((s) => s.setName("add").setDescription("הוספת חבר צוות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("rank").setDescription("דרגה").setRequired(true).addChoices(...RANK_CHOICES))
      .addStringOption((o) => o.setName("name").setDescription("שם יפה (ברירת מחדל: שם התצוגה)"))
      .addStringOption((o) => o.setName("joined").setDescription("תאריך כניסה, למשל 19.7.2026")))
    .addSubcommand((s) => s.setName("setrank").setDescription("שינוי דרגה")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("rank").setDescription("דרגה חדשה").setRequired(true).addChoices(...RANK_CHOICES)))
    .addSubcommand((s) => s.setName("name").setDescription("שינוי שם יפה")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("name").setDescription("שם חדש").setRequired(true)))
    .addSubcommand((s) => s.setName("activity").setDescription("עדכון פעילות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("value").setDescription("פעילות").setRequired(true).addChoices(...ACTIVITY_CHOICES)))
    .addSubcommand((s) => s.setName("notslot").setDescription("סימון/ביטול 'לא סלוט'")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addBooleanOption((o) => o.setName("value").setDescription("האם לא סלוט").setRequired(true))
      .addStringOption((o) => o.setName("reason").setDescription("סיבה")))
    .addSubcommand((s) => s.setName("note").setDescription("הוספת הערה")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("text").setDescription("הערה").setRequired(true)))
    .addSubcommand((s) => s.setName("remove").setDescription("הסרה מהצוות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))),

  new SlashCommandBuilder().setName("warn").setDescription("אזהרות").setDefaultMemberPermissions(0)
    .addSubcommand((s) => s.setName("give").setDescription("מתן אזהרה")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("reason").setDescription("סיבה").setRequired(true))
      .addStringOption((o) => o.setName("type").setDescription("סוג").addChoices(
        { name: "רגילה", value: "SINGLE" }, { name: "כפולה", value: "DOUBLE" }, { name: "לפני העפה", value: "PRE_REMOVAL" }))
      .addIntegerOption((o) => o.setName("days").setDescription("ימים עד שתרד (0 = ללא תפוגה)").setMinValue(0))
      .addStringOption((o) => o.setName("until").setDescription("תאריך שבו תרד, למשל 1.12.2026")))
    .addSubcommand((s) => s.setName("remove").setDescription("הסרת אזהרה")
      .addStringOption((o) => o.setName("id").setDescription("מזהה אזהרה").setRequired(true))
      .addStringOption((o) => o.setName("why").setDescription("סיבה")))
    .addSubcommand((s) => s.setName("list").setDescription("אזהרות פעילות של חבר צוות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))),

  new SlashCommandBuilder().setName("leave").setDescription("חופשות והיעדרויות").setDefaultMemberPermissions(0)
    .addSubcommand((s) => s.setName("add").setDescription("הוספת חופשה")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("from").setDescription("מתאריך").setRequired(true))
      .addStringOption((o) => o.setName("to").setDescription("עד תאריך").setRequired(true))
      .addStringOption((o) => o.setName("reason").setDescription("סיבה")))
    .addSubcommand((s) => s.setName("end").setDescription("סיום חופשה מוקדם")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true)))
    .addSubcommand((s) => s.setName("list").setDescription("מי בחופשה עכשיו")),

  new SlashCommandBuilder().setName("promo").setDescription("קידומים").setDefaultMemberPermissions(0)
    .addSubcommand((s) => s.setName("eligible").setDescription("זכאים לקידום"))
    .addSubcommand((s) => s.setName("history").setDescription("היסטוריית דרגות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))),

  new SlashCommandBuilder().setName("config").setDescription("הגדרות דרגות").setDefaultMemberPermissions(0)
    .addSubcommand((s) => s.setName("show").setDescription("הצגת הגדרות הדרגות"))
    .addSubcommand((s) => s.setName("rank").setDescription("הגדרת דרגה")
      .addStringOption((o) => o.setName("rank").setDescription("דרגה").setRequired(true).addChoices(...RANK_CHOICES))
      .addRoleOption((o) => o.setName("role").setDescription("רול הדרגה"))
      .addChannelOption((o) => o.setName("category").setDescription("קטגוריית חדרים"))
      .addStringOption((o) => o.setName("nick_prefix").setDescription("קידומת כינוי, למשל [A]"))
      .addStringOption((o) => o.setName("channel_prefix").setDescription("קידומת שם חדר"))
      .addStringOption((o) => o.setName("display").setDescription("שם תצוגה"))
      .addIntegerOption((o) => o.setName("promo_days").setDescription("ימים מינימום לקידום").setMinValue(0))),

  new SlashCommandBuilder().setName("sync").setDescription("סנכרון כינוי/רול/חדר").setDefaultMemberPermissions(0)
    .addUserOption((o) => o.setName("user").setDescription("משתמש מסוים (ברירת מחדל: כולם)")),
  new SlashCommandBuilder().setName("report").setDescription("דוח שבועי עכשיו").setDefaultMemberPermissions(0),
  new SlashCommandBuilder().setName("status").setDescription("בדיקת תקינות הבוט").setDefaultMemberPermissions(0),
].map((c) => c.toJSON());

const isManager = (m: GuildMember | null) => {
  const id = env.managerRoleId();
  return !!m && !!id && m.roles.cache.has(id);
};

export async function handleCommand(i: ChatInputCommandInteraction, gw: DiscordGateway) {
  const member = i.member as GuildMember | null;
  if (!isManager(member)) {
    return i.reply({ content: "אין לך הרשאה להשתמש בפקודות האלה.", flags: MessageFlags.Ephemeral });
  }
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const out = await route(i, actor, gw);
    await i.editReply(out);
  } catch (e) {
    const msg = e instanceof NgError ? e.message : "שגיאה פנימית";
    if (!(e instanceof NgError)) console.error("[command]", i.commandName, e);
    await i.editReply(`❌ ${msg}`);
  }
}

type Reply = string | { content?: string; embeds?: EmbedBuilder[] };

async function route(i: ChatInputCommandInteraction, actor: Actor, gw: DiscordGateway): Promise<Reply> {
  const sub = i.options.getSubcommand(false);
  const key = `${i.commandName}.${sub}`;
  const user = i.options.getUser("user");
  switch (key) {
    case "staff.list": return staffList(i.options.getString("rank"), i.options.getString("activity"));
    case "staff.view": return staffView(user!.id);
    case "staff.add": {
      const joined = i.options.getString("joined");
      const joinedAt = joined ? parseLooseDate(joined) : undefined;
      if (joined && !joinedAt) throw new NgError("תאריך כניסה לא תקין");
      const target = await i.guild!.members.fetch(user!.id).catch(() => null);
      const name = i.options.getString("name") ?? target?.displayName ?? user!.username;
      const { sync } = await addStaff(actor, {
        discordId: user!.id, niceName: name, rankKey: i.options.getString("rank")!, joinedAt: joinedAt ?? undefined,
      }, gw);
      return `✅ <@${user!.id}> נוסף לצוות.\n${syncText(sync)}`;
    }
    case "staff.setrank": {
      const r = await setRank(actor, user!.id, i.options.getString("rank")!, gw);
      await notifyRank(gw, user!.id, r.from.displayName, r.rank.displayName);
      return `✅ הדרגה של <@${user!.id}> שונתה ל-${r.rank.displayName}.\n${syncText(r.sync)}`;
    }
    case "staff.name": {
      const r = await setNiceName(actor, user!.id, i.options.getString("name")!, gw);
      return `✅ השם עודכן.\n${syncText(r.sync)}`;
    }
    case "staff.activity":
      await setActivity(actor, user!.id, i.options.getString("value") as never);
      return "✅ הפעילות עודכנה.";
    case "staff.notslot":
      await setNotSlot(actor, user!.id, i.options.getBoolean("value")!, i.options.getString("reason") ?? undefined);
      return "✅ עודכן.";
    case "staff.note":
      await addNote(actor, user!.id, i.options.getString("text")!);
      return "✅ ההערה נוספה.";
    case "staff.remove": {
      await removeStaff(actor, user!.id);
      await promptChannelDecision(i.client, user!.id);
      return "✅ הוסר מהצוות. נשלחה להנהלה שאלה מה לעשות עם החדר האישי.";
    }
    case "warn.give": {
      const until = i.options.getString("until");
      const days = i.options.getInteger("days");
      let expiresAt: Date | null | undefined;
      if (until) {
        expiresAt = parseLooseDate(until);
        if (!expiresAt) throw new NgError("תאריך לא תקין");
      } else if (days !== null) {
        expiresAt = days === 0 ? null : new Date(Date.now() + days * 86_400_000);
      }
      const { warning, summary } = await giveWarning(actor, {
        discordId: user!.id, reason: i.options.getString("reason")!,
        type: (i.options.getString("type") as never) ?? undefined, expiresAt,
      }, gw);
      return `✅ אזהרה (${typeLabel(warning.type)}) ניתנה ל-<@${user!.id}>. ציון: ${SCORE_LABELS[summary.score]}\nמזהה: \`${warning.id}\``
        + (warning.expiresAt ? `\nתרד ב-${formatDate(warning.expiresAt)}` : "");
    }
    case "warn.remove":
      await removeWarning(actor, i.options.getString("id")!, i.options.getString("why") ?? undefined, gw);
      return "✅ האזהרה הוסרה.";
    case "warn.list": return warnList(user!.id);
    case "leave.add": {
      const from = parseLooseDate(i.options.getString("from")), to = parseLooseDate(i.options.getString("to"));
      if (!from || !to) throw new NgError("תאריך לא תקין");
      await addLeave(actor, user!.id, from, to, i.options.getString("reason") ?? undefined);
      return "✅ החופשה נרשמה.";
    }
    case "leave.end": return (await endLeave(actor, user!.id)) ? "✅ החופשה הסתיימה." : "אין חופשה פעילה.";
    case "leave.list": return leaveList();
    case "promo.eligible": return promoList();
    case "promo.history": return promoHistory(user!.id);
    case "config.show": return configShow();
    case "config.rank": return configRank(i, actor);
    case "sync.null": return syncCmd(i, gw);
    case "report.null": return buildWeeklyReport();
    case "status.null": return statusCmd(i);
  }
  throw new NgError("פקודה לא מוכרת");
}

function syncText(s?: { nickname?: string; role?: string; channel?: string; notes: string[] }): string {
  if (!s) return "";
  const parts = [`כינוי: ${s.nickname ?? "-"}`, `רול: ${s.role ?? "-"}`, `חדר: ${s.channel ?? "-"}`];
  return `\`${parts.join(" | ")}\`${s.notes.length ? "\n" + s.notes.map((n) => `• ${n}`).join("\n") : ""}`;
}

async function notifyRank(gw: DiscordGateway, id: string, from: string, to: string) {
  if ((await getSettings()).dm.rankChanged) await gw.dm(id, `הדרגה שלך שונתה: ${from} ← ${to}`);
}

async function staffList(rank: string | null, activity: string | null): Promise<Reply> {
  const members = await prisma.staffMember.findMany({
    where: { status: { not: "REMOVED" }, ...(rank ? { rankKey: rank } : {}), ...(activity ? { activity: activity as never } : {}) },
    include: { rank: true }, orderBy: [{ rank: { level: "desc" } }, { niceName: "asc" }],
  });
  if (!members.length) return "אין תוצאות.";
  const act: Record<string, string> = { ACTIVE: "🟢", PARTIAL: "🟡", INACTIVE: "🔴" };
  const lines = members.map((m) => `${act[m.activity]} <@${m.discordId}> ${m.niceName} · ${m.rank.displayName}${m.notSlot ? " · לא סלוט" : ""}${m.status === "ON_LEAVE" ? " · 🏖️" : ""}`);
  return { embeds: [new EmbedBuilder().setTitle(`צוות (${members.length})`).setDescription(lines.join("\n").slice(0, 4000))] };
}

async function staffView(discordId: string): Promise<Reply> {
  const m = await prisma.staffMember.findUnique({
    where: { discordId },
    include: { rank: true, staffNotes: { orderBy: { createdAt: "desc" }, take: 3 }, history: { orderBy: { changedAt: "desc" }, take: 5 } },
  });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const w = await warningSummary(discordId);
  const e = new EmbedBuilder().setTitle(`${m.niceName} · ${m.rank.displayName}`)
    .addFields(
      { name: "פעילות", value: { ACTIVE: "פעיל", PARTIAL: "פעיל חלקית", INACTIVE: "לא פעיל" }[m.activity], inline: true },
      { name: "אזהרות", value: `${SCORE_LABELS[w.score]} (${w.active.length} פעילות)`, inline: true },
      { name: "כניסה", value: formatDate(m.joinedAt), inline: true },
      { name: "סטטוס", value: m.status + (m.notSlot ? ` · לא סלוט${m.notSlotReason ? ` (${m.notSlotReason})` : ""}` : ""), inline: false },
      { name: "דרגות", value: m.history.map((h) => `${formatDate(h.changedAt)}: ${h.fromRank ?? "-"} ← ${h.toRank}`).join("\n") || "-" },
      { name: "הערות", value: m.staffNotes.map((n) => `• ${n.text}`).join("\n") || "-" },
    );
  return { embeds: [e] };
}

async function warnList(discordId: string): Promise<Reply> {
  const s = await warningSummary(discordId);
  if (!s.active.length) return "אין אזהרות פעילות. ציון: " + SCORE_LABELS[s.score];
  return `ציון: ${SCORE_LABELS[s.score]}\n` + s.active.map((w) =>
    `• \`${w.id}\` ${typeLabel(w.type)} - ${w.reason}${w.expiresAt ? ` (תרד ${formatDate(w.expiresAt)})` : ""}`).join("\n");
}

async function leaveList(): Promise<Reply> {
  const now = new Date();
  const ls = await prisma.leave.findMany({ where: { endedEarly: false, fromDate: { lte: now }, toDate: { gte: now } }, include: { staff: true } });
  return ls.length ? ls.map((l) => `🏖️ <@${l.staff.discordId}> עד ${formatDate(l.toDate)}${l.reason ? ` · ${l.reason}` : ""}`).join("\n") : "אף אחד לא בחופשה.";
}

async function promoList(): Promise<Reply> {
  const c = await eligibleForPromotion();
  return c.length ? c.map((x) => `⬆️ <@${x.discordId}> ${x.niceName}: ${x.rankKey} ← ${x.nextRank} (${x.daysInRank} ימים)`).join("\n") : "אין זכאים כרגע.";
}

async function promoHistory(discordId: string): Promise<Reply> {
  const m = await prisma.staffMember.findUnique({ where: { discordId }, include: { history: { orderBy: { changedAt: "asc" } } } });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  return m.history.map((h) => `${formatDate(h.changedAt)}: ${h.fromRank ?? "כניסה"} ← ${h.toRank}`).join("\n") || "אין היסטוריה.";
}

async function configShow(): Promise<Reply> {
  const rs = await prisma.rankConfig.findMany({ orderBy: { level: "desc" } });
  return rs.map((r) => `**${r.displayName}** (\`${r.key}\`)\nרול: ${r.roleId ? `<@&${r.roleId}>` : "לא הוגדר"} · קטגוריה: ${r.categoryId ? `<#${r.categoryId}>` : "לא הוגדרה"}\nקידומת כינוי: \`${r.nickPrefix}\` · קידומת חדר: \`${r.channelPrefix}\` · ימים לקידום: ${r.minDaysForPromo}`).join("\n\n");
}

async function configRank(i: ChatInputCommandInteraction, actor: Actor): Promise<Reply> {
  const patch: Record<string, unknown> = {};
  const role = i.options.getRole("role"); if (role) patch.roleId = role.id;
  const cat = i.options.getChannel("category"); if (cat) patch.categoryId = cat.id;
  const np = i.options.getString("nick_prefix"); if (np !== null) patch.nickPrefix = np;
  const cp = i.options.getString("channel_prefix"); if (cp !== null) patch.channelPrefix = cp;
  const dn = i.options.getString("display"); if (dn !== null) patch.displayName = dn;
  const pd = i.options.getInteger("promo_days"); if (pd !== null) patch.minDaysForPromo = pd;
  if (!Object.keys(patch).length) throw new NgError("לא נשלח שום שינוי");
  await updateRank(actor, i.options.getString("rank")!, patch);
  return "✅ ההגדרה עודכנה.\n\n" + (await configShow());
}

async function syncCmd(i: ChatInputCommandInteraction, gw: DiscordGateway): Promise<Reply> {
  const user = i.options.getUser("user");
  const targets = user
    ? [user.id]
    : (await prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, select: { discordId: true } })).map((m) => m.discordId);
  const lines: string[] = [];
  for (const id of targets) {
    const r = await gw.syncMember(id);
    const bad = [r.nickname, r.role, r.channel].includes("failed") || r.notes.length;
    if (user || bad) lines.push(`<@${id}>: ${syncText(r)}`);
  }
  return `סונכרנו ${targets.length}.\n${lines.join("\n")}`.slice(0, 1900);
}

async function statusCmd(i: ChatInputCommandInteraction): Promise<Reply> {
  const me = i.guild!.members.me!;
  const need = ["ManageRoles", "ManageNicknames", "ManageChannels", "SendMessages", "ViewChannel"] as const;
  const perms = need.map((p) => `${me.permissions.has(p) ? "✅" : "❌"} ${p}`).join("\n");
  const ranks = await prisma.rankConfig.findMany({ orderBy: { level: "desc" } });
  const highest = me.roles.highest.position;
  const rr = await Promise.all(ranks.map(async (r) => {
    if (!r.roleId) return `⚠️ ${r.displayName}: אין רול`;
    const role = await i.guild!.roles.fetch(r.roleId).catch(() => null);
    if (!role) return `❌ ${r.displayName}: הרול לא נמצא`;
    return role.position >= highest ? `❌ ${r.displayName}: הרול של הבוט צריך להיות מעליו` : `✅ ${r.displayName}`;
  }));
  return [
    `DB: ✅ · Dry-run: ${env.dryRun() ? "כן" : "לא"}`,
    `רול ניהול: ${env.managerRoleId() ? "✅" : "❌ MANAGER_ROLE_ID"} · ערוץ התראות: ${env.alertChannelId() ? "✅" : "❌"} · ערוץ דוחות: ${env.reportChannelId() ? "✅" : "❌"}`,
    "", perms, "", ...rr,
  ].join("\n");
}

export async function handleAutocomplete(_i: AutocompleteInteraction) {}

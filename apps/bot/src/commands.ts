import {
  ApplicationCommandType, AttachmentBuilder, ChannelType, ContextMenuCommandBuilder, SlashCommandBuilder, EmbedBuilder, MessageFlags, REST, Routes,
  type ChatInputCommandInteraction, type AutocompleteInteraction, type Guild, type GuildMember, type UserContextMenuCommandInteraction,
} from "discord.js";
import { prisma, type RankConfig } from "@ng/db";
import {
  addLeave, addNote, addStaff, extractNiceName, endLeave, eligibleForPromotion, formatDate, getSettings, giveWarning,
  NgError, parseLooseDate, removeWarning, SCORE_LABELS, setActivity, setNiceName, setNotSlot,
  setRank, typeLabel, updateRank, updateSettings, audit, evaluateActivity, latestNumbers, weekHistory, LOG_KINDS, type LogKind,
  parseRequestDate, startOfIsraelDay, endOfIsraelDay, formatDayIL, pendingLeaveRequests, warningSummary, type Actor, type DiscordGateway,
  activeBlacklist, activeWhere, addTalk, addToBlacklist, addTraining, DURATIONS, EARLY_PROMO_NOTE, isMgmtMember, listTalks, listTrainings,
  notifyRankChange, parseUserIds, untilText,
} from "@ng/core";
import { env } from "./env.js";
import { buildWeeklyReport } from "./scheduler.js";
import { detectDates } from "./detect.js";
import { reportError } from "./errors.js";
import { promoConfirmButtons, rememberPromoDetails } from "./promoConfirm.js";
import { can, canManage, commandPerm, isOwner, roleLevelOf } from "./access.js";
import { guildScope, isMainOnly, mainGuild, mainMember } from "./guilds.js";
import { ensureBotCategoryAccess } from "./gateway.js";
import { reconcileRank } from "./reconcile.js";
import { removeDepartedStaff } from "./departed.js";
import { fetchAllMembers } from "./members.js";
import { prepareExceptionsChannel } from "./exceptions.js";
import { leavePanelMessage, submitLeaveRequest } from "./leaveRequests.js";
import { sitPanelMessage } from "./sitWatch.js";
import { ensureLogChannels, LOG_KIND_LABELS } from "./logChannels.js";
import { activityEmbeds, importLeaderboardMessage } from "./leaderboard.js";
import { setupCommand } from "./setup.js";
import { expiryFrom, holdCommandBuilders, holdsAutocomplete, routeHolds } from "./holds.js";
import { removeRankRoles } from "./removal.js";
import { removalText, removeAndExpel } from "./staffRemoval.js";
import { brandEmbed, replyEmbed, replyPayload, withBrandFiles } from "./brand.js";

const ACTIVITY_CHOICES = [
  { name: "פעיל", value: "ACTIVE" },
  { name: "פעיל חלקית", value: "PARTIAL" },
  { name: "לא פעיל", value: "INACTIVE" },
];

/** השם של הפקודה בקליק הימני על משתמש */
export const STAFF_STATUS_MENU = "סטטוס צוות";

/** הפקודות, עם רשימת הדרגות מההגדרות (מהבכירה לזוטרה). דיסקורד מגביל ל-25 אפשרויות. */
export function buildCommandData(ranks: Pick<RankConfig, "key" | "displayName" | "level">[]) {
  const RANK_CHOICES = [...ranks].sort((a, b) => b.level - a.level).slice(0, 25)
    .map((r) => ({ name: r.displayName, value: r.key }));
  return [
  new SlashCommandBuilder().setName("staff").setDescription("ניהול צוות")
    .addSubcommand((s) => s.setName("list").setDescription("רשימת הצוות")
      .addStringOption((o) => o.setName("rank").setDescription("דרגה").addChoices(...RANK_CHOICES))
      .addStringOption((o) => o.setName("activity").setDescription("פעילות").addChoices(...ACTIVITY_CHOICES)))
    .addSubcommand((s) => s.setName("view").setDescription("מצב חבר צוות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true)))
    .addSubcommand((s) => s.setName("add").setDescription("הוספת חבר צוות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("rank").setDescription("דרגה").setRequired(true).addChoices(...RANK_CHOICES)))
    .addSubcommand((s) => s.setName("setrank").setDescription("שינוי דרגה")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("rank").setDescription("דרגה חדשה").setRequired(true).addChoices(...RANK_CHOICES))
      .addStringOption((o) => o.setName("reason").setDescription("סיבת השינוי").setRequired(true).setMaxLength(500))
      .addStringOption((o) => o.setName("notes").setDescription("הערות (אין? לכתוב xxx)").setRequired(true).setMaxLength(500)))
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
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("new_role").setDescription("התפקיד החדש").setRequired(true).addChoices(
        { name: "שחקן", value: "שחקן" }, { name: "אזרח", value: "אזרח" }))
      .addStringOption((o) => o.setName("reason").setDescription("סיבת ההורדה").setRequired(true).setMaxLength(500))
      .addStringOption((o) => o.setName("notes").setDescription("הערות (אין? לכתוב xxx)").setRequired(true).setMaxLength(500))
      .addStringOption((o) => o.setName("blacklist").setDescription("גם לחסום מחזרה לצוות, לכמה זמן").addChoices(
        ...DURATIONS.map((d) => ({ name: d.name, value: d.value }))))
      .addStringOption((o) => o.setName("block_reason").setDescription("סיבת החסימה (ברירת מחדל: סיבת ההורדה)").setMaxLength(300))
      .addIntegerOption((o) => o.setName("days").setDescription("חסימה מותאמת: מספר ימים").setMinValue(1))
      .addStringOption((o) => o.setName("until").setDescription("חסימה מותאמת: עד תאריך, למשל 1.12.2026"))),

  new SlashCommandBuilder().setName("warn").setDescription("אזהרות")
    .addSubcommand((s) => s.setName("give").setDescription("מתן אזהרה")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("reason").setDescription("סיבה").setRequired(true))
      .addStringOption((o) => o.setName("detail").setDescription("הסבר מפורט").setRequired(true).setMaxLength(1000))
      .addStringOption((o) => o.setName("notes").setDescription("הערות (אין? לכתוב xxx)").setRequired(true).setMaxLength(500))
      .addStringOption((o) => o.setName("type").setDescription("סוג").addChoices(
        { name: "רגילה", value: "SINGLE" }, { name: "כפולה", value: "DOUBLE" }, { name: "לפני העפה", value: "PRE_REMOVAL" }))
      .addIntegerOption((o) => o.setName("days").setDescription("ימים עד שתרד (0 = ללא תפוגה)").setMinValue(0))
      .addStringOption((o) => o.setName("until").setDescription("תאריך שבו תרד, למשל 1.12.2026")))
    .addSubcommand((s) => s.setName("remove").setDescription("הסרת אזהרה")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addStringOption((o) => o.setName("warning").setDescription("בחר מהרשימה או הקלד מספר, למשל 7").setRequired(true).setAutocomplete(true))
      .addStringOption((o) => o.setName("why").setDescription("סיבה")))
    .addSubcommand((s) => s.setName("list").setDescription("אזהרות פעילות (של אדם אחד או של כל הצוות)")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש (ריק = כל הצוות)"))),

  new SlashCommandBuilder().setName("leave").setDescription("היעדרויות")
    .addSubcommand((s) => s.setName("add").setDescription("הוספת היעדרות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))
      .addIntegerOption((o) => o.setName("days").setDescription("כמה ימים (מהיום)").setMinValue(1))
      .addStringOption((o) => o.setName("to").setDescription("או: עד תאריך, למשל 20.10.2026"))
      .addStringOption((o) => o.setName("from").setDescription("מתאריך (ברירת מחדל: היום)"))
      .addStringOption((o) => o.setName("reason").setDescription("סיבה")))
    .addSubcommand((s) => s.setName("end").setDescription("סיום היעדרות מוקדם")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true)))
    .addSubcommand((s) => s.setName("list").setDescription("מי בהיעדרות עכשיו"))
    .addSubcommand((s) => s.setName("request").setDescription("בקשת היעדרות (לכל חבר צוות). ההנהלה מאשרת")
      .addStringOption((o) => o.setName("from").setDescription("מתאריך, למשל 14.10 או 14.10.2026").setRequired(true))
      .addStringOption((o) => o.setName("to").setDescription("עד תאריך (כולל), למשל 18.10").setRequired(true))
      .addStringOption((o) => o.setName("reason").setDescription("סיבה").setRequired(true).setMaxLength(300)))
    .addSubcommand((s) => s.setName("requests").setDescription("בקשות היעדרות שממתינות לאישור"))
    .addSubcommand((s) => s.setName("panel").setDescription("פרסום הודעה עם כפתורי היעדרות לצוות (בקשה, ההיעדרויות שלי, ביטול)")
      .addChannelOption((o) => o.setName("channel").setDescription("איפה לפרסם (ברירת מחדל: הערוץ הזה)").addChannelTypes(ChannelType.GuildText))),

  new SlashCommandBuilder().setName("promo").setDescription("קידומים")
    .addSubcommand((s) => s.setName("eligible").setDescription("זכאים לקידום"))
    .addSubcommand((s) => s.setName("history").setDescription("היסטוריית דרגות")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true)))
    .addSubcommand((s) => s.setName("track").setDescription("מעקב דרגה: זמן בכל דרגה ומה חוסם קידום")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true))),

  ...holdCommandBuilders(),

  new SlashCommandBuilder().setName("talk").setDescription("התפקדות על שיחה של הנהלה עם חבר צוות")
    .addSubcommand((s) => s.setName("add").setDescription("רישום שיחה")
      .addUserOption((o) => o.setName("user").setDescription("חבר הצוות").setRequired(true))
      .addStringOption((o) => o.setName("subject").setDescription("נושא השיחה").setRequired(true).setMaxLength(300))
      .addStringOption((o) => o.setName("attendees").setDescription("חברי ההנהלה שנכחו: תיוגים או מזהים").setRequired(true).setMaxLength(1000))
      .addStringOption((o) => o.setName("notes").setDescription("הערות (אין? לכתוב xxx)").setRequired(true).setMaxLength(1000)))
    .addSubcommand((s) => s.setName("list").setDescription("השיחות האחרונות")),

  new SlashCommandBuilder().setName("training").setDescription("התפקדות על הדרכה")
    .addSubcommand((s) => s.setName("add").setDescription("רישום הדרכה")
      .addStringOption((o) => o.setName("trainees").setDescription("הנבחנים: תיוגים או מזהים").setRequired(true).setMaxLength(1500))
      .addStringOption((o) => o.setName("subject").setDescription("נושא, למשל הדרכה לצוות").setRequired(true).setMaxLength(300))
      .addStringOption((o) => o.setName("notes").setDescription("הערות (אין? לכתוב xxx)").setRequired(true).setMaxLength(500))
      .addUserOption((o) => o.setName("trainer").setDescription("חבר ההנהלה שהעביר (ברירת מחדל: אתה)")))
    .addSubcommand((s) => s.setName("list").setDescription("ההדרכות האחרונות")),

  new SlashCommandBuilder().setName("sits").setDescription("התפקדות על צפייה בסיט")
    .addSubcommand((s) => s.setName("panel").setDescription("פרסום הכפתור להתפקדות על צפייה בסיט (אדמין ומעלה מתפקד בשמו)")
      .addChannelOption((o) => o.setName("channel").setDescription("איפה לפרסם (ברירת מחדל: הערוץ הזה)").addChannelTypes(ChannelType.GuildText))),

  new SlashCommandBuilder().setName("config").setDescription("הגדרות דרגות")
    .addSubcommand((s) => s.setName("show").setDescription("הצגת הגדרות הדרגות"))
    .addSubcommand((s) => s.setName("logs").setDescription("ערוצי לוג: יצירת החסרים, או חיבור ערוץ קיים לסוג")
      .addStringOption((o) => o.setName("type").setDescription("סוג הלוג (כדי לחבר ערוץ קיים)").addChoices(
        ...LOG_KINDS.map((k) => ({ name: LOG_KIND_LABELS[k], value: k }))))
      .addChannelOption((o) => o.setName("channel").setDescription("ערוץ קיים לסוג שנבחר"))
      .addChannelOption((o) => o.setName("category").setDescription("קטגוריה לערוצים החדשים (ברירת מחדל: של ערוץ ההתראות)")
        .addChannelTypes(ChannelType.GuildCategory)))
    .addSubcommand((s) => s.setName("minimum").setDescription("מינימום שבועי לדרגה")
      .addStringOption((o) => o.setName("rank").setDescription("דרגה").setRequired(true).addChoices(...RANK_CHOICES))
      .addIntegerOption((o) => o.setName("reports").setDescription("רפורטים (R)").setMinValue(0))
      .addIntegerOption((o) => o.setName("tickets").setDescription("טיקטים").setMinValue(0)))
    .addSubcommand((s) => s.setName("activity").setDescription("הערוץ שאליו מעבירים את טבלאות הפעילות")
      .addChannelOption((o) => o.setName("channel").setDescription("הערוץ").setRequired(true)))
    .addSubcommand((s) => s.setName("staffrole").setDescription("רול שכל חבר צוות מקבל בנוסף לרול הדרגה")
      .addRoleOption((o) => o.setName("role").setDescription("הרול").setRequired(true)))
    .addSubcommand((s) => s.setName("exceptions").setDescription("ערוץ חריגים: רשימה שחורה, עיכובי דרגה וקידום מוקדם, עם תיוג (ריק = בלי)")
      .addChannelOption((o) => o.setName("channel").setDescription("הערוץ").addChannelTypes(ChannelType.GuildText))
      .addRoleOption((o) => o.setName("role").setDescription("הרול לתיוג")))
    .addSubcommand((s) => s.setName("approvals").setDescription("רול שמתויג בכל מה שמחכה לאישור הנהלה (ריק = בלי תיוג)")
      .addRoleOption((o) => o.setName("role").setDescription("הרול לתיוג")))
    .addSubcommand((s) => s.setName("access").setDescription("איזה רול רואה את כל החדרים האישיים")
      .addRoleOption((o) => o.setName("role").setDescription("הרול שיקבל גישה").setRequired(true)))
    .addSubcommand((s) => s.setName("rank").setDescription("הגדרת דרגה")
      .addStringOption((o) => o.setName("rank").setDescription("דרגה").setRequired(true).addChoices(...RANK_CHOICES))
      .addRoleOption((o) => o.setName("role").setDescription("רול הדרגה"))
      .addChannelOption((o) => o.setName("category").setDescription("קטגוריית חדרים"))
      .addStringOption((o) => o.setName("nick_prefix").setDescription("קידומת כינוי, למשל [A]"))
      .addStringOption((o) => o.setName("channel_suffix").setDescription("סיומת שם חדר, למשל admin"))
      .addStringOption((o) => o.setName("display").setDescription("שם תצוגה"))
      .addIntegerOption((o) => o.setName("promo_days").setDescription("ימים מינימום לקידום").setMinValue(0))),

  new SlashCommandBuilder().setName("activity").setDescription("פעילות לפי טבלאות הטיקטים והרפורטים")
    .addSubcommand((s) => s.setName("missing").setDescription("מי לא עבר את המינימום השבועי"))
    .addSubcommand((s) => s.setName("status").setDescription("פעילות כל הצוות באחוזים"))
    .addSubcommand((s) => s.setName("history").setDescription("היסטוריית הפעילות של חבר צוות לפי שבוע")
      .addUserOption((o) => o.setName("user").setDescription("המשתמש").setRequired(true)))
    .addSubcommand((s) => s.setName("import").setDescription("קליטת טבלה מהודעה קיימת")
      .addStringOption((o) => o.setName("message").setDescription("קישור להודעה (קליק ימני ← Copy Message Link)").setRequired(true))),

  new SlashCommandBuilder().setName("sync").setDescription("ייבוא מי שיש לו רול דרגה + סנכרון כינוי/רול/חדר")
    .addUserOption((o) => o.setName("user").setDescription("משתמש מסוים (ברירת מחדל: כולם)")),
  new SlashCommandBuilder().setName("report").setDescription("דוח שבועי עכשיו"),
  new SlashCommandBuilder().setName("status").setDescription("בדיקת תקינות הבוט"),
  new SlashCommandBuilder().setName("help").setDescription("כל הפקודות של בוט הצוות והסבר עליהן"),
  // קליק ימני על משתמש ← Apps ← "סטטוס צוות": מה ש-/staff view מראה
  new ContextMenuCommandBuilder().setName(STAFF_STATUS_MENU).setType(ApplicationCommandType.User),
  ].map((c) => c.toJSON());
}


/** "סטטוס צוות" מהקליק הימני: כמו /staff view, באותה הרשאה, בתשובה פרטית */
export async function handleStaffStatusMenu(i: UserContextMenuCommandInteraction) {
  const ephemeral = { flags: MessageFlags.Ephemeral } as const;
  if (!(await guildScope(i.guildId))) return i.reply({ ...withBrandFiles({ embeds: [replyEmbed("permission", "❌ הבוט לא פועל בשרת הזה.")] }), ...ephemeral });
  if (!(await can(await mainMember(i), commandPerm("staff", "view")!))) {
    return i.reply({ ...withBrandFiles({ embeds: [replyEmbed("permission", "❌ אין לך הרשאה לפקודה הזו.")] }), ...ephemeral });
  }
  await i.deferReply(ephemeral);
  try {
    await i.editReply(replyPayload("staff.view", await staffView(i.targetUser.id)));
  } catch (e) {
    if (e instanceof NgError && e.code === "NOT_FOUND") return i.editReply(replyPayload("staff.view", `❌ <@${i.targetUser.id}> לא בצוות.`));
    if (!(e instanceof NgError)) await reportError(`סטטוס צוות · <@${i.targetUser.id}> · על ידי <@${i.user.id}>`, e);
    await i.editReply(replyPayload("staff.view", `❌ ${e instanceof NgError ? e.message : "שגיאה פנימית (נשלחה לערוץ השגיאות)"}`));
  }
}

/** רושם את הפקודות בשרת לפי הדרגות הנוכחיות. נקרא בעלייה ואחרי שינוי שם של דרגה. */
export async function registerCommands(): Promise<number> {
  const data = buildCommandData(await prisma.rankConfig.findMany());
  const body = [...data, setupCommand];
  const rest = new REST().setToken(env.token());
  await rest.put(Routes.applicationGuildCommands(env.appId(), env.guildId()), { body });
  // בשרת השני: הכול חוץ מהפקודות שמגדירות את השרת הראשי
  const { secondGuild } = await getSettings();
  if (secondGuild.guildId) {
    await rest.put(Routes.applicationGuildCommands(env.appId(), secondGuild.guildId), { body: data.filter((c) => !isMainOnly(c.name, null)) });
  }
  return body.length;
}

export async function handleCommand(i: ChatInputCommandInteraction, gw: DiscordGateway) {
  const scope = await guildScope(i.guildId);
  const blocked = !scope ? "❌ הבוט לא פועל בשרת הזה." : scope === "second" && isMainOnly(i.commandName, i.options.getSubcommand(false)) ? "❌ הפקודה הזו עובדת רק בשרת הראשי." : null;
  if (blocked) return i.reply(withBrandFiles({ embeds: [replyEmbed("permission", blocked)], flags: MessageFlags.Ephemeral }));
  // ההרשאות והפעולות לפי השרת הראשי, גם כשהפקודה הופעלה מהשני
  const member = await mainMember(i);
  // כל פקודה לפי מטריצת ההרשאות (/leave request פתוח לכל חבר צוות)
  const need = commandPerm(i.commandName, i.options.getSubcommand(false));
  const blockToo = i.commandName === "staff" && i.options.getSubcommand(false) === "remove" && !!i.options.getString("blacklist");
  if ((need && !(await can(member, need))) || (blockToo && !(await can(member, "blacklist")))) {
    return i.reply(withBrandFiles({ embeds: [replyEmbed("permission", "❌ אין לך הרשאה לפקודה הזו.")], flags: MessageFlags.Ephemeral }));
  }
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const out = await route(i, actor, gw, { guild: await mainGuild(i.client), member: member! });
    await i.editReply(replyPayload(replyKey(i), out));
    await logMaintenanceCommand(i, actor);
  } catch (e) {
    // קידום של מי שלא היה פעיל: התראה עם אפשרות לאשר בכל זאת
    if (e instanceof NgError && e.code === "NEEDS_CONFIRM" && replyKey(i) === "staff.setrank") {
      rememberPromoDetails(i.options.getUser("user")!.id, i.options.getString("rank")!, i.user.id, {
        reason: i.options.getString("reason")!, notes: i.options.getString("notes")!,
      });
      await i.editReply({
        ...replyPayload(replyKey(i), `⚠️ ${e.message}`),
        components: [promoConfirmButtons(i.options.getUser("user")!.id, i.options.getString("rank")!, i.user.id)],
      });
      return;
    }
    const msg = e instanceof NgError ? e.message : "שגיאה פנימית (נשלחה לערוץ השגיאות)";
    if (!(e instanceof NgError)) await reportError(commandContext(i), e);
    await i.editReply(replyPayload(replyKey(i), `❌ ${msg}`));
  }
}

const replyKey = (i: ChatInputCommandInteraction) => `${i.commandName}.${i.options.getSubcommand(false)}`;

/** "/staff add · user:@x rank:admin · על ידי @y" */
function commandContext(i: ChatInputCommandInteraction): string {
  const sub = i.options.getSubcommand(false);
  const opts = (sub ? i.options.data[0]?.options ?? [] : i.options.data)
    .map((o) => `${o.name}:${o.user ? `<@${o.user.id}>` : o.role ? `<@&${o.role.id}>` : o.channel ? `<#${o.channel.id}>` : o.value}`).join(" ");
  return `/${i.commandName}${sub ? ` ${sub}` : ""}${opts ? ` · ${opts}` : ""} · על ידי <@${i.user.id}>`;
}

/** פקודות הגדרות ותחזוקה נרשמות (ונשלחות לערוץ הלוג) גם כשהן רק מציגות מידע. */
const MAINTENANCE = new Set(["config", "sync", "report", "status", "activity.import", "leave.panel", "sits.panel"]);
async function logMaintenanceCommand(i: ChatInputCommandInteraction, actor: Actor) {
  const sub = i.options.getSubcommand(false);
  if (!MAINTENANCE.has(i.commandName) && !MAINTENANCE.has(`${i.commandName}.${sub}`)) return;
  // אלה כבר נרשמות כ-rank.update עם השינוי עצמו
  if (i.commandName === "config" && (sub === "rank" || sub === "minimum")) return;
  const options = Object.fromEntries((sub ? i.options.data[0]?.options ?? [] : i.options.data).map((o) => [
    o.name, o.user ? `<@${o.user.id}>` : o.role ? `<@&${o.role.id}>` : o.channel ? `<#${o.channel.id}>` : o.value,
  ]));
  await audit(actor, `cmd.${i.commandName}${sub ? `.${sub}` : ""}`, undefined, options);
}

type Reply = string | { content?: string; embeds?: EmbedBuilder[] };

/** השרת הראשי והמפעיל בתוכו. נכון גם לפקודה שהופעלה מהשרת השני. */
interface Ctx { guild: Guild; member: GuildMember }

/** רק חבר הנהלה פעיל (או הבעלים) */
async function assertMgmt(userId: string) {
  if (!isOwner(userId) && !(await isMgmtMember(userId))) throw new NgError("רק חבר הנהלה יכול לעשות את זה", "FORBIDDEN");
}

/** מזהי משתמשים מטקסט, אחרי בדיקה שהם קיימים בדיסקורד */
async function usersFromText(i: ChatInputCommandInteraction, raw: string, what: string): Promise<string[]> {
  const ids = parseUserIds(raw);
  if (!ids.length) throw new NgError(`צריך לתייג או להדביק את המזהה של ${what}`);
  if (ids.length > 30) throw new NgError("אפשר עד 30 אנשים");
  for (const id of ids) {
    if (!(await i.client.users.fetch(id).catch(() => null))) throw new NgError(`אין בדיסקורד משתמש עם ה-ID ${id}`);
  }
  return ids;
}

async function route(i: ChatInputCommandInteraction, actor: Actor, gw: DiscordGateway, ctx: Ctx): Promise<Reply> {
  const sub = i.options.getSubcommand(false);
  const key = `${i.commandName}.${sub}`;
  const user = i.options.getUser("user");
  switch (key) {
    case "staff.list": return staffList(i.options.getString("rank"), i.options.getString("activity"));
    case "staff.view": return staffView(user!.id);
    case "staff.add": {
      // שם = השם האמיתי שלו בשרת (בלי קידומת ישנה). תאריכים = אוטומטי (חדר אישי / היום).
      const target = await ctx.guild.members.fetch(user!.id).catch(() => null);
      if (!target) throw new NgError("האדם לא נמצא בשרת");
      const name = extractNiceName(target.displayName);
      const rank = await prisma.rankConfig.findUnique({ where: { key: i.options.getString("rank")! } });
      if (!rank) throw new NgError("דרגה לא קיימת");
      const dates = await detectDates(target, rank, { live: true, niceName: name });
      const { member, sync } = await addStaff(actor, {
        discordId: user!.id, niceName: name, rankKey: rank.key,
        joinedAt: dates.joinedAt, personalChannelId: dates.personalChannelId,
      }, gw, { level: roleLevelOf(ctx.member) });
      return `✅ <@${user!.id}> צורף לצוות בדרגת **${rank.displayName}**. תאריך כניסה: ${formatDate(member.joinedAt)}${dates.notes.length ? ` (${dates.notes.join(", ")})` : ""}\n${syncText(sync)}`;
    }
    case "staff.setrank": {
      const r = await setRank(actor, user!.id, i.options.getString("rank")!, gw, {
        level: roleLevelOf(ctx.member), reason: i.options.getString("reason")!, notes: i.options.getString("notes")!,
      });
      await notifyRankChange(gw, user!.id, r.from.displayName, r.rank.displayName);
      return `✅ הדרגה של <@${user!.id}> עודכנה ל-**${r.rank.displayName}**.\n${syncText(r.sync)}`;
    }
    case "staff.name": {
      const r = await setNiceName(actor, user!.id, i.options.getString("name")!, gw);
      return `✅ השם של <@${user!.id}> עודכן.\n${syncText(r.sync)}`;
    }
    case "staff.activity":
      await setActivity(actor, user!.id, i.options.getString("value") as never);
      return `✅ סטטוס הפעילות של <@${user!.id}> עודכן.`;
    case "staff.notslot":
      await setNotSlot(actor, user!.id, i.options.getBoolean("value")!, i.options.getString("reason") ?? undefined);
      return `✅ סימון "לא סלוט" של <@${user!.id}> עודכן.`;
    case "staff.note":
      await addNote(actor, user!.id, i.options.getString("text")!);
      return `✅ ההערה נשמרה בתיק של <@${user!.id}>.`;
    case "staff.remove": {
      // חסימה קודם, כשהוא עוד בצוות (נשמרת הדרגה שלו). אחר כך הסרה ו-Kick
      const blockFor = i.options.getString("blacklist");
      const already = blockFor ? await activeBlacklist(user!.id) : null;
      const blocked = already ?? (blockFor
        ? await addToBlacklist(actor, user!.id, i.options.getString("block_reason") ?? i.options.getString("reason")!, expiryFrom(i), { notes: i.options.getString("notes")! })
        : null);
      const removal = await removeAndExpel(i, ctx.guild, actor, user!.id, !!blocked, {
        newRole: i.options.getString("new_role")!, reason: i.options.getString("reason")!, notes: i.options.getString("notes")!,
      });
      return removalText(user!.id, removal)
        + (blocked ? `\n⛔ ${already ? "כבר היה ברשימה השחורה" : "נוסף לרשימה השחורה"} (#${blocked.number}) ${untilText(blocked.expiresAt)}.` : "");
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
        detail: i.options.getString("detail")!, notes: i.options.getString("notes")!,
        type: (i.options.getString("type") as never) ?? undefined, expiresAt,
      }, gw);
      return `✅ אזהרה \`#${warning.number}\` (${typeLabel(warning.type)}) נרשמה ל-<@${user!.id}>.\nציון נוכחי: ${SCORE_LABELS[summary.score]}`
        + (warning.expiresAt ? `\nבתוקף עד: ${formatDate(warning.expiresAt)}` : "");
    }
    case "warn.remove": {
      // מהרשימה מגיע המזהה הפנימי. אפשר גם להקליד מספר: 7 או #7
      const raw = i.options.getString("warning")!.trim();
      const num = /^#?\d+$/.test(raw) ? Number(raw.replace("#", "")) : null;
      const w = await prisma.warning.findFirst({ where: num !== null ? { number: num } : { id: raw }, include: { staff: true } });
      if (!w || w.staff.discordId !== user!.id) throw new NgError("האזהרה לא נמצאה אצל המשתמש הזה. בחר מהרשימה או הקלד את המספר שלה (למשל 7)");
      await removeWarning(actor, w.id, i.options.getString("why") ?? undefined, gw);
      const after = await warningSummary(user!.id);
      return `✅ האזהרה \`#${w.number}\` (${typeLabel(w.type)}: ${w.reason}) הוסרה מ-<@${user!.id}>. ציון עכשיו: ${SCORE_LABELS[after.score]}`;
    }
    case "warn.list": return user ? warnList(user.id) : warnListAll();
    case "talk.add": {
      await assertMgmt(i.user.id);
      const t = await addTalk(actor, {
        discordId: user!.id, subject: i.options.getString("subject")!, notes: i.options.getString("notes")!,
        attendees: await usersFromText(i, i.options.getString("attendees")!, "מי שנכח בשיחה"),
      });
      return `✅ השיחה \`#${t.number}\` עם <@${user!.id}> נרשמה.`;
    }
    case "talk.list": {
      await assertMgmt(i.user.id);
      const rows = await listTalks(15);
      return rows.length ? rows.map((t) => `\`#${t.number}\` <@${t.discordId}> · ${t.subject} · ${formatDate(t.createdAt)}`).join("\n") : "עוד לא נרשמו שיחות.";
    }
    case "training.add": {
      await assertMgmt(i.user.id);
      const trainer = i.options.getUser("trainer")?.id ?? i.user.id;
      const t = await addTraining(actor, {
        trainerId: trainer, subject: i.options.getString("subject")!, notes: i.options.getString("notes")!,
        trainees: await usersFromText(i, i.options.getString("trainees")!, "הנבחנים"),
      });
      return `✅ ההדרכה \`#${t.number}\` נרשמה, עם ${t.trainees.length} נבחנים.`;
    }
    case "training.list": {
      await assertMgmt(i.user.id);
      const rows = await listTrainings(15);
      return rows.length ? rows.map((t) => `\`#${t.number}\` <@${t.trainerId}> · ${t.subject} · ${t.trainees.length} נבחנים · ${formatDate(t.createdAt)}`).join("\n") : "עוד לא נרשמו הדרכות.";
    }
    case "leave.add": {
      const fromStr = i.options.getString("from"), toStr = i.options.getString("to"), days = i.options.getInteger("days");
      const fromDay = fromStr ? parseRequestDate(fromStr) : new Date();
      if (!fromDay) throw new NgError("תאריך התחלה לא תקין. דוגמה: 14.10");
      const toDay = toStr ? parseRequestDate(toStr) : days ? new Date(fromDay.getTime() + (days - 1) * 86_400_000) : null;
      if (!toDay) throw new NgError(toStr ? "תאריך סיום לא תקין. דוגמה: 18.10" : "צריך לציין days או to");
      // ימים מלאים בשעון ישראל: מתחילת יום ההתחלה עד סוף יום הסיום
      const from = fromStr ? startOfIsraelDay(fromDay) : new Date(), to = endOfIsraelDay(toDay);
      if (to < from) throw new NgError("תאריך הסיום לפני תאריך ההתחלה");
      await addLeave(actor, user!.id, from, to, i.options.getString("reason") ?? undefined, gw);
      return `✅ ההיעדרות של <@${user!.id}> נרשמה: ${formatDayIL(from)} עד ${formatDayIL(to)}.`;
    }
    case "leave.end": return (await endLeave(actor, user!.id, gw)) ? "✅ ההיעדרות הסתיימה, והסטטוס חזר לפעיל." : "לחבר הצוות אין כרגע היעדרות פעילה.";
    case "leave.request":
      return submitLeaveRequest(i.client, actor, i.options.getString("from")!, i.options.getString("to")!, i.options.getString("reason")!);
    case "leave.panel": {
      const ch = i.options.getChannel("channel") ?? i.channel;
      const target = ch ? await i.client.channels.fetch(ch.id).catch(() => null) : null;
      if (!target?.isTextBased() || !("send" in target)) throw new NgError("אין לי גישה לערוץ הזה");
      if (env.dryRun()) return `[dry-run] הבוט במצב בדיקה ולא מפרסם הודעות. ההודעה תפורסם ב-<#${target.id}> אחרי שמצב הבדיקה יכובה.`;
      await target.send(leavePanelMessage()).catch(() => { throw new NgError("לא הצלחתי לפרסם בערוץ הזה. צריך לבוט הרשאות View Channel, Send Messages ו-Embed Links"); });
      return `✅ הודעת ההיעדרויות פורסמה ב-<#${target.id}>. חברי הצוות יכולים לבקש, לראות ולבטל היעדרויות בלחיצה.`;
    }
    case "sits.panel": {
      const ch = i.options.getChannel("channel") ?? i.channel;
      const target = ch ? await i.client.channels.fetch(ch.id).catch(() => null) : null;
      if (!target?.isTextBased() || !("send" in target)) throw new NgError("אין לי גישה לערוץ הזה");
      if (env.dryRun()) return `[dry-run] הבוט במצב בדיקה ולא מפרסם הודעות. הכפתור יפורסם ב-<#${target.id}> אחרי שמצב הבדיקה יכובה.`;
      await target.send(sitPanelMessage()).catch(() => {
        throw new NgError("לא הצלחתי לפרסם בערוץ הזה. צריך לבוט הרשאות View Channel, Send Messages, Embed Links, Attach Files ו-Manage Webhooks");
      });
      return `✅ כפתור ההתפקדות על צפייה בסיט פורסם ב-<#${target.id}>. אחרי כל התפקדות הוא יורד לתחתית הערוץ.`;
    }
    case "leave.requests": return leaveRequestsList();
    case "leave.list": return leaveList();
    case "promo.eligible": return promoList();
    case "promo.history": return promoHistory(user!.id);
    case "config.show": return configShow();
    case "config.rank": return configRank(i, actor);
    case "config.logs": {
      const type = i.options.getString("type") as LogKind | null;
      const channel = i.options.getChannel("channel");
      if (type || channel) {
        if (!type || !channel) throw new NgError("כדי לחבר ערוץ קיים צריך גם type וגם channel");
        const { logChannels } = await getSettings();
        await updateSettings({ logChannels: { ...logChannels, [type]: channel.id } });
        return `✅ לוג ${LOG_KIND_LABELS[type]} נשלח עכשיו ל-${channel}.`;
      }
      const member = i.member as GuildMember;
      if (i.guild!.ownerId !== i.user.id && !member.permissions.has("Administrator")) {
        throw new NgError("יצירת ערוצים: רק בעל השרת או אדמיניסטרטור");
      }
      const { created, existing } = await ensureLogChannels(i.guild!, i.options.getChannel("category")?.id);
      const { logChannels } = await getSettings();
      return `✅ ערוצי לוג${created.length ? ` (נוצרו ${created.length})` : ""}:\n`
        + LOG_KINDS.map((k) => `${created.includes(k) ? "🆕" : existing.includes(k) ? "✅" : "❌"} ${LOG_KIND_LABELS[k]}: ${logChannels[k] ? `<#${logChannels[k]}>` : "-"}`).join("\n");
    }
    case "config.minimum": {
      const patch: Record<string, number> = {};
      const r = i.options.getInteger("reports"); if (r !== null) patch.minReports = r;
      const t = i.options.getInteger("tickets"); if (t !== null) patch.minTickets = t;
      if (!Object.keys(patch).length) throw new NgError("לא נשלח שום שינוי");
      await updateRank(actor, i.options.getString("rank")!, patch);
      return "✅ המינימום עודכן.\n\n" + (await configShow());
    }
    case "config.activity": {
      const ch = i.options.getChannel("channel")!;
      await updateSettings({ activityChannelId: ch.id });
      return `✅ טבלאות פעילות נקלטות מ-${ch}. מעבירים (Forward) לשם את שתי הטבלאות.`;
    }
    case "activity.history": return activityHistoryReply(user!.id);
    case "activity.missing":
    case "activity.status": {
      const ev = await evaluateActivity(actor, { update: false });
      if (ev.error) return `⏳ ${ev.error}`;
      return { embeds: activityEmbeds(ev, { onlyMissing: sub === "missing" }) };
    }
    case "activity.import": {
      const link = i.options.getString("message")!.match(/channels\/\d+\/(\d+)\/(\d+)/);
      if (!link) throw new NgError("צריך קישור להודעה (קליק ימני על ההודעה ← Copy Message Link)");
      const ch = await i.client.channels.fetch(link[1]!).catch(() => null);
      const msg = ch?.isTextBased() ? await ch.messages.fetch(link[2]!).catch(() => null) : null;
      if (!msg) throw new NgError("לא מצאתי את ההודעה (או שאין לבוט גישה לערוץ)");
      const res = await importLeaderboardMessage(msg, actor);
      return { content: res.text, embeds: res.evaluation ? activityEmbeds(res.evaluation, { onlyMissing: true }) : [] };
    }
    case "config.staffrole": {
      const role = i.options.getRole("role")!;
      if ("managed" in role && role.managed) throw new NgError("זה רול של בוט/אינטגרציה, אי אפשר לתת אותו לאנשים");
      await updateSettings({ staffBaseRoleIds: [role.id] });
      return `✅ כל חבר צוות יקבל גם את ${role}.\nלהחלה על הצוות הקיים: \`/sync\``;
    }
    case "config.exceptions": {
      const ch = i.options.getChannel("channel");
      const role = i.options.getRole("role");
      await updateSettings({ exceptionsChannelId: ch?.id ?? null, exceptionsRoleId: ch ? role?.id ?? null : null });
      if (!ch) return "✅ ערוץ החריגים בוטל.";
      const problem = await prepareExceptionsChannel(i.client);
      return `✅ חריגים (רשימה שחורה, עיכובי דרגה וקידום לפני זמן המינימום) יישלחו גם ל-<#${ch.id}>${role ? ` עם תיוג ${role}` : ""}.`
        + (problem ? `\n⚠️ לא הצלחתי לתת לבוט הרשאת תיוג בערוץ: ${problem}` : "");
    }
    case "config.approvals": {
      const role = i.options.getRole("role");
      await updateSettings({ approvalRoleId: role?.id ?? null });
      return role
        ? `✅ ${role} יתויג בבקשות היעדרות ובהחלטות על חדרים אישיים.`
        : "✅ התיוג באישורים בוטל.";
    }
    case "config.access": {
      const role = i.options.getRole("role")!;
      await updateSettings({ channelAccessRoleIds: [role.id] });
      return `✅ חדרים אישיים: גישה רק לבעל החדר ול-${role}.\nלהחלה על החדרים הקיימים: \`/sync\``;
    }
    case "sync.null": return syncCmd(i, gw, ctx.guild);
    case "report.null": return { embeds: [brandEmbed(await buildWeeklyReport())] };
    case "status.null": return statusCmd(i, ctx.guild);
    case "help.null": return helpCmd();
  }
  const holds = await routeHolds(key, i, actor, gw, ctx);
  if (holds !== null) return holds;
  throw new NgError("פקודה לא מוכרת");
}

async function activityHistoryReply(discordId: string): Promise<Reply> {
  const m = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const weeks = await weekHistory(discordId, 12);
  if (!weeks.length) return `ℹ️ אין עדיין היסטוריית פעילות ל-<@${discordId}>. היא מתחילה מהשבוע שבו מועברות הטבלאות הבאות.`;
  const ranks = Object.fromEntries((await prisma.rankConfig.findMany()).map((r) => [r.key, r.displayName]));
  const icon = { ACTIVE: "🟢", PARTIAL: "🟡", INACTIVE: "🔴" } as const;
  const lines = [...weeks].reverse().map((w) => {
    const label = formatDate(new Date(+w.weekStart + 12 * 3_600_000));
    if (w.onLeave) return `🗓️ **שבוע ${label}** · ${ranks[w.rankKey] ?? w.rankKey} · בהיעדרות (נחשב פעיל)`;
    const parts = [w.minReports ? `R ${w.reports}/${w.minReports}` : null, w.minTickets ? `טיקטים ${w.tickets}/${w.minTickets}` : null].filter(Boolean).join(" · ");
    return `${icon[w.status]} **שבוע ${label}** · ${ranks[w.rankKey] ?? w.rankKey} · ${w.pct ?? 0}%${parts ? ` · ${parts}` : ""}`;
  });
  return { embeds: [new EmbedBuilder().setTitle(`📈 היסטוריית פעילות · ${m.niceName}`).setDescription(lines.join("\n"))] };
}

function syncText(s?: { nickname?: string; role?: string; channel?: string; notes: string[] }): string {
  if (!s) return "";
  const parts = [`כינוי: ${s.nickname ?? "-"}`, `רול: ${s.role ?? "-"}`, `חדר: ${s.channel ?? "-"}`];
  return `\`${parts.join(" | ")}\`${s.notes.length ? "\n" + s.notes.map((n) => `• ${n}`).join("\n") : ""}`;
}


async function staffList(rank: string | null, activity: string | null): Promise<Reply> {
  const members = await prisma.staffMember.findMany({
    where: { status: { not: "REMOVED" }, ...(rank ? { rankKey: rank } : {}), ...(activity ? { activity: activity as never } : {}) },
    include: { rank: true, rankHolds: { where: activeWhere() } }, orderBy: [{ rank: { level: "desc" } }, { niceName: "asc" }],
  });
  if (!members.length) return "לא נמצאו חברי צוות שמתאימים לסינון.";
  const act: Record<string, string> = { ACTIVE: "🟢", PARTIAL: "🟡", INACTIVE: "🔴" };
  const lines = members.map((m) => `${act[m.activity]} <@${m.discordId}> ${m.niceName} · ${m.rank.displayName}${m.activityPct !== null && !m.notSlot ? ` · ${m.activityPct}%` : ""}${m.notSlot ? " · לא סלוט" : ""}${m.status === "ON_LEAVE" ? " · 🗓️ בהיעדרות" : ""}${m.rankHolds.length ? " · ⏸️ קידום מעוכב" : ""}`);
  return { embeds: [new EmbedBuilder().setTitle(`צוות (${members.length})`).setDescription(lines.join("\n").slice(0, 4000))] };
}

async function staffView(discordId: string): Promise<Reply> {
  const m = await prisma.staffMember.findUnique({
    where: { discordId },
    include: {
      rank: true, staffNotes: { orderBy: { createdAt: "desc" }, take: 3 }, history: { orderBy: { changedAt: "desc" }, take: 5 },
      rankHolds: { where: activeWhere(), take: 1 },
    },
  });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const [w, nums, leave] = await Promise.all([
    warningSummary(discordId), latestNumbers(discordId),
    prisma.leave.findFirst({ where: { staffId: m.id, toDate: { gte: new Date() } }, orderBy: { fromDate: "asc" } }),
  ]);
  const statusText = { ACTIVE: "פעיל בצוות", ON_LEAVE: "🗓️ בהיעדרות", REMOVED: "הוסר מהצוות" }[m.status]
    + (leave ? (leave.fromDate <= new Date() ? ` · עד ${formatDayIL(leave.toDate)}` : ` · היעדרות מתוכננת ${formatDayIL(leave.fromDate)} עד ${formatDayIL(leave.toDate)}`) : "");
  const activityText = { ACTIVE: "פעיל", PARTIAL: "פעיל חלקית", INACTIVE: "לא פעיל" }[m.activity]
    + (m.activityPct !== null ? ` · ${m.activityPct}%` : "");
  // רק המדדים שהדרגה מחויבת בהם, בתור "X/מינימום" (הלפר: טיקטים. שאר הדרגות: רפורטים)
  const metric = (label: string, value: number | null, min: number) =>
    min ? `${label} ${value ?? 0}/${min}` : null;
  const numbersText = [
    metric("R", nums.reports, m.rank.minReports),
    m.rank.minReports && nums.questions ? `Q ${nums.questions}` : null,
    metric("טיקטים", nums.tickets, m.rank.minTickets),
  ].filter(Boolean).join(" · ") || "אין נתונים";
  const e = new EmbedBuilder().setTitle(`${m.niceName} · ${m.rank.displayName}`)
    .addFields(
      { name: "פעילות", value: activityText, inline: true },
      { name: "אזהרות", value: `${SCORE_LABELS[w.score]} (${w.active.length} פעילות)`, inline: true },
      { name: "כניסה", value: formatDate(m.joinedAt), inline: true },
      { name: "השבוע (טבלה אחרונה)", value: numbersText, inline: false },
      { name: "סטטוס", value: statusText + (m.notSlot ? ` · לא סלוט${m.notSlotReason ? ` (${m.notSlotReason})` : ""}` : ""), inline: false },
      ...(m.rankHolds[0] ? [{ name: "⏸️ קידום מעוכב", value: `#${m.rankHolds[0].number} ${untilText(m.rankHolds[0].expiresAt)} · ${m.rankHolds[0].reason}`, inline: false }] : []),
      { name: "דרגות", value: m.history.map((h) => `${formatDate(h.changedAt)}: ${h.fromRank ?? "-"} ← ${h.toRank}`).join("\n") || "-" },
      { name: "הערות", value: m.staffNotes.map((n) => `• ${n.text}`).join("\n") || "-" },
    );
  return { embeds: [e] };
}

async function warnList(discordId: string): Promise<Reply> {
  const s = await warningSummary(discordId);
  if (!s.active.length) return "אין אזהרות פעילות. ציון: " + SCORE_LABELS[s.score];
  return `ציון: ${SCORE_LABELS[s.score]}\n` + s.active.map((w) =>
    `• ${warningLine(w)}`).join("\n");
}

function warningLine(w: { number: number; type: Parameters<typeof typeLabel>[0]; reason: string; issuedAt: Date; expiresAt: Date | null }) {
  return `\`#${w.number}\` **${typeLabel(w.type)}** · ${w.reason} · ניתנה ${formatDate(w.issuedAt)}${w.expiresAt ? ` · תרד ${formatDate(w.expiresAt)}` : " · ללא תפוגה"}`;
}

/** כל האזהרות הפעילות בצוות, מקובצות לפי אדם, מהגרוע לטוב. */
async function warnListAll(): Promise<Reply> {
  const members = await prisma.staffMember.findMany({
    where: { status: { not: "REMOVED" }, warnings: { some: { active: true } } },
    include: { rank: true, warnings: { where: { active: true }, orderBy: { issuedAt: "asc" } } },
  });
  if (!members.length) return "אין אזהרות פעילות בצוות. 🎉";
  const rows = await Promise.all(members.map(async (m) => ({ m, s: await warningSummary(m.discordId) })));
  rows.sort((a, b) => b.s.weight - a.s.weight);
  const total = rows.reduce((n, r) => n + r.m.warnings.length, 0);
  const desc = rows.map(({ m, s }) =>
    `<@${m.discordId}> · ${m.rank.displayName} · **${SCORE_LABELS[s.score]}**\n` + m.warnings.map((w) => `  • ${warningLine(w)}`).join("\n"),
  ).join("\n\n");
  return { embeds: [new EmbedBuilder().setTitle(`⚠️ אזהרות פעילות (${total} אצל ${rows.length})`).setDescription(desc.slice(0, 4000))] };
}

async function leaveRequestsList(): Promise<Reply> {
  const reqs = await pendingLeaveRequests();
  if (!reqs.length) return "אין בקשות היעדרות שממתינות לאישור.";
  return reqs.map((r) => `📝 **#${r.number}** <@${r.staff.discordId}> · ${formatDayIL(r.fromDate)} עד ${formatDayIL(r.toDate)} · ${r.reason}`
    + (r.messageId && r.channelId ? ` · [לבקשה](https://discord.com/channels/${env.guildId()}/${r.channelId}/${r.messageId})` : "")).join("\n");
}

async function leaveList(): Promise<Reply> {
  const now = new Date();
  const ls = await prisma.leave.findMany({ where: { endedEarly: false, fromDate: { lte: now }, toDate: { gte: now } }, include: { staff: true } });
  return ls.length ? ls.map((l) => `🗓️ <@${l.staff.discordId}> עד ${formatDate(l.toDate)}${l.reason ? ` · ${l.reason}` : ""}`).join("\n") : "אין כרגע חברי צוות בהיעדרות.";
}

async function promoList(): Promise<Reply> {
  const c = await eligibleForPromotion();
  if (!c.length) return "אין כרגע חברי צוות שזכאים לקידום.";
  return c.map((x) => `⬆️ <@${x.discordId}> ${x.niceName}: ${x.rankKey} ← ${x.nextRank} (${x.daysInRank} ימים)${x.note ? ` · ⚠️ ${x.note}` : ""}`).join("\n")
    + `\n\n-# ${EARLY_PROMO_NOTE}.`;
}

async function promoHistory(discordId: string): Promise<Reply> {
  const m = await prisma.staffMember.findUnique({ where: { discordId }, include: { history: { orderBy: { changedAt: "asc" } } } });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  return m.history.map((h) => `${formatDate(h.changedAt)}: ${h.fromRank ?? "כניסה"} ← ${h.toRank}`).join("\n") || "אין היסטוריה.";
}

async function configShow(): Promise<Reply> {
  const rs = await prisma.rankConfig.findMany({ orderBy: { level: "desc" } });
  const { channelAccessRoleIds, staffBaseRoleIds, approvalRoleId, exceptionsChannelId, exceptionsRoleId } = await getSettings();
  return `**רול לכל הצוות:** ${staffBaseRoleIds.length ? staffBaseRoleIds.map((id) => `<@&${id}>`).join(", ") : "לא הוגדר"}\n`
    + `**גישה לחדרים אישיים:** בעל החדר${channelAccessRoleIds.length ? ` + ${channelAccessRoleIds.map((id) => `<@&${id}>`).join(", ")}` : " (ובעלי Administrator)"}\n`
    + `**מתויג באישורים:** ${approvalRoleId ? `<@&${approvalRoleId}>` : "אף אחד"}\n`
    + `**ערוץ חריגים:** ${exceptionsChannelId ? `<#${exceptionsChannelId}>${exceptionsRoleId ? ` · מתויג <@&${exceptionsRoleId}>` : ""}` : "לא הוגדר"}\n\n` + rs.map((r) => `**${r.displayName}** (\`${r.key}\`)\nרול: ${r.roleId ? `<@&${r.roleId}>` : "לא הוגדר"} · קטגוריה: ${r.categoryId ? `<#${r.categoryId}>` : "לא הוגדרה"}\nקידומת כינוי: \`${r.nickPrefix}\` · סיומת חדר: \`${r.channelSuffix}\` · ימים לקידום: ${r.minDaysForPromo}${r.promoNote ? `\nקידום לדרגה הזו: ⚠️ ${r.promoNote}` : ""}\nמינימום שבועי: ${r.minReports} R · ${r.minTickets} טיקטים`).join("\n\n");
}

async function configRank(i: ChatInputCommandInteraction, actor: Actor): Promise<Reply> {
  const patch: Record<string, unknown> = {};
  const role = i.options.getRole("role"); if (role) patch.roleId = role.id;
  const cat = i.options.getChannel("category"); if (cat) patch.categoryId = cat.id;
  const np = i.options.getString("nick_prefix"); if (np !== null) patch.nickPrefix = np;
  const cp = i.options.getString("channel_suffix"); if (cp !== null) patch.channelSuffix = cp;
  const dn = i.options.getString("display"); if (dn !== null) patch.displayName = dn;
  const pd = i.options.getInteger("promo_days"); if (pd !== null) patch.minDaysForPromo = pd;
  if (!Object.keys(patch).length) throw new NgError("לא נשלח שום שינוי");
  await updateRank(actor, i.options.getString("rank")!, patch);
  // שם הדרגה מופיע ברשימות הבחירה של הפקודות
  if (dn !== null) await registerCommands();
  return "✅ ההגדרה עודכנה.\n\n" + (await configShow());
}

async function syncCmd(i: ChatInputCommandInteraction, gw: DiscordGateway, guild: Guild): Promise<Reply> {
  const user = i.options.getUser("user");
  // קודם: הבוט צריך גישה לקטגוריות הדרגות כדי לפתוח ולהעביר חדרים
  const lines: string[] = await ensureBotCategoryAccess(guild);
  // חברי צוות שכבר לא בשרת (עזבו או הועפו ידנית בדיסקורד): מסומנים כהוסרו
  if (!user) lines.push(...await removeDepartedStaff(i.client, guild, gw));

  // ייבוא: מי שכבר מחזיק רול דרגה בשרת אבל לא רשום במערכת
  let imported = 0;
  if (!user) {
    const ranks = await prisma.rankConfig.findMany({ where: { roleId: { not: null } }, orderBy: { level: "desc" } });
    const known = new Map((await prisma.staffMember.findMany({ select: { discordId: true, status: true } })).map((m) => [m.discordId, m.status]));
    const members = await fetchAllMembers(guild);
    for (const m of members.values()) {
      if (m.user.bot) continue;
      const rank = ranks.find((r) => m.roles.cache.has(r.roleId!));
      if (!rank || (known.has(m.id) && known.get(m.id) !== "REMOVED")) continue;
      // ברשימה השחורה: לא מייבאים, ורול הדרגה יורד
      const bl = await activeBlacklist(m.id);
      if (bl) {
        await removeRankRoles(m, ranks.map((r) => r.roleId!), "staff bot: blacklisted");
        lines.push(`⛔ <@${m.id}> ברשימה השחורה (#${bl.number}) ${untilText(bl.expiresAt)}, לא יובא ורול הדרגה הורד`);
        continue;
      }
      const niceName = extractNiceName(m.displayName);
      const dates = await detectDates(m, rank, { live: false, niceName });
      const { member } = await addStaff({ id: "system", source: "DISCORD" }, {
        discordId: m.id, niceName, rankKey: rank.key,
        joinedAt: dates.joinedAt, rankSince: dates.rankSince, personalChannelId: dates.personalChannelId, imported: true,
      }, gw);
      imported++;
      lines.push(`🆕 <@${m.id}> ${rank.displayName} · כניסה ${formatDate(member.joinedAt)} · דרגה ${formatDate(member.rankSince)}`);
    }
  }

  const targets = user
    ? [user.id]
    : (await prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, select: { discordId: true } })).map((m) => m.discordId);
  const names = new Map((await prisma.staffMember.findMany({ where: { discordId: { in: targets } }, select: { discordId: true, niceName: true } }))
    .map((m) => [m.discordId, m.niceName]));
  for (const id of targets) {
    // קודם: אם הדרגה שונתה בדיסקורד (למשל הורידו לו את הרול הגבוה), המסד מתעדכן לפיה
    const rankNote = await reconcileRank(guild, id);
    const r = await gw.syncMember(id);
    if (rankNote) r.notes.unshift(rankNote);
    const bad = [r.nickname, r.role, r.channel].includes("failed") || r.notes.length;
    if (user || bad) lines.push(`<@${id}> (${names.get(id) ?? id}): ${syncText(r)}`);
  }
  const head = `${env.dryRun() ? "🧪 מצב בדיקה (Dry-Run): לא שונה כלום בשרת. זה מה שהיה קורה:\n" : ""}`
    + `סונכרנו ${targets.length}${imported ? `, מתוכם ${imported} יובאו מהשרת` : ""}.`;
  const full = `${head}\n${lines.join("\n")}`;
  // הדוח נשמר גם בלוג של השרת (ההודעה בדיסקורד גלויה רק למפעיל ונעלמת ברענון)
  console.log(`[sync-report] ${new Date().toISOString()}\n${full}\n[/sync-report]`);
  if (full.length <= 1900) return full;
  // דוח ארוך (למשל בדיקה לפני מעבר שרת): הכול בקובץ, כדי שלא ייחתך
  await i.followUp({
    content: "📄 הדוח המלא:",
    files: [new AttachmentBuilder(Buffer.from(full, "utf8"), { name: "sync-report.txt" })],
    flags: MessageFlags.Ephemeral,
  });
  return `${head}\nהדוח המלא (${lines.length} שורות) בקובץ שנשלח.`;
}

async function statusCmd(i: ChatInputCommandInteraction, guild: Guild): Promise<Reply> {
  const me = guild.members.me!;
  // כל ההרשאות מקישור ההזמנה ב-README. Kick להסרה מהצוות, Audit Log לתאריכי דרגה בייבוא
  const need = [
    "ManageRoles", "ManageNicknames", "ManageChannels", "ViewChannel", "SendMessages",
    "EmbedLinks", "ReadMessageHistory", "KickMembers", "ViewAuditLog",
  ] as const;
  const perms = need.map((p) => `${me.permissions.has(p) ? "✅" : "❌"} ${p}`).join("\n");
  const ranks = await prisma.rankConfig.findMany({ orderBy: { level: "desc" } });
  const highest = me.roles.highest.position;
  const rr = await Promise.all(ranks.map(async (r) => {
    if (!r.roleId) return `⚠️ ${r.displayName}: אין רול`;
    const role = await guild.roles.fetch(r.roleId).catch(() => null);
    if (!role) return `❌ ${r.displayName}: הרול לא נמצא`;
    return role.position >= highest ? `❌ ${r.displayName}: הרול של הבוט צריך להיות מעליו` : `✅ ${r.displayName}`;
  }));
  // לא מספיק שה-ID מוגדר: הבוט צריך גם לראות את הערוץ ולכתוב בו
  const channelCheck = async (id: string) => {
    if (!id) return "❌ לא הוגדר";
    const ch = await i.client.channels.fetch(id).catch(() => null);
    if (!ch || !("permissionsFor" in ch)) return "❌ הבוט לא רואה את הערוץ";
    const p = ch.permissionsFor(me);
    const missing = (["ViewChannel", "SendMessages", "EmbedLinks"] as const).filter((x) => !p?.has(x));
    return missing.length ? `❌ חסר לבוט: ${missing.join(", ")}` : "✅";
  };
  const [alertOk, reportOk] = await Promise.all([channelCheck(env.alertChannelId()), channelCheck(env.reportChannelId())]);
  const { logChannels } = await getSettings();
  const logLines = await Promise.all(LOG_KINDS.map(async (k) => `לוג ${LOG_KIND_LABELS[k]}: ${logChannels[k] ? await channelCheck(logChannels[k]!) : "❌ לא הוגדר (/config logs)"}`));
  const managerOk = env.managerRoleId()
    ? ((await guild.roles.fetch(env.managerRoleId()).catch(() => null)) ? "✅" : "❌ הרול לא נמצא")
    : "❌ לא הוגדר";
  return [
    `DB: ✅ · Dry-run: ${env.dryRun() ? "כן" : "לא"}`,
    `רול ניהול: ${managerOk}`,
    `ערוץ התראות: ${alertOk}`,
    `ערוץ דוחות: ${reportOk}`,
    ...logLines,
    "", perms, "", ...rr,
  ].join("\n");
}

/** עזרה. מוצגת רק למי שיש לו את רול הגישה (נבדק ב-handleCommand) ורק לו (ephemeral). */
export function helpCmd(): Reply {
  const section = (title: string, lines: [string, string][]) =>
    new EmbedBuilder().setTitle(title).setColor(0x5865f2)
      .setDescription(lines.map(([cmd, desc]) => `**\`${cmd}\`**\n${desc}`).join("\n\n"));
  return {
    embeds: [
      section("👥 ניהול צוות", [
        ["/staff list [rank] [activity]", "רשימת הצוות לפי דרגות. 🟢 פעיל · 🟡 חלקית · 🔴 לא פעיל"],
        ["/staff view user", "מצב מלא: דרגה, פעילות, ציון אזהרות, כניסה, היסטוריית דרגות והערות. גם בקליק ימני על משתמש ← Apps ← סטטוס צוות"],
        ["/staff add user rank", "הוספה לצוות. השם נלקח מהשם שלו בשרת והתאריך נקבע אוטומטית. נותן רול, כינוי `• קידומת | שם •` וחדר אישי `שם-דרגה`"],
        ["/staff setrank user rank reason notes", "שינוי דרגה. מעדכן רול וכינוי, מעביר את החדר לקטגוריה החדשה ושולח הודעה פרטית"],
        ["/staff name user name", "שינוי השם היפה. מעדכן כינוי ושם חדר"],
        ["/staff activity user value", "עדכון פעילות: פעיל / פעיל חלקית / לא פעיל"],
        ["/staff notslot user value [reason]", "סימון \"לא סלוט\": הפעילות שלו לא נספרת בדוחות ובזכאות לקידום"],
        ["/staff note user text", "הוספת הערה פנימית"],
        ["/staff remove user new_role reason notes [blacklist]", "התפקיד החדש: שחקן או אזרח. אפשר גם לחסום מחזרה. הסרה מהצוות: כל הרולים יורדים ו-Kick מהשרת (ההיסטוריה נשמרת). בלוגים יופיעו כפתורים: ארכוב / מחיקה / השארת החדר"],
      ]),
      section("⚠️ אזהרות", [
        ["/warn give user reason detail notes [type] [days] [until]", "סוג: רגילה / כפולה (שווה 2) / לפני העפה (שווה 3).\n`days` = ימים עד שתרד (0 = לא יורדת), `until` = תאריך, למשל 1.12.2026. בלי שניהם: ברירת מחדל לפי סוג.\nבהגעה לסף נשלחת התראה לערוץ הלוגים"],
        ["/warn list [user]", "בלי user: כל האזהרות הפעילות בצוות, מהגרוע לטוב. עם user: האזהרות שלו וציון 0-3"],
        ["/warn remove user warning [why]", "בוחרים משתמש, ואז בוחרים אזהרה מהרשימה שנפתחת לבד או מקלידים את המספר שלה (למשל 7)"],
      ]),
      section("🗓️ היעדרויות וקידומים", [
        ["/leave add user days|to [from] [reason]", "הנהלה: רישום היעדרות ישיר, מהיום (או מ-from) למספר ימים או עד תאריך. שבוע שיש בו יום היעדרות נחשב פעיל"],
        ["/leave end user", "סיום היעדרות מוקדם"],
        ["/leave request from to reason", "לכל חבר צוות: בקשת היעדרות עם תאריכים (למשל from:14.10 to:18.10). נשלחת לערוץ הבקשות לאישור"],
        ["/leave requests", "בקשות שממתינות לאישור"],
        ["/leave panel [channel]", "הודעה קבועה עם כפתורים לצוות: בקשת היעדרות, ההיעדרויות שלי, ביטול בקשה"],
        ["/sits panel [channel]", "כפתור להתפקדות על צפייה בסיט: אדמין ומעלה ממלא את ההלפר, כמות סיטים וחוות דעת, והבוט שולח בשמו"],
        ["/leave list", "מי בהיעדרות עכשיו"],
        ["/activity missing", "מי לא עבר את המינימום השבועי (לפי הטבלאות האחרונות שהועברו)"],
        ["/activity status", "פעילות כל הצוות באחוזים, עם פירוט R וטיקטים"],
        ["/activity history user", "היסטוריית הפעילות של חבר צוות לפי שבוע (ראשון עד שבת): סטטוס, אחוז ודרגה באותו שבוע"],
        ["/activity import message", "קליטת טבלה מקישור להודעה. בדרך כלל לא צריך: Forward לערוץ הפעילות נקלט לבד"],
        ["/promo eligible", "זכאים לקידום: פעיל, עבר זמן מינימום בדרגה, בלי אזהרות, לא בהיעדרות, לא \"לא סלוט\""],
        ["/promo history user", "היסטוריית דרגות"],
        ["/promo track user", "מעקב דרגה: זמן בכל דרגה, מתי זכאי לקידום הבא ומה חוסם"],
      ]),
      section("⛔ רשימה שחורה ועיכוב דרגה", [
        ["/blacklist add duration reason notes approved_by user|user_id", "`approved_by`: Discord ID של מי שאישר. חסימה מחזרה לצוות (לא מהשרת): שבוע, שבועיים, חודש, 3 חודשים, לתמיד, או `days`/`until`. חבר צוות: נחסם, ואז מוסר ומועף. מי שחסום ומקבל רול דרגה, הרול יורד"],
        ["/blacklist remove · list · check", "הורדה (גם לפני הזמן), טבלה עם זמנים, בדיקת משתמש"],
        ["/rankhold add user duration reason", "עיכוב קידום לאותם זמנים. הורדה בדרגה מותרת. נשלחת לו הודעה פרטית עם הסיבה"],
        ["/rankhold remove · list", "הסרה (גם לפני הזמן), טבלת המעוכבים עם זמנים"],
        ["/blacklist lock · unlock · /rankhold lock · unlock", "נעילה (גם עם `lock` בהוספה): רק מי שבדרגה של מי שנעל ומעלה יכול להוריד או לפתוח. לא נעול: כל מי שמורשה"],
      ]),
      section("📋 התפקדויות הנהלה", [
        ["/talk add user subject attendees notes", "רישום שיחה עם חבר צוות. `attendees`: תיוגים או מזהים של מי שנכח. רק הנהלה"],
        ["/training add trainees subject notes [trainer]", "רישום הדרכה. `trainees`: תיוגים או מזהים של הנבחנים. רק הנהלה"],
        ["/talk list · /training list", "הרישומים האחרונים. רק הנהלה"],
      ]),
      section("⚙️ הגדרות ותחזוקה", [
        ["/config show", "הגדרות הדרגות: רול, קטגוריה, קידומת כינוי, סיומת חדר, ימים לקידום"],
        ["/config rank rank [role] [category] [nick_prefix] [channel_suffix] [display] [promo_days]", "שינוי הגדרות דרגה"],
        ["/config access role", "איזה רול רואה את כל החדרים האישיים (בנוסף לבעל החדר)"],
        ["/config minimum rank [reports] [tickets]", "מינימום שבועי לדרגה (0 = לא מחויב, למשל טיקטים רק להלפר). הפעילות = ממוצע האחוזים של המדדים המחויבים (כל מדד עד 100%): 100% פעיל, 70% חלקית"],
        ["/config logs [type] [channel] [category]", "בלי פרמטרים: יוצר את ערוצי הלוג החסרים (שגיאות, הכנסות, העלאות, הורדות והסרות, אזהרות, היעדרויות, הגדרות ותחזוקה). עם type ו-channel: מחבר ערוץ קיים"],
        ["/config activity channel", "הערוץ שאליו מעבירים (Forward) את טבלאות הרפורטים והטיקטים"],
        ["/config staffrole role", "רול שכל חבר צוות מקבל בנוסף לרול הדרגה, ונשאר בהעלאת דרגה"],
        ["/config exceptions [channel] [role]", "ערוץ חריגים: חסימה והסרה מהרשימה השחורה, עיכוב והסרת עיכוב, וקידום לפני זמן המינימום, עם תיוג. בנוסף ללוג הרגיל"],
        ["/config approvals [role]", "רול שמתויג בכל מה שמחכה לאישור הנהלה: בקשות היעדרות והחלטה על חדר אישי. בלי role: בלי תיוג"],
        ["/sync [user]", "סנכרון כינוי, רול וחדר (לאחד או לכולם). בלי user: גם מייבא מי שכבר מחזיק רול דרגה ולא רשום, עם תאריכים מהחדר האישי ומיומן הביקורת"],
        ["/report", "הדוח השבועי עכשיו"],
        ["/status", "בדיקת הרשאות, ערוצים ורולים"],
        ["/setup", "הגדרה ראשונה (בעל השרת / אדמיניסטרטור בלבד)"],
      ]).setFooter({ text: "אוטומטי: נתינת/הסרת רול דרגה ידנית מפעילה את אותן פעולות. אזהרות יורדות לבד בתאריך התפוגה." }),
    ],
  };
}

/** רשימה נפתחת: האזהרות הפעילות של המשתמש שנבחר ב-/warn remove. */
export async function handleAutocomplete(i: AutocompleteInteraction) {
  if (!(await guildScope(i.guildId)) || !(await canManage(await mainMember(i)))) return i.respond([]);
  if (await holdsAutocomplete(i)) return;
  if (i.commandName !== "warn" || i.options.getSubcommand(false) !== "remove") return i.respond([]);
  const userId = i.options.get("user")?.value as string | undefined;
  if (!userId) return i.respond([{ name: "קודם בחר משתמש", value: "none" }]);
  const typed = i.options.getFocused().toLowerCase();
  const warnings = await prisma.warning.findMany({
    where: { active: true, staff: { discordId: userId } },
    orderBy: { issuedAt: "desc" },
  });
  if (!warnings.length) return i.respond([{ name: "אין לו אזהרות פעילות", value: "none" }]);
  const choices = warnings
    .map((w) => ({
      name: `#${w.number} · ${typeLabel(w.type)} · ${w.reason} · ${formatDate(w.issuedAt)}`.slice(0, 100),
      value: w.id,
    }))
    .filter((c) => !typed || c.name.toLowerCase().includes(typed))
    .slice(0, 25);
  return i.respond(choices);
}

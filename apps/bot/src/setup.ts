import {
  ChannelType, MessageFlags, OverwriteType, PermissionFlagsBits, SlashCommandBuilder,
  type ChatInputCommandInteraction, type Guild, type GuildBasedChannel, type GuildMember, type OverwriteResolvable,
} from "discord.js";
import { audit, getSettings, LOG_KINDS, updateSettings } from "@ng/core";
import { env, setOverrides } from "./env.js";
import { brandEmbed, replyEmbed, withBrandFiles } from "./brand.js";
import { isOwner } from "./access.js";
import { ensureLogChannels } from "./logChannels.js";
import { leavePanelMessage } from "./leaveRequests.js";

export const setupCommand = new SlashCommandBuilder()
  .setName("setup")
  .setDescription("הגדרה ראשונה: רול ניהול, קטגוריה לבוט, ערוצי התראות ולוגים, ארכיון ובקשות היעדרות")
  .addChannelOption((o) => o.setName("panel_category").setDescription("קטגוריה לערוץ בקשות ההיעדרות של הצוות (ברירת מחדל: Staff Main)")
    .addChannelTypes(ChannelType.GuildCategory))
  .toJSON();

/** השמות של מה ש-/setup יוצר. קיים בשם הזה = משתמשים בו ולא יוצרים שוב. */
export const SETUP = {
  role: "Staff Bot Manager",
  category: "⦁ ⦁ ⦁ 【🤖】Staff Bot",
  alerts: "〔🤖〕התראות-בוט-צוות",
  activity: "〔📊〕טבלאות-פעילות",
  archive: "〔📁〕ארכיון חדרים",
  panel: "〔🗓️〕בקשת-היעדרות",
  /** הקטגוריה של ערוץ הבקשות, לפי חלק מהשם */
  panelCategoryHint: "Staff Main",
};

const P = PermissionFlagsBits;
const REASON = "staff bot: /setup";

/** טוען את ההגדרות מה-DB לזיכרון. נקרא בעלייה ואחרי /setup. */
export async function loadOverrides() {
  const s = await getSettings();
  setOverrides({ managerRoleId: s.managerRoleId, alertChannelId: s.alertChannelId, reportChannelId: s.reportChannelId });
}

/**
 * יוצר (או מוצא קיים) את כל מה שהבוט צריך בשרת. מחזיר שורות לדוח.
 * במצב בדיקה לא יוצר ולא שומר כלום, רק מדווח מה היה נוצר.
 * הרשאות: הקטגוריה, ההתראות, הלוגים והארכיון גלויים רק לרול הניהול (קריאה) ולבוט.
 * טבלאות הפעילות: רול הניהול גם כותב (מעבירים לשם טבלאות). בקשות היעדרות: כל הצוות רואה ולוחץ, לא כותב.
 */
export async function runSetup(g: Guild, runner: GuildMember, opts: { panelCategoryId?: string | null } = {}): Promise<string[]> {
  const dry = env.dryRun();
  const lines: string[] = dry ? ["🧪 מצב בדיקה (Dry-Run): לא נוצר ולא נשמר כלום. זה מה שהיה קורה:"] : [];
  const s = await getSettings();
  const me = g.members.me!.id;

  // רול ניהול
  let role = (s.managerRoleId ? await g.roles.fetch(s.managerRoleId).catch(() => null) : null)
    ?? g.roles.cache.find((r) => r.name === SETUP.role) ?? null;
  if (role) lines.push(`ℹ️ רול ניהול: ${role.name}`);
  else if (dry) lines.push(`[dry-run] ייווצר רול ${SETUP.role}, והוא יינתן לך`);
  else {
    role = await g.roles.create({ name: SETUP.role, permissions: [], mentionable: false, reason: REASON });
    lines.push(`✅ נוצר רול ${SETUP.role}`);
  }
  if (role && !runner.roles.cache.has(role.id)) {
    if (dry) lines.push(`[dry-run] הרול ${SETUP.role} יינתן לך`);
    else { await runner.roles.add(role.id, REASON); lines.push("✅ הרול ניתן לך"); }
  }

  const bot: OverwriteResolvable = { id: me, type: OverwriteType.Member, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.ManageChannels] };
  const hidden = (managersWrite = false): OverwriteResolvable[] => [
    { id: g.roles.everyone.id, type: OverwriteType.Role, deny: [P.ViewChannel] },
    ...(role ? [{
      id: role.id, type: OverwriteType.Role,
      allow: [P.ViewChannel, P.ReadMessageHistory, ...(managersWrite ? [P.SendMessages] : [])],
      deny: managersWrite ? [] : [P.SendMessages],
    }] : []),
    bot,
  ];

  /** מוצא לפי ה-ID השמור או לפי השם, ואם אין: יוצר (לא במצב בדיקה). */
  async function ensure(name: string, type: ChannelType.GuildText | ChannelType.GuildCategory, parent: string | null, overwrites: OverwriteResolvable[], storedId?: string | null) {
    const found = (storedId ? await g.channels.fetch(storedId).catch(() => null) : null)
      ?? g.channels.cache.find((c) => c.name === name && c.type === type) ?? null;
    if (found) { lines.push(`ℹ️ קיים: ${name}`); return { ch: found as GuildBasedChannel, isNew: false }; }
    if (dry) { lines.push(`[dry-run] ${type === ChannelType.GuildCategory ? "תיווצר קטגוריה" : "ייווצר ערוץ"} ${name}`); return { ch: null, isNew: false }; }
    const ch = await g.channels.create({ name, type, parent: parent ?? undefined, permissionOverwrites: overwrites, reason: REASON });
    lines.push(`✅ נוצר: ${name}`);
    return { ch: ch as GuildBasedChannel, isNew: true };
  }

  const category = (await ensure(SETUP.category, ChannelType.GuildCategory, null, hidden())).ch;
  const alerts = (await ensure(SETUP.alerts, ChannelType.GuildText, category?.id ?? null, hidden(), s.alertChannelId)).ch;

  // רול הניהול וערוץ ההתראות נשמרים לפני ערוצי הלוג, כי הלוגים נפתחים עם הרשאת קריאה לרול
  if (!dry && role && alerts) {
    await updateSettings({ managerRoleId: role.id, alertChannelId: alerts.id, reportChannelId: s.reportChannelId ?? alerts.id });
    await loadOverrides();
  }

  if (dry) {
    let missing = 0;
    for (const kind of LOG_KINDS) if (!s.logChannels[kind] || !(await g.channels.fetch(s.logChannels[kind]!).catch(() => null))) missing++;
    if (missing) lines.push(`[dry-run] ייווצרו ${missing} ערוצי לוג בקטגוריה ${SETUP.category}`);
  } else {
    const r = await ensureLogChannels(g, category?.id ?? null);
    lines.push(r.created.length ? `✅ נוצרו ${r.created.length} ערוצי לוג` : "ℹ️ ערוצי הלוג קיימים");
  }

  const activity = (await ensure(SETUP.activity, ChannelType.GuildText, category?.id ?? null, hidden(true), s.activityChannelId)).ch;
  const archive = (await ensure(SETUP.archive, ChannelType.GuildCategory, null, hidden(), s.archiveCategoryId)).ch;

  // בקשות היעדרות: כל הצוות רואה ולוחץ על הכפתורים, אבל לא כותב
  const panelCat = opts.panelCategoryId
    ?? g.channels.cache.find((c) => c.type === ChannelType.GuildCategory && c.name.includes(SETUP.panelCategoryHint))?.id ?? null;
  const base = s.staffBaseRoleIds[0];
  if (!base) lines.push("⚠️ לא הוגדר רול בסיס לצוות, אז ערוץ בקשות ההיעדרות יהיה גלוי רק להנהלה");
  const panel = await ensure(SETUP.panel, ChannelType.GuildText, panelCat, [
    { id: g.roles.everyone.id, type: OverwriteType.Role, deny: [P.ViewChannel] },
    ...(base ? [{ id: base, type: OverwriteType.Role, allow: [P.ViewChannel, P.ReadMessageHistory], deny: [P.SendMessages, P.AddReactions] }] : []),
    ...(role ? [{ id: role.id, type: OverwriteType.Role, allow: [P.ViewChannel, P.ReadMessageHistory] }] : []),
    bot,
  ]);
  if (panel.isNew && panel.ch?.isTextBased() && "send" in panel.ch) {
    await panel.ch.send(leavePanelMessage());
    lines.push("✅ פורסמה הודעת הכפתורים לבקשות היעדרות");
  }

  if (!dry) {
    await updateSettings({ activityChannelId: activity?.id ?? s.activityChannelId, archiveCategoryId: archive?.id ?? s.archiveCategoryId });
    await audit({ id: runner.id, source: "DISCORD" }, "setup", undefined, { roleId: role?.id, alertChannelId: alerts?.id });
  }
  return lines;
}

/** בעל השרת, Administrator, או הבעלים של המערכת (OWNER_IDS). */
export async function handleSetup(i: ChatInputCommandInteraction) {
  const g = i.guild!;
  const member = i.member as GuildMember;
  if (g.ownerId !== i.user.id && !member.permissions.has(PermissionFlagsBits.Administrator) && !isOwner(i.user.id)) {
    return i.reply(withBrandFiles({ embeds: [replyEmbed("setup", "❌ רק בעל השרת או אדמיניסטרטור יכולים להריץ /setup.")], flags: MessageFlags.Ephemeral }));
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const lines = await runSetup(g, member, { panelCategoryId: i.options.getChannel("panel_category")?.id });
    lines.push("", "הרצה הבאה: `/status` ואז `/sync`");
    await i.editReply(withBrandFiles({ embeds: [brandEmbed({ tone: "success", title: "הגדרה ראשונה", description: lines.join("\n").slice(0, 4000) })] }));
  } catch (e) {
    await i.editReply(withBrandFiles({ embeds: [brandEmbed({ tone: "danger", title: "הגדרה ראשונה", description: `❌ ${(e as Error).message}` })] }));
  }
}

import {
  ActionRowBuilder, EmbedBuilder, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
  type Client, type GuildTextBasedChannel, type MessageCreateOptions, type ModalSubmitInteraction, type StringSelectMenuInteraction,
} from "discord.js";
import {
  completeTalkNeed, getSettings, getTalkBoardRef, NgError, openTalkNeed, parseUserIds, saveTalkBoardRef, talkNeedList, TALK_ATTENDEES_MAX, TALK_OUTCOME_MAX,
  type Actor, type DiscordGateway, type TalkNeedList, type TalkNeedView,
} from "@ng/core";
import { prisma } from "@ng/db";
import { can } from "./access.js";
import { decorate, replyEmbed, withBrandFiles } from "./brand.js";
import { env } from "./env.js";
import { reportError } from "./errors.js";
import { mainMember } from "./guilds.js";

/**
 * הודעת "צריכים שיחה" בערוץ שנבחר בהגדרות: מי ממתין לשיחה עם ההנהלה, ומי עבר שיחה השבוע.
 * מתחת להודעה תפריט: בוחרים את מי שהייתה איתו שיחה, ונפתח חלון "מה יצא מהשיחה".
 * פעם בשבוע (אחרי האיפוס) נשלחת הודעה חדשה, ובכל שינוי ההודעה נערכת. הודעה ישנה לא נמחקת: רק התפריט שלה יורד.
 * השמות מופיעים כתיוג, ואף אחד לא מקבל התראה.
 */

export const TALK_PICK = "talkboard:pick";
export const TALK_DONE = "talkdone:";
const PER_MENU = 25;
const MAX_MENUS = 4;
const DESC_MAX = 4000;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** שורה לכל אחד: תיוג (בלי התראה), הסיבה, והתוכנית אם יש */
const openLine = (t: TalkNeedView, withRank: boolean) =>
  `<@${t.discordId}>${withRank && t.rankName ? ` · ${t.rankName}` : ""} · ${cut(t.reason, 160)}${t.plan ? `\n  ↳ תוכנית: ${cut(t.plan, 160)}` : ""}`;
const doneLine = (t: TalkNeedView) => `<@${t.discordId}> · ${cut(t.outcome ?? "", 160)}`;

/** ההודעה: החמורים למעלה, אחריהם לפי דרגה (מהגבוהה), ובסוף "עברו שיחה השבוע". והתפריטים לסימון */
export function renderTalkBoard(list: TalkNeedList) {
  const serious = list.open.filter((t) => t.serious);
  const rest = list.open.filter((t) => !t.serious);
  const ranks = [...new Map(rest.map((t) => [t.rankName ?? "בלי דרגה", t.rankLevel])).entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  const sections: string[][] = [];
  if (serious.length) sections.push(["**🔴 חמורים**", ...serious.map((t) => openLine(t, true))]);
  for (const r of ranks) sections.push([`**${r}**`, ...rest.filter((t) => (t.rankName ?? "בלי דרגה") === r).map((t) => openLine(t, false))]);
  if (list.done.length) sections.push(["**✅ עברו שיחה השבוע**", ...list.done.map(doneLine)]);

  // דיסקורד מגביל את אורך ההודעה: מה שלא נכנס מופיע באתר
  const lines: string[] = [];
  let shown = 0, total = 0;
  for (const s of sections) {
    const [head, ...items] = s;
    total += items.length;
    if (lines.join("\n").length + head!.length + 2 > DESC_MAX) continue;
    lines.push("", head!);
    for (const item of items) {
      if (lines.join("\n").length + item.length + 1 > DESC_MAX - 60) break;
      lines.push(item);
      shown++;
    }
  }
  const intro = list.open.length
    ? "מי שצריך שיחה עם ההנהלה. אחרי השיחה בוחרים את השם בתפריט למטה, וכותבים מה יצא ממנה."
    : "אין כרגע מי שממתין לשיחה.";
  const more = total > shown ? `\n\nועוד ${total - shown} ברשימה באתר.` : "";
  const embed = decorate(new EmbedBuilder().setTitle(`🗣️ צריכים שיחה${list.open.length ? ` (${list.open.length})` : ""}`)
    .setDescription(`${intro}\n${lines.join("\n")}${more}`.slice(0, 4096)), list.open.some((t) => t.serious) ? "warning" : "info");

  // תפריט לכל 25, עד 4. את השאר מסמנים באתר
  const menus = [];
  for (let n = 0; n < MAX_MENUS && n * PER_MENU < list.open.length; n++) {
    const part = list.open.slice(n * PER_MENU, (n + 1) * PER_MENU);
    menus.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(`${TALK_PICK}:${n}`)
        .setPlaceholder(list.open.length > PER_MENU ? `סימון שיחה שהתקיימה (${n * PER_MENU + 1}-${n * PER_MENU + part.length})` : "סימון שיחה שהתקיימה")
        .addOptions(part.map((t) => ({
          label: cut(t.niceName ?? t.discordId, 100), value: t.id,
          description: cut(`${t.serious ? "חמור · " : ""}${t.rankName ?? ""}`, 100) || undefined,
        })))));
  }
  if (list.open.length > MAX_MENUS * PER_MENU) embed.setFooter({ text: `בתפריט יש עד ${MAX_MENUS * PER_MENU} שמות. את השאר מסמנים באתר.` });
  return { embeds: [embed], components: menus, allowedMentions: { parse: [] as never[] } };
}

const card = (text: string) => withBrandFiles({ embeds: [replyEmbed("talkneed", text)] });

/** ערוץ בשרת הראשי בלבד */
async function boardChannel(client: Client, channelId: string): Promise<GuildTextBasedChannel | null> {
  const ch = await client.channels.fetch(channelId).catch(() => null);
  return ch && "guildId" in ch && ch.guildId === env.guildId() && ch.isTextBased() ? ch as GuildTextBasedChannel : null;
}

let chain: Promise<unknown> = Promise.resolve();

/**
 * עדכון ההודעה (repost=false), או הודעה חדשה (repost=true: פעם בשבוע, או "פרסום מחדש" מהאתר).
 * עדכון של הודעה שנמחקה או לא נמצאה: נשלחת הודעה חדשה, והנהלה מקבלת התראה. כמה עדכונים במקביל עוברים אחד אחרי השני.
 */
export function refreshTalkBoard(client: Client, gw: Pick<DiscordGateway, "alert">, opts: { repost: boolean }) {
  const run = chain.then(() => doRefresh(client, gw, opts));
  chain = run.catch(() => undefined);
  return run;
}

async function doRefresh(client: Client, gw: Pick<DiscordGateway, "alert">, { repost }: { repost: boolean }) {
  if (env.dryRun()) { console.log(`[talk-board dry-run] ${repost ? "repost" : "refresh"}`); return; }
  const [{ talkBoardChannelId }, ref, list] = await Promise.all([getSettings(), getTalkBoardRef(), talkNeedList()]);
  const payload = renderTalkBoard(list);
  if (!repost) {
    if (!ref) return;
    const ch = await boardChannel(client, ref.channelId);
    const msg = ch ? await ch.messages.fetch(ref.messageId).catch(() => null) : null;
    if (msg) { await msg.edit(payload); return; }
    if (!talkBoardChannelId) return;
    await post(client, talkBoardChannelId, payload);
    await gw.alert({
      tone: "warning", title: '🗣️ הודעת "צריכים שיחה" לא נמצאה',
      description: "ההודעה נמחקה או שאין לבוט גישה אליה, ולכן נשלחה הודעה חדשה. הרשימה עצמה לא השתנתה.",
    });
    return;
  }
  if (!talkBoardChannelId) return;
  const sent = await post(client, talkBoardChannelId, payload);
  // ההודעה הקודמת נשארת. רק התפריט שלה יורד, ומופיע בה קישור לחדשה
  if (ref && ref.messageId !== sent.id) {
    const ch = await boardChannel(client, ref.channelId);
    const old = ch ? await ch.messages.fetch(ref.messageId).catch(() => null) : null;
    await old?.edit({ content: `ההודעה הזו הוחלפה בהודעה חדשה: ${sent.url}`, components: [], allowedMentions: { parse: [] } })
      .catch((e) => reportError('הסרת התפריט מהודעת "צריכים שיחה" הקודמת', e));
  }
}

async function post(client: Client, channelId: string, payload: ReturnType<typeof renderTalkBoard>) {
  const ch = await boardChannel(client, channelId);
  if (!ch) throw new Error(`הערוץ של "צריכים שיחה" (${channelId}) לא נמצא בשרת הראשי, או שאין לבוט גישה אליו`);
  const sent = await ch.send(withBrandFiles(payload) as MessageCreateOptions);
  await saveTalkBoardRef({ channelId: ch.id, messageId: sent.id, postedAt: new Date().toISOString() });
  return sent;
}

/** בחירה בתפריט: מי שמורשה מקבל חלון "מה יצא מהשיחה" */
export async function handleTalkPick(i: StringSelectMenuInteraction) {
  const ephemeral = { flags: MessageFlags.Ephemeral } as const;
  if (!(await can(await mainMember(i), "talks"))) return i.reply({ ...card("⛔ אין לך הרשאה לסמן שיחות."), ...ephemeral });
  const ref = await getTalkBoardRef();
  if (ref && i.message.id !== ref.messageId) return i.reply({ ...card("⚠️ ההודעה הזו כבר הוחלפה. מסמנים בהודעה החדשה."), ...ephemeral });
  const t = await openTalkNeed(i.values[0] ?? "");
  if (!t) return i.reply({ ...card("⚠️ השיחה הזו כבר סומנה או בוטלה."), ...ephemeral });
  const m = await prisma.staffMember.findUnique({ where: { discordId: t.discordId }, select: { niceName: true } });
  return i.showModal(new ModalBuilder().setCustomId(`${TALK_DONE}${t.id}`).setTitle(cut(`שיחה עם ${m?.niceName ?? t.discordId}`, 45))
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("outcome").setLabel("מה יצא מהשיחה").setStyle(TextInputStyle.Paragraph)
          .setRequired(true).setMaxLength(TALK_OUTCOME_MAX).setPlaceholder("מה סוכם, ומה הוא אמר")),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("attendees").setLabel("מי מההנהלה נכח (ריק = רק אתה)").setStyle(TextInputStyle.Short)
          .setRequired(false).setMaxLength(1000).setPlaceholder("תיוגים או מזהים, מופרדים ברווח")),
    ));
}

/**
 * החלון: השיחה מסומנת, נרשמת התפקדות שיחה (כמו /talk add), וההודעה מתעדכנת (דרך התור).
 * מי שנכח: תיוגים או מזהים של משתמשים שקיימים בדיסקורד. ריק = רק מי שסימן.
 */
export async function handleTalkDoneModal(i: ModalSubmitInteraction) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  if (!(await can(await mainMember(i), "talks"))) return i.editReply(card("⛔ אין לך הרשאה לסמן שיחות."));
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  const outcome = i.fields.getTextInputValue("outcome");
  const attendeesText = i.fields.getTextInputValue("attendees") ?? "";
  try {
    const present = parseUserIds(attendeesText);
    if (present.length > TALK_ATTENDEES_MAX) throw new NgError(`אפשר לציין עד ${TALK_ATTENDEES_MAX} אנשים שנכחו`);
    for (const id of present) {
      if (!(await i.client.users.fetch(id).catch(() => null))) throw new NgError(`אין בדיסקורד משתמש עם ה-ID ${id}`);
    }
    const t = await completeTalkNeed(actor, i.customId.slice(TALK_DONE.length), outcome, "discord", present);
    return i.editReply(card(`✅ סומן: התקיימה שיחה עם <@${t.discordId}>, ונרשמה התפקדות שיחה #${t.talkNumber}.`));
  } catch (e) {
    if (!(e instanceof NgError)) await reportError(`סימון שיחה · <@${i.user.id}>`, e);
    // מה שהקליד חוזר אליו, כדי שיוכל להעתיק ולנסות שוב
    const typed = `\n\nמה שכתבת:\n${outcome}${attendeesText ? `\nמי שנכח: ${attendeesText}` : ""}`;
    return i.editReply(card(`❌ ${e instanceof NgError ? e.message : "שגיאה פנימית"}${typed}`.slice(0, 4000)));
  }
}

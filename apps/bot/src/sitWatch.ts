import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle,
  type ButtonInteraction, type Client, type GuildTextBasedChannel, type Message, type ModalSubmitInteraction,
} from "discord.js";
import type { SitWatch } from "@ng/db";
import { addSitWatch, NgError, OPINION_MAX, setSitMessage, SIT_MAX, sitTakerRank, type Actor } from "@ng/core";
import { isOwner } from "./access.js";
import { decorate, replyEmbed, withBrandFiles } from "./brand.js";
import { env } from "./env.js";
import { reportError } from "./errors.js";
import { identityOf, rollCallChannel, webhookOf } from "./webhook.js";

/**
 * התפקדות על צפייה בסיט: כפתור קבוע בערוץ ההתפקדות פותח טופס, והבוט שולח את ההתפקדות לערוץ בשם מי שמילא.
 * מי שממלא הוא תמיד הלוקח (אדמין ומעלה או הנהלה). אחרי כל התפקדות הכפתור יורד לתחתית הערוץ.
 */

export const SIT_BUTTON = "sitpanel:add";
export const SIT_MODAL = "sitwatch";

/** ההתפקדות בערוץ, בדיוק בפורמט של ההנהלה. רק שני האנשים מתויגים */
export function renderSitWatch(w: Pick<SitWatch, "takerId" | "helperId" | "sits" | "opinion">) {
  return {
    content: [
      `שם הצוות הלוקח: <@${w.takerId}>`,
      `שם הצוות הנלקח: <@${w.helperId}>`,
      `כמות סיטים: ${w.sits}`,
      `חוות הדעת שלכם על הצוות הנלקח: ${w.opinion}`,
    ].join("\n").slice(0, 2000),
    users: [w.takerId, w.helperId],
  };
}

/** ההודעה עם הכפתור (/sits panel). הכפתור עובד גם אחרי הפעלה מחדש של הבוט. */
export function sitPanelMessage() {
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle("👀 התפקדות על צפייה בסיט")
    .setDescription([
      "לקחת הלפר לצפות בסיט? לוחצים על הכפתור וממלאים את ה-Discord ID של ההלפר, כמות סיטים וחוות דעת.",
      "ההתפקדות נשלחת לכאן בשמך.",
      "",
      "מתפקדים: אדמין, אדמין ראשי והנהלה, ורק על הלפר.",
    ].join("\n"));
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(SIT_BUTTON).setLabel("התפקדות צפייה בסיט").setEmoji("👀").setStyle(ButtonStyle.Primary));
  return withBrandFiles({ embeds: [decorate(embed)], components: [row] });
}

const card = (text: string) => withBrandFiles({ embeds: [replyEmbed("sit.add", text)] });

/** הכפתור: מי שלא רשאי לא ממלא טופס לחינם */
export async function handleSitButton(i: ButtonInteraction) {
  if (!(await sitTakerRank(i.user.id, isOwner(i.user.id)))) {
    return i.reply({ ...card("⛔ רק אדמין, אדמין ראשי או חבר הנהלה מתפקדים על צפייה בסיט."), flags: MessageFlags.Ephemeral });
  }
  const input = (id: string, label: string, placeholder: string, style: TextInputStyle, max: number) =>
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(placeholder).setStyle(style).setRequired(true).setMaxLength(max));
  return i.showModal(new ModalBuilder().setCustomId(SIT_MODAL).setTitle("התפקדות צפייה בסיט").addComponents(
    input("helper", "Discord ID של ההלפר", "קליק ימני על ההלפר ← Copy User ID", TextInputStyle.Short, 40),
    input("sits", "כמות סיטים", `מספר בין 1 ל-${SIT_MAX}`, TextInputStyle.Short, 3),
    input("opinion", "חוות הדעת שלך על ההלפר", "אין? לכתוב xxx", TextInputStyle.Paragraph, OPINION_MAX),
  ));
}

/** הטופס: נספר במערכת, נשלח לערוץ בשם מי שמילא, והכפתור יורד לתחתית */
export async function handleSitModal(i: ModalSubmitInteraction) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  const helper = i.fields.getTextInputValue("helper");
  const sitsText = i.fields.getTextInputValue("sits").trim();
  const opinion = i.fields.getTextInputValue("opinion");
  let watch: SitWatch;
  try {
    watch = await addSitWatch(actor, { helper, sits: /^\d+$/.test(sitsText) ? Number(sitsText) : Number.NaN, opinion }, { owner: isOwner(i.user.id) });
  } catch (e) {
    if (!(e instanceof NgError)) await reportError(`התפקדות צפייה בסיט · <@${i.user.id}>`, e);
    // מה שהקליד חוזר אליו, כדי שיוכל להעתיק ולנסות שוב
    const typed = `\n\nמה שמילאת:\nהלפר: ${helper}\nכמות סיטים: ${sitsText}\nחוות דעת: ${opinion}`;
    return i.editReply(card(`❌ ${e instanceof NgError ? e.message : "שגיאה פנימית"}${typed}`.slice(0, 4000)));
  }
  if (env.dryRun()) return i.editReply(card(`[dry-run] הצפייה נספרה (#${watch.number}), ולא נשלחה לערוץ כי הבוט במצב בדיקה.`));

  let ch: GuildTextBasedChannel;
  try {
    ch = await rollCallChannel(i.client, i.channelId!, env.guildId(), "שרת הראשי");
    const message = renderSitWatch(watch);
    const posted = await (await webhookOf(i.client, ch)).send({
      content: message.content,
      ...await identityOf(i.client, watch.takerId),
      allowedMentions: { users: message.users, roles: [] },
    });
    await setSitMessage(watch.id, posted.id);
  } catch (e) {
    await reportError(`שליחת התפקדות צפייה בסיט #${watch.number} · <@${watch.takerId}>`, e);
    return i.editReply(card(`⚠️ הצפייה נספרה (#${watch.number}), אבל לא הצלחתי לשלוח אותה לערוץ. ההנהלה קיבלה התראה.`));
  }
  await movePanel(i.client, ch, i.isFromMessage() ? i.message : null).catch((e) => reportError("הורדת כפתור הצפיות לתחתית", e));
  return i.editReply(card(`✅ ההתפקדות נשלחה: <@${watch.helperId}> צפה ב-${watch.sits} סיטים.`));
}

const moving = new Map<string, Promise<unknown>>();

/**
 * שולח את הכפתור מחדש בתחתית ומוחק את הקודם (רק אם הוא של הבוט). ההתפקדויות עצמן לא נמחקות.
 * התפקדויות במקביל עוברות אחת אחרי השנייה, וכפתור שכבר הורד לא נשלח פעמיים.
 */
function movePanel(client: Client, ch: GuildTextBasedChannel, old: Message | null) {
  const run = (moving.get(ch.id) ?? Promise.resolve()).then(async () => {
    if (!old || old.author.id !== client.user?.id) return;
    if (!(await ch.messages.fetch(old.id).catch(() => null))) return;
    await ch.send(sitPanelMessage());
    await old.delete();
  });
  moving.set(ch.id, run.catch(() => undefined));
  return run;
}

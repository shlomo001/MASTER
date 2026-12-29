import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction } from "discord.js";
import { NgError, notifyRankChange, setRank, type Actor, type DiscordGateway } from "@ng/core";
import { roleLevelOf } from "./access.js";
import { replyPayload } from "./brand.js";
import { mainMember } from "./guilds.js";
import { reportError } from "./errors.js";

const KEY = "staff.setrank";

type PromoDetails = { reason: string; notes: string };
/** הסיבה וההערות עד שלוחצים על הכפתור. לא נכנסות למזהה הכפתור, שמוגבל ל-100 תווים */
const pendingDetails = new Map<string, PromoDetails>();

export function rememberPromoDetails(targetId: string, rankKey: string, actorId: string, details: PromoDetails) {
  if (pendingDetails.size > 500) pendingDetails.clear();
  pendingDetails.set(`${targetId}:${rankKey}:${actorId}`, details);
}

/** כפתורי "קדם בכל זאת" / "ביטול" לקידום של מי שלא היה פעיל. רק מי שהריץ את הפקודה יכול ללחוץ. */
export function promoConfirmButtons(targetId: string, rankKey: string, actorId: string) {
  const tail = `${targetId}:${rankKey}:${actorId}`;
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`promoconfirm:yes:${tail}`).setLabel("קדם בכל זאת").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`promoconfirm:no:${tail}`).setLabel("ביטול").setEmoji("✖️").setStyle(ButtonStyle.Secondary),
  );
}

export async function handlePromoConfirmButton(i: ButtonInteraction, gw: DiscordGateway) {
  const [, choice, targetId, rankKey, actorId] = i.customId.split(":");
  if (i.user.id !== actorId) {
    return i.reply({ ...replyPayload(KEY, "❌ רק מי שהריץ את הפקודה יכול לאשר את הקידום."), flags: MessageFlags.Ephemeral });
  }
  if (choice === "no") {
    return i.update({ ...replyPayload(KEY, "✖️ הקידום בוטל. לא שונה כלום."), components: [] });
  }
  // הקידום משנה רולים, כינוי וחדר ושולח הודעות, וזה לוקח יותר מ-3 השניות שדיסקורד נותן לענות.
  // לכן קודם מאשרים קבלה, ורק אז מקדמים. אחרת: "Unknown interaction", למרות שהקידום עצמו בוצע
  await i.deferUpdate();
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  try {
    const member = await mainMember(i);
    if (!member) throw new NgError("אתה לא בשרת הראשי", "FORBIDDEN");
    const details = pendingDetails.get(`${targetId}:${rankKey}:${actorId}`);
    const r = await setRank(actor, targetId!, rankKey!, gw, { confirmInactive: true, level: roleLevelOf(member), ...details });
    await notifyRankChange(gw, targetId!, r.from.displayName, r.rank.displayName);
    await i.editReply({
      ...replyPayload(KEY, `✅ הדרגה של <@${targetId}> עודכנה ל-**${r.rank.displayName}**, למרות שלא היה פעיל בשבועות האחרונים. זה נרשם בלוג הקידומים.`),
      components: [],
    });
  } catch (e) {
    if (!(e instanceof NgError)) await reportError(`אישור קידום <@${targetId}> · על ידי <@${i.user.id}>`, e);
    await i.editReply({ ...replyPayload(KEY, `❌ ${e instanceof NgError ? e.message : "שגיאה פנימית (נשלחה לערוץ השגיאות)"}`), components: [] });
  }
}

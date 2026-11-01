import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction, type GuildMember } from "discord.js";
import { NgError, notifyRankChange, setRank, type Actor, type DiscordGateway } from "@ng/core";
import { roleLevelOf } from "./access.js";
import { replyPayload } from "./brand.js";
import { reportError } from "./errors.js";

const KEY = "staff.setrank";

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
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  try {
    const r = await setRank(actor, targetId!, rankKey!, gw, { confirmInactive: true, level: roleLevelOf(i.member as GuildMember) });
    await notifyRankChange(gw, targetId!, r.from.displayName, r.rank.displayName);
    await i.update({
      ...replyPayload(KEY, `✅ הדרגה של <@${targetId}> עודכנה ל-**${r.rank.displayName}**, למרות שלא היה פעיל בשבועות האחרונים. זה נרשם בלוג הקידומים.`),
      components: [],
    });
  } catch (e) {
    if (!(e instanceof NgError)) await reportError(`אישור קידום <@${targetId}> · על ידי <@${i.user.id}>`, e);
    await i.update({ ...replyPayload(KEY, `❌ ${e instanceof NgError ? e.message : "שגיאה פנימית (נשלחה לערוץ השגיאות)"}`), components: [] });
  }
}

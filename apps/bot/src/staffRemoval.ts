import type { ChatInputCommandInteraction } from "discord.js";
import { removeStaff, type Actor } from "@ng/core";
import { promptChannelDecision } from "./events.js";
import { expelMember } from "./removal.js";

/**
 * הסרה מלאה מהצוות: סטטוס במערכת, כל הרולים, Kick מהשרת, ושאלה להנהלה מה לעשות עם החדר.
 * משמש את /staff remove ואת /blacklist add (על מי שעדיין בצוות). מחזיר הערות על מה שנכשל.
 */
export async function removeAndExpel(i: ChatInputCommandInteraction, actor: Actor, discordId: string): Promise<string[]> {
  await removeStaff(actor, discordId);
  const notes = await expelMember(i.guild!, discordId, `staff bot: removed from staff by ${i.user.tag}`);
  await promptChannelDecision(i.client, discordId);
  return notes;
}

export function removalText(discordId: string, notes: string[]): string {
  return `✅ <@${discordId}> הוסר מהצוות${notes.length ? "" : ", כל הרולים ירדו והוא הועף מהשרת"}. נשלחה להנהלה שאלה מה לעשות עם החדר האישי.`
    + (notes.length ? "\n⚠️ " + notes.join("\n⚠️ ") : "");
}

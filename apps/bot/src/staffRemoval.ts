import type { ChatInputCommandInteraction, Guild } from "discord.js";
import { removeStaff, type Actor } from "@ng/core";
import { roomAfterRemoval } from "./events.js";
import { expelMember } from "./removal.js";

export interface Removal { notes: string[]; room: string }

/**
 * הסרה מלאה מהצוות: סטטוס במערכת, כל הרולים, Kick מהשרת, והחדר האישי:
 * נחסם ברשימה השחורה: החדר נמחק. אחרת: שאלה להנהלה מה לעשות איתו.
 * משמש את /staff remove ואת /blacklist add (על מי שעדיין בצוות). ההערות הן מה שנכשל.
 */
export async function removeAndExpel(
  i: ChatInputCommandInteraction, guild: Guild, actor: Actor, discordId: string, blacklisted = false,
  details?: { newRole?: string; reason?: string; notes?: string },
): Promise<Removal> {
  await removeStaff(actor, discordId, undefined, details);
  const notes = await expelMember(guild, discordId, `staff bot: removed from staff by ${i.user.tag}`);
  const room = await roomAfterRemoval(i.client, guild, discordId, actor, blacklisted);
  return { notes, room };
}

export function removalText(discordId: string, { notes, room }: Removal): string {
  return `✅ <@${discordId}> הוסר מהצוות${notes.length ? "" : ", כל הרולים ירדו והוא הועף מהשרת"}. ${room}`
    + (notes.length ? "\n⚠️ " + notes.join("\n⚠️ ") : "");
}

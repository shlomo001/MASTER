import type { Guild, GuildMember } from "discord.js";
import { env } from "./env.js";
import { selfRoleChanges } from "./lock.js";
import { reportError } from "./errors.js";

/**
 * הוצאה מהצוות: מוריד את כל הרולים ומעיף מהשרת.
 * רולים מנוהלים (בוסטר, אינטגרציות) דיסקורד לא מאפשר להוריד, אז הם נשארים עד ה-Kick.
 * מחזיר הערות על מה שנכשל (למשל אין הרשאה, או בעל השרת).
 */
/** מי שיש לו רול מעל הבוט (הנהלה): לא נוגעים ברולים שלו ולא מוציאים אותו. זו לא שגיאה. */
export const ABOVE_BOT = "יש לו רול מעל הבוט (הנהלה), ולכן הרולים שלו לא שונו והוא לא הוצא מהשרת";

export async function expelMember(guild: Guild, memberId: string, reason: string): Promise<string[]> {
  const notes = await expelNow(guild, memberId, reason);
  const real = notes.filter((n) => !n.startsWith("[dry-run]") && n !== "האדם כבר לא בשרת" && n !== ABOVE_BOT);
  if (real.length) await reportError(`הוצאה מהצוות <@${memberId}>`, real.join("\n"));
  return notes;
}

async function expelNow(guild: Guild, memberId: string, reason: string): Promise<string[]> {
  const notes: string[] = [];
  if (env.dryRun()) return [`[dry-run] היה מוריד רולים ומעיף את ${memberId}`];
  const member = await guild.members.fetch(memberId).catch(() => null);
  if (!member) return ["האדם כבר לא בשרת"];
  if (member.id === guild.ownerId) return ["אי אפשר להעיף את בעל השרת"];
  // הנהלה (רול מעל הבוט): דיסקורד ממילא לא מאפשר, אז לא מנסים ולא מדווחים שגיאה
  if (!member.manageable) return [ABOVE_BOT];

  // השינוי הזה של הבוט, כדי שהאירוע guildMemberUpdate לא יטפל בהסרה פעם נוספת
  selfRoleChanges.mark(memberId);
  const keep = member.roles.cache.filter((r) => r.managed || r.id === guild.id).map((r) => r.id);
  try {
    await member.roles.set(keep.filter((id) => id !== guild.id), reason);
  } catch (e) {
    notes.push(`הורדת רולים: ${(e as Error).message}`);
  }

  if (!member.kickable) {
    notes.push("Kick: אין לבוט הרשאה (צריך Kick Members, והרול של הבוט מעל הרול הגבוה של האדם)");
    return notes;
  }
  try {
    await member.kick(reason);
  } catch (e) {
    notes.push(`Kick: ${(e as Error).message}`);
  }
  return notes;
}

/** מוריד רולי דרגה, למשל ממי שברשימה השחורה וקיבל רול ידנית. */
export async function removeRankRoles(member: GuildMember, roleIds: string[], reason: string): Promise<boolean> {
  const have = roleIds.filter((id) => member.roles.cache.has(id));
  if (!have.length) return true;
  if (env.dryRun()) {
    console.log(`[dry-run] would remove rank roles from ${member.id}`);
    return true;
  }
  selfRoleChanges.mark(member.id);
  try {
    await member.roles.remove(have, reason);
    return true;
  } catch (e) {
    await reportError(`הורדת רול דרגה · <@${member.id}>`, e);
    return false;
  }
}

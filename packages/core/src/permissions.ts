import { prisma } from "@ng/db";
import { NgError, type Actor } from "./types.js";
import { getSettings } from "./settings.js";

/**
 * המבצע חייב להיות בדרגה גבוהה מהיעד (אם כך מוגדר).
 * מותר: מנהל שאינו בצוות, וגם מי שהוסר מהצוות. הדרגה הישנה שלו כבר לא קובעת
 * (למשל מנהל שקיבל רול דרגה בטעות ואז הוריד אותו).
 */
export async function assertCanActOn(actor: Actor, targetDiscordId: string): Promise<void> {
  const settings = await getSettings();
  if (!settings.blockSameOrHigherRank) return;
  if (actor.id === targetDiscordId) throw new NgError("אי אפשר לבצע פעולה על עצמך", "FORBIDDEN");
  const [a, t] = await Promise.all([
    prisma.staffMember.findUnique({ where: { discordId: actor.id }, include: { rank: true } }),
    prisma.staffMember.findUnique({ where: { discordId: targetDiscordId }, include: { rank: true } }),
  ]);
  if (a && a.status !== "REMOVED" && t && a.rank.level <= t.rank.level) {
    throw new NgError("אין הרשאה לפעול על חבר צוות בדרגה שווה או גבוהה", "FORBIDDEN");
  }
}

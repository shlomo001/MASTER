import { prisma } from "@ng/db";
import { NgError, type Actor } from "./types.js";
import { getSettings } from "./settings.js";

/** המבצע חייב להיות בדרגה גבוהה מהיעד (אם כך מוגדר). מנהל שאינו בצוות (null) מותר. */
export async function assertCanActOn(actor: Actor, targetDiscordId: string): Promise<void> {
  const settings = await getSettings();
  if (!settings.blockSameOrHigherRank) return;
  if (actor.id === targetDiscordId) throw new NgError("אי אפשר לבצע פעולה על עצמך", "FORBIDDEN");
  const [a, t] = await Promise.all([
    prisma.staffMember.findUnique({ where: { discordId: actor.id }, include: { rank: true } }),
    prisma.staffMember.findUnique({ where: { discordId: targetDiscordId }, include: { rank: true } }),
  ]);
  if (a && t && a.rank.level <= t.rank.level) {
    throw new NgError("אין הרשאה לפעול על חבר צוות בדרגה שווה או גבוהה", "FORBIDDEN");
  }
}

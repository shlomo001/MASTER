import { prisma } from "@ng/db";
import { NgError, type Actor } from "./types.js";
import { getSettings } from "./settings.js";
import type { RoleLevel } from "./lock.js";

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

const isSystem = (actor: Actor) => actor.source === "SYSTEM" || actor.id === "system";

/**
 * אפשר לתת רק דרגה שנמוכה מהמבצע, ואי אפשר לצרף את עצמך. הבעלים והמערכת פטורים.
 * קודם כל לפי הרול בדיסקורד (level). בלי רול לדרגה או בלי level: לפי הדרגה שלו בצוות.
 * מי שלא ניתן לדעת מה הגובה שלו: לא.
 */
export async function assertCanGrantRank(
  actor: Actor,
  rank: { level: number; roleId: string | null },
  targetDiscordId: string,
  level?: RoleLevel,
): Promise<void> {
  if (isSystem(actor) || level?.owner) return;
  const { blockSameOrHigherRank } = await getSettings();
  if (!blockSameOrHigherRank) return;
  if (actor.id === targetDiscordId) throw new NgError("אי אפשר לתת דרגה לעצמך", "FORBIDDEN");
  const denied = new NgError("אפשר לתת רק דרגה שנמוכה מהדרגה שלך", "FORBIDDEN");
  if (level && rank.roleId) {
    if (level.topRoleId !== rank.roleId && level.atLeast(rank.roleId)) return;
    throw denied;
  }
  const a = await prisma.staffMember.findUnique({ where: { discordId: actor.id }, include: { rank: true } });
  if (!a || a.status === "REMOVED" || a.rank.level <= rank.level) throw denied;
}

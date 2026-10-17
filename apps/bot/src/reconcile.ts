import type { Guild } from "discord.js";
import { prisma } from "@ng/db";
import { audit, NgError, setRank, type Actor } from "@ng/core";
import { env } from "./env.js";

const SYSTEM: Actor = { id: "system", source: "DISCORD" };

/**
 * סנכרון ידני: אם רול הדרגה של חבר צוות בדיסקורד לא תואם את הדרגה במסד
 * (למשל הורידו לו את הרול הגבוה והשאירו רול דרגה נמוך), המסד מתעדכן לפי דיסקורד:
 * הדרגה הגבוהה מבין רולי הדרגה שיש לו. כך הסנכרון לא מחזיר רול שהוסר בכוונה.
 * בלי שום רול דרגה: לא נוגעים (זה לא הסרה מהצוות). מחזיר הערה לדוח, או null אם אין שינוי.
 * לא משנה כלום בדיסקורד. את הרולים, הכינוי והחדר מסדר הסנכרון שאחריו.
 */
export async function reconcileRank(g: Guild, discordId: string): Promise<string | null> {
  const staff = await prisma.staffMember.findUnique({ where: { discordId }, include: { rank: true } });
  if (!staff || staff.status === "REMOVED") return null;
  const member = await g.members.fetch(discordId).catch(() => null);
  if (!member) return null;
  const ranks = await prisma.rankConfig.findMany({ where: { roleId: { not: null } }, orderBy: { level: "desc" } });
  const held = ranks.filter((r) => member.roles.cache.has(r.roleId!));
  if (!held.length || held.some((r) => r.key === staff.rankKey)) return null;
  const target = held[0]!;
  const change = `${staff.rank.displayName} ← ${target.displayName}`;
  if (env.dryRun()) return `[dry-run] הדרגה תעודכן לפי דיסקורד: ${change}`;
  try {
    await setRank(SYSTEM, discordId, target.key, undefined, { skipPermission: true });
  } catch (e) {
    if (e instanceof NgError && e.code === "FORBIDDEN") return `הדרגה לא עודכנה (${change}): ${e.message}`;
    throw e;
  }
  await audit(SYSTEM, "role.detected", discordId, { rank: target.key, via: "sync" });
  return `הדרגה עודכנה לפי דיסקורד: ${change}`;
}

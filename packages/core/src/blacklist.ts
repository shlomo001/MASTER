import { prisma } from "@ng/db";
import { audit } from "./audit.js";
import { activeWhere, daysLeft, untilText } from "./duration.js";
import { notifyOnce } from "./notifications.js";
import { assertCanPassLock, lockFields, lockView, unlockFields, type RoleLevel } from "./lock.js";
import { assertCanActOn } from "./permissions.js";
import { NgError, type Actor } from "./types.js";

const DAY = 86_400_000;
const SYSTEM: Actor = { id: "system", source: "SYSTEM" };

/** הרשומה הפעילה של האדם ברשימה השחורה, או null. */
export function activeBlacklist(discordId: string, now = new Date()) {
  return prisma.blacklist.findFirst({ where: { discordId, ...activeWhere(now) }, orderBy: { createdAt: "desc" } });
}

/**
 * חסימה מהצוות (לא מהשרת). expiresAt = null לתמיד.
 * חבר צוות נחסם כשהוא עוד בצוות (נשמרת הדרגה שלו). ההסרה וההעפה באות אחר כך, בבוט.
 */
export async function addToBlacklist(
  actor: Actor, discordId: string, reason: string, expiresAt: Date | null, opts: { name?: string; lock?: RoleLevel } = {},
) {
  await assertCanActOn(actor, discordId);
  const cur = await activeBlacklist(discordId);
  if (cur) throw new NgError(`<@${discordId}> כבר ברשימה השחורה (#${cur.number}) ${untilText(cur.expiresAt)}`, "CONFLICT");
  const staff = await prisma.staffMember.findUnique({ where: { discordId } });
  const staffRank = staff && staff.status !== "REMOVED" ? staff.rankKey : null;
  const entry = await prisma.blacklist.create({
    data: { discordId, name: opts.name, staffRank, reason, by: actor.id, expiresAt, ...(opts.lock ? lockFields(actor, opts.lock) : {}) },
  });
  await audit(actor, "blacklist.add", discordId, {
    number: entry.number, reason, expiresAt, ...(staffRank ? { rank: staffRank } : {}), ...(opts.lock ? { locked: true } : {}),
  });
  return entry;
}

/**
 * הורדה מוקדמת (גם מחסימה לתמיד). הרשומה נשמרת עם מי הוריד ולמה.
 * חסימה נעולה: רק מי שבדרגה של הנועל ומעלה (level).
 */
export async function liftBlacklist(actor: Actor, discordId: string, why?: string, level?: RoleLevel) {
  const cur = await activeBlacklist(discordId);
  if (!cur) throw new NgError(`<@${discordId}> לא ברשימה השחורה`, "NOT_FOUND");
  assertCanPassLock(cur, level, `החסימה #${cur.number}`);
  const updated = await prisma.blacklist.update({
    where: { id: cur.id },
    data: { liftedAt: new Date(), liftedBy: actor.id, liftWhy: why },
  });
  await audit(actor, "blacklist.lift", discordId, { number: cur.number, reason: cur.reason, why });
  return updated;
}

/** נעילה / פתיחה של חסימה קיימת. פתיחה (או נעילה מחדש של נעולה): רק מי שבדרגה של הנועל ומעלה. */
export async function setBlacklistLock(actor: Actor, discordId: string, locked: boolean, level: RoleLevel) {
  const cur = await activeBlacklist(discordId);
  if (!cur) throw new NgError(`<@${discordId}> לא ברשימה השחורה`, "NOT_FOUND");
  assertCanPassLock(cur, level, `החסימה #${cur.number}`);
  if (!locked && !cur.lockedAt) throw new NgError(`החסימה #${cur.number} לא נעולה`, "CONFLICT");
  const updated = await prisma.blacklist.update({ where: { id: cur.id }, data: locked ? lockFields(actor, level) : unlockFields });
  await audit(actor, locked ? "blacklist.lock" : "blacklist.unlock", discordId, { number: cur.number, reason: cur.reason });
  return updated;
}

/** נקרא לפני כל כניסה לצוות. */
export async function assertNotBlacklisted(discordId: string) {
  const cur = await activeBlacklist(discordId);
  if (cur) {
    throw new NgError(`<@${discordId}> ברשימה השחורה (#${cur.number}) ${untilText(cur.expiresAt)}. סיבה: ${cur.reason}`, "FORBIDDEN");
  }
}

/** טבלת הרשימה השחורה: פעילים בלבד, מי שנגמר לו ראשון למעלה, לתמיד בסוף. */
export async function listBlacklist(now = new Date()) {
  const rows = await prisma.blacklist.findMany({
    where: activeWhere(now),
    orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
  });
  const staff = await prisma.staffMember.findMany({
    where: { discordId: { in: rows.map((r) => r.discordId) } },
    select: { discordId: true, niceName: true },
  });
  const names = new Map(staff.map((s) => [s.discordId, s.niceName]));
  return rows.map((r) => ({
    // שם: מהמערכת אם היה בצוות, אחרת השם מדיסקורד שנשמר בחסימה
    id: r.id, number: r.number, discordId: r.discordId, name: names.get(r.discordId) ?? r.name ?? null, staffRank: r.staffRank,
    reason: r.reason, by: r.by, createdAt: r.createdAt, expiresAt: r.expiresAt, daysLeft: daysLeft(r.expiresAt, now), ...lockView(r),
  }));
}

/** חסימות שהזמן שלהן נגמר: נרשמות ללוג פעם אחת. נקרא מהמתזמן. */
export async function expireBlacklist(now = new Date()) {
  const ended = await prisma.blacklist.findMany({
    where: { liftedAt: null, expiresAt: { lte: now, gte: new Date(+now - 7 * DAY) } },
  });
  let n = 0;
  for (const e of ended) {
    if (!(await notifyOnce(`blacklist-expire:${e.id}`))) continue;
    await audit(SYSTEM, "blacklist.expire", e.discordId, { number: e.number, reason: e.reason });
    n++;
  }
  return n;
}

import { NgError, type Actor } from "./types.js";

/**
 * הדרגה של מי שמבצע, לפי הרולים בדיסקורד. מגיע מהבוט או מה-API (שם יודעים מה המיקום של כל רול).
 * topRoleId: הרול הכי גבוה שלו. atLeast: האם הוא בגובה של רול מסוים ומעלה. הבעלים: תמיד מעל.
 */
export interface RoleLevel {
  owner: boolean;
  topRoleId: string | null;
  atLeast(roleId: string): boolean;
}

/** רשומה שאפשר לנעול (רשימה שחורה / עיכוב דרגה) */
export interface Lockable { lockedAt: Date | null; lockedBy: string | null; lockedRoleId: string | null }

/** רשומה נעולה: רק מי שבדרגה של הנועל ומעלה מוריד או פותח. בלי לדעת מה הדרגה שלו: לא. */
export function assertCanPassLock(e: Lockable, level: RoleLevel | undefined, what: string) {
  if (!e.lockedAt) return;
  if (level && (level.owner || (e.lockedRoleId ? level.atLeast(e.lockedRoleId) : false))) return;
  throw new NgError(`${what} נעולה על ידי <@${e.lockedBy}>. רק מי שבדרגה שלו ומעלה יכול להוריד או לפתוח אותה.`, "FORBIDDEN");
}

/** השדות לשמירה כשנועלים */
export const lockFields = (actor: Actor, level: RoleLevel) => ({ lockedAt: new Date(), lockedBy: actor.id, lockedRoleId: level.topRoleId });
export const unlockFields = { lockedAt: null, lockedBy: null, lockedRoleId: null };

/** לרשימות: האם נעול ועל ידי מי */
export const lockView = (e: Lockable) => ({ locked: !!e.lockedAt, lockedBy: e.lockedBy, lockedAt: e.lockedAt, lockedRoleId: e.lockedRoleId });

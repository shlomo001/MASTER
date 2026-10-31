import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@ng/db";

/** כמה זמן התחברות לאתר תקפה. */
export const SESSION_TTL_MS = 14 * 86_400_000;
/** בלי פעילות כל הזמן הזה: צריך להתחבר מחדש, גם אם ההתחברות עוד בתוקף */
export const SESSION_IDLE_MS = 7 * 86_400_000;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export interface SessionUser {
  discordId: string;
  name: string;
  avatar: string | null;
}

/** פותח התחברות. מחזיר את המזהה לעוגייה. במסד נשמר רק ה-hash שלו. */
export async function createSession(user: SessionUser, ttlMs = SESSION_TTL_MS): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await prisma.webSession.create({
    data: { id: hash(token), discordId: user.discordId, name: user.name, avatar: user.avatar, expiresAt: new Date(Date.now() + ttlMs) },
  });
  return token;
}

/** ההתחברות של המזהה מהעוגייה, או null אם לא קיימת או פגה. */
export async function getSession(token: string): Promise<SessionUser | null> {
  if (!token) return null;
  const s = await prisma.webSession.findUnique({ where: { id: hash(token) } });
  if (!s || s.expiresAt <= new Date()) return null;
  if (Date.now() - +s.lastSeenAt > SESSION_IDLE_MS) {
    await prisma.webSession.deleteMany({ where: { id: s.id } });
    return null;
  }
  // עדכון "נראה לאחרונה" לכל היותר פעם בשעה
  if (Date.now() - +s.lastSeenAt > 3_600_000) {
    await prisma.webSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
  }
  return { discordId: s.discordId, name: s.name, avatar: s.avatar };
}

export async function deleteSession(token: string) {
  await prisma.webSession.deleteMany({ where: { id: hash(token) } });
}

/** ניתוק מכל המכשירים. מחזיר כמה התחברויות נסגרו. */
export async function deleteUserSessions(discordId: string) {
  return (await prisma.webSession.deleteMany({ where: { discordId } })).count;
}

/** ניקוי התחברויות שפגו. */
export async function purgeSessions() {
  await prisma.webSession.deleteMany({ where: { expiresAt: { lte: new Date() } } });
}

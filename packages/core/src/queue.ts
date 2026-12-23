import { z } from "zod";
import { prisma, type PendingAction, type Prisma } from "@ng/db";
import type { Notice } from "./notice.js";
import type { DiscordGateway } from "./types.js";

/**
 * תור הפעולות לדיסקורד. האתר לא מחובר לדיסקורד: הוא רושם כאן מה לעשות, והבוט מבצע.
 * כך יש חיבור אחד לדיסקורד (הבוט), וכל פעולה מהאתר מתבצעת בדיוק כמו מפקודה.
 */
export const QUEUE_KINDS = [
  "sync_member", // כינוי, רול וחדר לפי המערכת
  "dm", // הודעה פרטית
  "alert", // ערוץ ההתראות
  "report", // ערוץ הדוחות
  "expel_member", // הסרה מלאה: רולים, Kick ושאלה על החדר
  "channel_decision", // ארכוב / מחיקה / השארה של החדר האישי
  "post_leave_request", // בקשת היעדרות לערוץ הבקשות, עם כפתורים
  "refresh_leave_request", // עדכון כרטיס הבקשה אחרי החלטה או ביטול
  "import_message", // קליטת טבלת פעילות מקישור
  "sync_mgmt", // רשימת ההנהלה מחדש (אחרי שינוי בהגדרות ההנהלה). קריאה בלבד מדיסקורד
  "register_commands", // רישום הפקודות מחדש (אחרי שנקבע שרת שני)
  "talk_board", // הודעת "צריכים שיחה": עדכון, או הודעה חדשה (repost)
  "candidate_dm", // הודעה פרטית למועמד (התקבל לצוות / הדרכה), לפי סבב מהאתר
  "broadcast_dm", // הודעה פרטית לנמען אחד מעמוד ההודעות (מיד, או כשהגיע הזמן שנקבע)
  "talk_room", // סיכום שיחה אישית לחדר האישי של חבר הצוות
] as const;
export type QueueKind = (typeof QUEUE_KINDS)[number];

/** אחרי כמה ניסיונות נעצרים. עם ההשהיה, זו כשעה של ניסיונות */
export const MAX_ATTEMPTS = 8;
/** פעולה שחיכתה יותר מזה (למשל כי הבוט היה למטה) כבר לא רלוונטית, ולא תבוצע */
export const MAX_AGE_MS = 7 * 86_400_000;
/** כמה זמן פעולה תפוסה. תהליך שקרס באמצע: הפעולה תנוסה שוב אחרי הזמן הזה */
const LOCK_MS = 120_000;

/** 15 שניות, 30 שניות, דקה... עד שעה */
export const backoffMs = (attempts: number) => Math.min(3_600_000, 15_000 * 2 ** Math.max(0, attempts - 1));

const actor = z.object({ id: z.string(), source: z.string() });
const message = z.union([z.string(), z.object({ title: z.string() }).loose()]);
const member = z.object({ discordId: z.string().min(1) });

/** מה חייב להיות בכל פעולה. התור הוא גבול אמון: מה שלא תקין לא מגיע לדיסקורד */
const PAYLOADS: Record<QueueKind, z.ZodType> = {
  sync_member: member.extend({ reconcile: z.boolean().optional() }).loose(),
  dm: member.extend({ message }).loose(),
  alert: z.object({ message }).loose(),
  report: z.object({ message }).loose(),
  expel_member: member.extend({ reason: z.string().optional(), blacklisted: z.boolean().optional(), actor: actor.optional() }).loose(),
  channel_decision: member.extend({ action: z.enum(["archive", "delete", "keep"]), actor }).loose(),
  post_leave_request: z.object({ requestId: z.string().min(1) }).loose(),
  refresh_leave_request: z.object({ requestId: z.string().min(1) }).loose(),
  import_message: z.object({ channelId: z.string().min(1), messageId: z.string().min(1), actor }).loose(),
  sync_mgmt: z.object({}).loose(),
  register_commands: z.object({}).loose(),
  talk_board: z.object({ repost: z.boolean() }).loose(),
  candidate_dm: z.object({ messageId: z.string().min(1) }).loose(),
  broadcast_dm: z.object({ recipientId: z.string().min(1) }).loose(),
  talk_room: z.object({ talkId: z.string().min(1) }).loose(),
};

export function parseQueuePayload(kind: QueueKind, payload: unknown): unknown {
  const schema = PAYLOADS[kind];
  if (!schema) throw new Error(`סוג פעולה לא מוכר: ${kind}`);
  return schema.parse(payload);
}

/** db: טרנזקציה, כשהפעולה בתור חייבת להירשם יחד עם השינוי במסד */
export function enqueue(kind: QueueKind, payload: object, db: Prisma.TransactionClient = prisma) {
  return db.pendingAction.create({ data: { kind, payload } });
}

/** gateway לאתר: כל פעולה נרשמת בתור. DM מחזיר true (נמסר לבוט); אם לא נמסר בפועל, הבוט מתריע. */
export function queueGateway(): DiscordGateway {
  return {
    async syncMember(discordId) {
      await enqueue("sync_member", { discordId });
      return { notes: ["הכינוי, הרול והחדר יתעדכנו בדיסקורד בעוד כמה שניות"] };
    },
    async dm(discordId, message: string | Notice) {
      await enqueue("dm", { discordId, message });
      return true;
    },
    async alert(message) {
      await enqueue("alert", { message });
    },
    async report(message) {
      await enqueue("report", { message });
    },
  };
}

/**
 * תופס את הפעולות הבאות לביצוע, הוותיקות קודם. פעולה אטומית אחת, כך ששני תהליכים לא תופסים אותה פעולה.
 * פעולה שנתפסה ולא הסתיימה (התהליך קרס) תנוסה שוב כשהתפיסה פגה.
 */
export async function claimPending(limit = 20, maxAttempts = MAX_ATTEMPTS, now = new Date()): Promise<PendingAction[]> {
  const until = new Date(+now + LOCK_MS);
  const oldest = new Date(+now - MAX_AGE_MS);
  const rows = await prisma.$queryRaw<PendingAction[]>`
    UPDATE "PendingAction" SET "lockedUntil" = ${until}
    WHERE "id" IN (
      SELECT "id" FROM "PendingAction"
      WHERE "done" = false AND "attempts" < ${maxAttempts} AND "createdAt" >= ${oldest} AND "nextAttemptAt" <= ${now}
        AND ("lockedUntil" IS NULL OR "lockedUntil" <= ${now})
      ORDER BY "createdAt" ASC, "id" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING *`;
  return rows.sort((a, b) => +a.createdAt - +b.createdAt || a.id.localeCompare(b.id));
}

export async function markDone(id: string) {
  await prisma.pendingAction.update({ where: { id }, data: { done: true, lockedUntil: null } });
}

export async function markFailed(id: string, error: string, now = new Date()) {
  const row = await prisma.pendingAction.update({
    where: { id },
    data: { attempts: { increment: 1 }, lastError: error.slice(0, 1000), lockedUntil: null },
  });
  return prisma.pendingAction.update({ where: { id }, data: { nextAttemptAt: new Date(+now + backoffMs(row.attempts)) } });
}

/** פעולות שחיכו יותר מדי: מסומנות כנכשלו, וחוזרות כדי לדווח עליהן */
export async function expireStalePending(now = new Date()) {
  const oldest = new Date(+now - MAX_AGE_MS);
  const stale = await prisma.pendingAction.findMany({
    where: { done: false, attempts: { lt: MAX_ATTEMPTS }, createdAt: { lt: oldest } },
    take: 50,
  });
  return Promise.all(stale.map((s) => prisma.pendingAction.update({
    where: { id: s.id },
    data: { attempts: MAX_ATTEMPTS, lastError: `פג תוקף: חיכתה יותר מ-${MAX_AGE_MS / 86_400_000} ימים` },
  })));
}

/** ניסיון נוסף לפעולה שנכשלה. מתחיל את הספירה מחדש, ומאריך את התוקף */
export async function retryPending(id: string, now = new Date()) {
  const { count } = await prisma.pendingAction.updateMany({
    where: { id, done: false },
    data: { attempts: 0, nextAttemptAt: now, lockedUntil: null, createdAt: now },
  });
  return count > 0;
}

import { prisma } from "@ng/db";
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
] as const;
export type QueueKind = (typeof QUEUE_KINDS)[number];

export function enqueue(kind: QueueKind, payload: object) {
  return prisma.pendingAction.create({ data: { kind, payload } });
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

/** הפעולות הבאות לביצוע: הוותיקות קודם, בלי שבוצעו ובלי שנכשלו יותר מדי. */
export function claimPending(limit = 20, maxAttempts = 5) {
  return prisma.pendingAction.findMany({
    where: { done: false, attempts: { lt: maxAttempts } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
  });
}

export async function markDone(id: string) {
  await prisma.pendingAction.update({ where: { id }, data: { done: true } });
}

export function markFailed(id: string, error: string) {
  return prisma.pendingAction.update({ where: { id }, data: { attempts: { increment: 1 }, lastError: error.slice(0, 1000) } });
}

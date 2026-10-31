import { Prisma, prisma } from "@ng/db";

/** האם המפתח כבר נרשם (בלי לרשום) */
export async function wasNotified(key: string): Promise<boolean> {
  return !!(await prisma.notificationLog.findUnique({ where: { key } }));
}

const DAY = 86_400_000;

/** ניקוי יומי: שורות ישנות שכבר לא נדרשות. היומן המלא נשמר שנתיים, התחברויות 90 יום. */
export async function pruneOldRecords(now = new Date()) {
  const ago = (days: number) => new Date(+now - days * DAY);
  const [queue, logs, auth, notes] = await Promise.all([
    prisma.pendingAction.deleteMany({ where: { done: true, createdAt: { lt: ago(30) } } }),
    prisma.auditLog.deleteMany({ where: { createdAt: { lt: ago(730) } } }),
    prisma.auditLog.deleteMany({ where: { action: { startsWith: "auth." }, createdAt: { lt: ago(90) } } }),
    prisma.notificationLog.deleteMany({ where: { createdAt: { lt: ago(730) } } }),
  ]);
  return { queue: queue.count, logs: logs.count, auth: auth.count, notifications: notes.count };
}

/**
 * רושם מפתח (למשל warn-expiring:<id>) פעם אחת בלבד. מחזיר false אם כבר נרשם.
 * בטוח גם כששתי קריאות רצות במקביל: ה-unique במסד מכריע, בלי "בדיקה ואז יצירה".
 */
export async function notifyOnce(key: string): Promise<boolean> {
  try {
    await prisma.notificationLog.create({ data: { key } });
    return true;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return false;
    throw e;
  }
}

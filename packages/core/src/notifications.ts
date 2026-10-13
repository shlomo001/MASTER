import { Prisma, prisma } from "@ng/db";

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

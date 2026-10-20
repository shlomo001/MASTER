import { prisma } from "@ng/db";

/**
 * דרגות ברירת מחדל. רולים וקטגוריות מוגדרים אחר כך (/config rank או האתר).
 * זמני הקידום לפי נוהל ההנהלה: הלפר 21 יום, מודרייטור 30, אדמין 45.
 * טיקטים נדרשים רק מהלפר. שאר הדרגות נמדדות לפי רפורטים בלבד.
 */
export const DEFAULT_RANKS = [
  { key: "senior_admin", displayName: "אדמין ראשי", nickPrefix: "SA", channelSuffix: "senior-admin", level: 4, minDaysForPromo: 9999, minReports: 40, minTickets: 0, promoNote: "דורש אישור של הנהלת קהילה ומעלה" },
  { key: "admin", displayName: "אדמין", nickPrefix: "AD", channelSuffix: "admin", level: 3, minDaysForPromo: 45, minReports: 50, minTickets: 0 },
  { key: "moderator", displayName: "מודרייטור", nickPrefix: "MD", channelSuffix: "mod", level: 2, minDaysForPromo: 30, minReports: 60, minTickets: 0 },
  { key: "helper", displayName: "הלפר", nickPrefix: "HP", channelSuffix: "helper", level: 1, minDaysForPromo: 21, minReports: 0, minTickets: 30 },
];

/** רק בשרת שאין בו דרגות בכלל. דרגות קיימות (כולל מינימום 0 שהוגדר בכוונה) לא נדרסות ולא נוספות לידן. */
export async function seedRanks() {
  if (await prisma.rankConfig.count()) return;
  await prisma.rankConfig.createMany({ data: DEFAULT_RANKS, skipDuplicates: true });
}

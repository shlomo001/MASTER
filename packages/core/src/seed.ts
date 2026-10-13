import { prisma } from "@ng/db";

/** דרגות ברירת מחדל. קידומות/רולים/קטגוריות מוגדרים אחר כך (פקודה או אתר). */
export const DEFAULT_RANKS = [
  { key: "senior_admin", displayName: "אדמין ראשי", nickPrefix: "[SA]", channelPrefix: "sa", level: 4, minDaysForPromo: 9999 },
  { key: "admin", displayName: "אדמין", nickPrefix: "[A]", channelPrefix: "admin", level: 3, minDaysForPromo: 30 },
  { key: "moderator", displayName: "מודרייטור", nickPrefix: "[M]", channelPrefix: "mod", level: 2, minDaysForPromo: 30 },
  { key: "helper", displayName: "הלפר", nickPrefix: "[H]", channelPrefix: "helper", level: 1, minDaysForPromo: 14 },
];

export async function seedRanks() {
  for (const r of DEFAULT_RANKS) {
    await prisma.rankConfig.upsert({ where: { key: r.key }, create: r, update: {} });
  }
}

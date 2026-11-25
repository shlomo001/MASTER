import { prisma } from "@ng/db";
import { israelTimeToUtc, startOfIsraelDay } from "@ng/core";

/** תחילת החודש בשעון ישראל. התקרה החודשית מתאפסת ב-1 לחודש */
export function startOfIsraelMonth(now: Date): Date {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit" })
    .format(now).split("-").map(Number);
  return israelTimeToUtc(y!, m!, 1);
}

/** כמה הוצאנו החודש, ובכמה שאלות */
export async function monthSpend(now = new Date()): Promise<{ usd: number; questions: number }> {
  const r = await prisma.aiUsage.aggregate({ where: { createdAt: { gte: startOfIsraelMonth(now) } }, _sum: { costUsd: true }, _count: true });
  return { usd: r._sum.costUsd ?? 0, questions: r._count };
}

/** כמה שאלות שאל היום (מחצות בשעון ישראל) */
export const questionsToday = (discordId: string, now = new Date()) =>
  prisma.aiUsage.count({ where: { discordId, createdAt: { gte: startOfIsraelDay(now) } } });

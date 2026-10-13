import cron from "node-cron";
import { prisma } from "@ng/db";
import {
  eligibleForPromotion, expireWarnings, getSettings, remindExpiring, SCORE_LABELS, warningSummary,
  type DiscordGateway,
} from "@ng/core";

export function startScheduler(gw: DiscordGateway) {
  // יומי ב-03:00: אזהרות שפגו
  cron.schedule("0 3 * * *", () => run("expire", async () => {
    const n = (await expireWarnings(gw)).length;
    if (n) console.log(`[cron] expired ${n} warnings`);
  }));
  // כל יום ב-09:00: תזכורות על אזהרות שעומדות לרדת
  cron.schedule("0 9 * * *", () => run("remind", () => remindExpiring(gw)));
  // בדיקה שעתית אם הגיע זמן הדוח השבועי
  cron.schedule("5 * * * *", () => run("weekly", async () => {
    const s = (await getSettings()).weeklyReport;
    const now = new Date();
    if (!s.enabled || now.getDay() !== s.day || now.getHours() !== s.hour) return;
    const key = `weekly:${now.toISOString().slice(0, 10)}`;
    if (await prisma.notificationLog.findUnique({ where: { key } })) return;
    await prisma.notificationLog.create({ data: { key } });
    await gw.report(await buildWeeklyReport());
  }));
}

async function run(name: string, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { console.error(`[cron:${name}]`, e); }
}

export async function buildWeeklyReport(now = new Date()): Promise<string> {
  const weekAgo = new Date(+now - 7 * 86_400_000);
  const [inactive, newMembers, expired, onLeave, promo] = await Promise.all([
    prisma.staffMember.findMany({
      where: { status: "ACTIVE", notSlot: false, activity: "INACTIVE" },
      include: { rank: true }, orderBy: { rank: { level: "desc" } },
    }),
    prisma.staffMember.findMany({ where: { joinedAt: { gte: weekAgo }, status: { not: "REMOVED" } } }),
    prisma.warning.findMany({ where: { removeWhy: "expired", removedAt: { gte: weekAgo } }, include: { staff: true } }),
    prisma.leave.findMany({ where: { endedEarly: false, fromDate: { lte: now }, toDate: { gte: now } }, include: { staff: true } }),
    eligibleForPromotion(now),
  ]);
  const list = (xs: string[]) => (xs.length ? xs.join(", ") : "אין");
  return [
    "📊 **דוח שבועי - צוות**",
    `🔴 לא פעילים (${inactive.length}): ${list(inactive.map((m) => `<@${m.discordId}>`))}`,
    `🆕 כניסות חדשות: ${list(newMembers.map((m) => `<@${m.discordId}>`))}`,
    `✅ אזהרות שפגו: ${list(expired.map((w) => `<@${w.staff.discordId}>`))}`,
    `🏖️ בחופשה: ${list(onLeave.map((l) => `<@${l.staff.discordId}>`))}`,
    `⬆️ זכאים לקידום: ${list(promo.map((p) => `<@${p.discordId}> (${p.daysInRank} ימים)`))}`,
  ].join("\n");
}

export { SCORE_LABELS, warningSummary };

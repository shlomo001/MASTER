import cron from "node-cron";
import { reportError } from "./errors.js";
import { prisma } from "@ng/db";
import {
  eligibleForPromotion, evaluateActivity, expireBlacklist, expireRankHolds, expireWarnings, listBlacklist, listRankHolds, untilText, syncLeaveStatuses, getSettings, remindExpiring, SCORE_LABELS, warningSummary,
  day, israelWeekdayHour, notifyOnce, type DiscordGateway, type Notice,
} from "@ng/core";

/** כל השעות כאן בשעון ישראל, גם כשהשרת רץ ב-UTC (למשל בענן). */
const TZ = { timezone: "Asia/Jerusalem" };

export function startScheduler(gw: DiscordGateway) {
  // יומי ב-03:00: אזהרות שפגו
  cron.schedule("0 3 * * *", () => run("expire", async () => {
    const n = (await expireWarnings(gw)).length;
    if (n) console.log(`[cron] expired ${n} warnings`);
  }), TZ);
  // כל שעה: היעדרויות שהגיעו לתאריך הסיום (נרשמות לערוץ ההיעדרויות)
  cron.schedule("15 * * * *", () => run("leaves", () => syncLeaveStatuses(gw)), TZ);
  // כל שעה: רשימה שחורה ועיכובי דרגה שהזמן שלהם נגמר (לוג + הודעה פרטית)
  cron.schedule("20 * * * *", () => run("holds", async () => {
    await expireBlacklist();
    await expireRankHolds(gw);
  }), TZ);
  // כל יום ב-09:00: תזכורות על אזהרות שעומדות לרדת
  cron.schedule("0 9 * * *", () => run("remind", () => remindExpiring(gw)), TZ);
  // בדיקה שעתית אם הגיע זמן הדוח השבועי
  cron.schedule("5 * * * *", () => run("weekly", async () => {
    const s = (await getSettings()).weeklyReport;
    const now = new Date();
    const { weekday, hour } = israelWeekdayHour(now);
    if (!s.enabled || weekday !== s.day || hour !== s.hour) return;
    if (!(await notifyOnce(`weekly:${now.toISOString().slice(0, 10)}`))) return;
    await gw.report(await buildWeeklyReport());
  }), TZ);
}

async function run(name: string, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { await reportError(`משימה מתוזמנת: ${name}`, e); }
}

/** רשימה לשדה בכרטיס (עד 1024 תווים). */
const list = (xs: string[]) => {
  const s = xs.length ? xs.join(", ") : "אין";
  return s.length > 1024 ? `${s.slice(0, 1000)}… (ועוד)` : s;
};

export async function buildWeeklyReport(now = new Date()): Promise<Notice> {
  const weekAgo = new Date(+now - 7 * 86_400_000);
  const [inactive, newMembers, expired, onLeave, promo, holds, blacklist] = await Promise.all([
    prisma.staffMember.findMany({
      where: { status: "ACTIVE", notSlot: false, activity: "INACTIVE" },
      include: { rank: true }, orderBy: { rank: { level: "desc" } },
    }),
    prisma.staffMember.findMany({ where: { joinedAt: { gte: weekAgo }, status: { not: "REMOVED" } } }),
    prisma.warning.findMany({ where: { removeWhy: "expired", removedAt: { gte: weekAgo } }, include: { staff: true } }),
    prisma.leave.findMany({ where: { endedEarly: false, fromDate: { lte: now }, toDate: { gte: now } }, include: { staff: true } }),
    eligibleForPromotion(now),
    listRankHolds(now),
    listBlacklist(now),
  ]);
  const ev = await evaluateActivity({ id: "system", source: "SYSTEM" }, { update: false });
  const below = ev.results.filter((r) => r.pct < 100);
  return {
    tone: "info",
    title: "📊 דוח שבועי · צוות",
    description: `סיכום מצב הצוות נכון ל-${day(now)}.`,
    fields: [
      { name: `🔴 לא פעילים (${inactive.length})`, value: list(inactive.map((m) => `<@${m.discordId}>`)) },
      { name: `📉 לא עברו את המינימום${ev.error ? "" : ` (${below.length})`}`, value: ev.error ?? list(below.map((r) => `<@${r.discordId}> ${r.pct}%`)) },
      { name: `🆕 הצטרפו השבוע (${newMembers.length})`, value: list(newMembers.map((m) => `<@${m.discordId}>`)) },
      { name: `⌛ אזהרות שפגו (${expired.length})`, value: list(expired.map((w) => `<@${w.staff.discordId}>`)) },
      { name: `🗓️ בהיעדרות כעת (${onLeave.length})`, value: list(onLeave.map((l) => `<@${l.staff.discordId}>`)) },
      { name: `⬆️ זכאים לקידום (${promo.length})`, value: list(promo.map((p) => `<@${p.discordId}> (${p.daysInRank} ימים)`)) },
      { name: `⏸️ קידום מעוכב (${holds.length})`, value: list(holds.map((h) => `<@${h.discordId}> ${untilText(h.expiresAt)}`)) },
      { name: "⛔ רשימה שחורה", value: `${blacklist.length} רשומות פעילות · \`/blacklist list\`` },
    ],
  };
}

export { SCORE_LABELS, warningSummary };

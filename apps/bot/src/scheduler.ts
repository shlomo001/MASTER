import cron from "node-cron";
import { reportError } from "./errors.js";
import {
  buildWeeklyReport, expireBlacklist, expireRankHolds, expireWarnings, syncLeaveStatuses, getSettings, remindExpiring, SCORE_LABELS, warningSummary,
  israelWeekdayHour, notifyOnce, publishWeeklyReport, type DiscordGateway,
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
    await publishWeeklyReport(gw, "system");
  }), TZ);
}

async function run(name: string, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { await reportError(`משימה מתוזמנת: ${name}`, e); }
}

export { buildWeeklyReport, SCORE_LABELS, warningSummary };

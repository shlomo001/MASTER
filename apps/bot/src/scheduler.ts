import cron from "node-cron";
import type { Client } from "discord.js";
import { pollActivitySource } from "./activitySource.js";
import { reportError } from "./errors.js";
import {
  buildWeeklyReport, expireBlacklist, expireRankHolds, expireWarnings, syncLeaveStatuses, getSettings, remindExpiring, SCORE_LABELS, warningSummary,
  israelWeekdayHour, notifyOnce, wasNotified, expireMgmtWarnings, publishWeeklyReport, checkActivityStreaks, startOfIsraelWeek, day, runClosedWeek, sendDueTalkReminders, dispatchDueBroadcasts, ensureDutyCycles, sendDueDutyReminders, dutyDates, DUTY_GROUP_SIZE, type DiscordGateway,
} from "@ng/core";

/** כל השעות כאן בשעון ישראל, גם כשהשרת רץ ב-UTC (למשל בענן). */
const TZ = { timezone: "Asia/Jerusalem" };

export function startScheduler(gw: DiscordGateway, client: Client) {
  // יומי ב-03:00: אזהרות שפגו
  cron.schedule("0 3 * * *", () => run("expire", async () => {
    const n = (await expireWarnings(gw)).length;
    if (n) console.log(`[cron] expired ${n} warnings`);
    // אזהרות הנהלה: רק הודעה פרטית, בלי לוגים בדיסקורד
    const m = (await expireMgmtWarnings(gw)).length;
    if (m) console.log(`[cron] expired ${m} management warnings`);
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
  // כל שעה: כשמתחיל שבוע חדש, מי שהיה מתחת למינימום כמה שבועות ברצף (בשבועות שהסתיימו)
  cron.schedule("30 * * * *", () => run("streaks", () => alertActivityStreaks(gw)), TZ);
  // בדיקה שעתית אם הגיע זמן הדוח השבועי
  cron.schedule("5 * * * *", () => run("weekly", () => sendWeeklyReportIfDue(gw)), TZ);
  // כל 5 דקות: טבלאות הפעילות מהשרת השני (כבוי עד שמפעילים בהגדרות).
  // הן מתאפסות ידנית, וקריאה תכופה מצמצמת את מה שאובד לפני איפוס
  cron.schedule("*/5 * * * *", () => run("activity-source", () => pollActivitySource(client)), TZ);
  // כל 10 דקות: נסגר שבוע (איפוס)? מי שלא עבר מינימום נכנס ל"צריכים שיחה", ונשלחת הודעה חדשה (דרך התור)
  cron.schedule("2-59/10 * * * *", () => run("talk-needs", () => runClosedWeek()), TZ);
  // כל 5 דקות: תזכורות "צריכים שיחה" שהגיע זמנן (הודעה פרטית דרך התור)
  cron.schedule("1-59/5 * * * *", () => run("talk-reminders", () => sendDueTalkReminders()), TZ);
  // כל דקה: הודעות מעמוד ההודעות שהגיע הזמן שלהן (נכנסות לתור, והבוט שולח אחד אחד)
  cron.schedule("* * * * *", () => run("broadcasts", () => sendDueBroadcasts(gw)), TZ);
  // כל 10 דקות: תורנות ההנהלה. הסבב הבא מוכן בתחילת השבוע הרביעי, ובראשון מ-10:00 תזכורת לאחראים של השבוע
  cron.schedule("4-59/10 * * * *", () => run("duty", () => runDuty(gw)), TZ);
}

/** תורנות הנהלה: סבב חדש (עם התראה אם יש שבוע להשלים), ותזכורות של ראשון. בלי שמות בהתראות */
export async function runDuty(gw: DiscordGateway, now = new Date()) {
  const cycle = await ensureDutyCycles(now);
  if (cycle) {
    const short = cycle.weeks.filter((w) => w.slots.length < DUTY_GROUP_SIZE).length;
    await gw.alert({
      tone: "info",
      title: `🗓️ סבב התורנות הבא מוכן (#${cycle.number})`,
      description: `הטבלה ל-${dutyDates(cycle.startsAt, cycle.weeks.length)} נוצרה באתר, בעמוד "תורנות הנהלה".${short ? ` יש ${short === 1 ? "שבוע אחד" : `${short} שבועות`} עם פחות מ-${DUTY_GROUP_SIZE} אחראים, שאפשר להשלים ידנית.` : ""}`,
      fields: [],
    });
  }
  for (const r of await sendDueDutyReminders(now)) {
    if (!r.skipped.length) continue;
    await gw.alert({
      tone: "warning",
      title: `🗓️ תורנות: ${r.skipped.length === 1 ? "אחראי אחד לא קיבל" : `${r.skipped.length} אחראים לא קיבלו`} תזכורת`,
      description: `בשבוע ${r.week} של סבב #${r.cycle} יש שמות שהוספו ידנית בלי חשבון דיסקורד, ולכן הבוט לא יכול לשלוח להם הודעה. כדאי לעדכן אותם ידנית.`,
      fields: [],
    });
  }
}

/**
 * הודעות מתוזמנות שהגיע זמנן. בטוח גם אחרי הפעלה מחדש: מה שלא נשלח בזמן נשלח בדקה הראשונה שהבוט חוזר,
 * ואם האיחור גדול מדי ההודעה מבוטלת ויש התראה, כדי שמי שתזמן יידע.
 */
export async function sendDueBroadcasts(gw: DiscordGateway, now = new Date()) {
  const { sent, expired } = await dispatchDueBroadcasts(now);
  for (const b of expired) {
    await gw.alert({
      tone: "warning",
      title: `⏰ הודעה מתוזמנת #${b.number} לא נשלחה`,
      description: `ההודעה "${b.title}" שתוזמנה ל-<t:${Math.floor(+b.sendAt / 1000)}:F> בוטלה, כי הבוט לא היה זמין בזמן שנקבע. אפשר לשלוח אותה מחדש מעמוד ההודעות.`,
      fields: [{ name: "תוזמנה על ידי", value: `<@${b.by}>` }],
    });
  }
  return sent.length;
}

/**
 * הדוח נשלח בשעה שהוגדרה, ואם הבוט היה למטה אז: בשעה שאחרי, עד סוף היום שאחריו.
 * נרשם רק אחרי שהצליח, כך שכישלון ינוסה שוב בשעה הבאה.
 */
export async function sendWeeklyReportIfDue(gw: DiscordGateway, now = new Date()) {
  const s = (await getSettings()).weeklyReport;
  const { weekday, hour } = israelWeekdayHour(now);
  if (!s.enabled) return false;
  const today = weekday === s.day && hour >= s.hour;
  const yesterday = weekday === (s.day + 1) % 7;
  if (!today && !yesterday) return false;
  const scheduled = new Date(+now - (yesterday ? 86_400_000 : 0));
  const key = `weekly:${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(scheduled)}`;
  if (await wasNotified(key)) return false;
  await publishWeeklyReport(gw, "system");
  await notifyOnce(key);
  return true;
}

const WEEK_MS = 7 * 86_400_000;

/** התראה (פעם אחת לשבוע) על מי שמתחת למינימום X שבועות ברצף. רק התראה, בלי פעולה. */
export async function alertActivityStreaks(gw: DiscordGateway, now = new Date()) {
  const { activityStreak } = await getSettings();
  if (!activityStreak.enabled || activityStreak.weeks < 1) return 0;
  // השבוע שהסתיים: ראשון שלפני השבוע הנוכחי
  const closed = startOfIsraelWeek(new Date(+startOfIsraelWeek(now) - WEEK_MS / 2));
  if (!(await notifyOnce(`activity-streak:${closed.toISOString()}`))) return 0;
  const list = await checkActivityStreaks(closed, activityStreak.weeks);
  if (!list.length) return 0;
  const week = (d: Date) => day(new Date(+d + 12 * 3_600_000));
  await gw.alert({
    tone: "warning",
    title: `📉 מתחת למינימום ${activityStreak.weeks} שבועות ברצף`,
    description: list.map((m) => `<@${m.discordId}> · ${m.rankName} · ${m.weeks.map((w) => `${week(w.weekStart)}: ${w.pct}%`).join(" · ")}`).join("\n").slice(0, 3900),
    fields: [{ name: "מה עכשיו", value: "רק התראה. ההחלטה בידי ההנהלה." }],
  });
  return list.length;
}

async function run(name: string, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) { await reportError(`משימה מתוזמנת: ${name}`, e); }
}

export { buildWeeklyReport, SCORE_LABELS, warningSummary };

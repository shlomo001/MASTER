/** תאריכים כמו בכרטיסים בדיסקורד: תאריך מלא + "לפני יום", בשעון ישראל. */
const TZ = "Asia/Jerusalem";

const dayFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, weekday: "short", day: "numeric", month: "numeric", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("he-IL", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const rtf = new Intl.RelativeTimeFormat("he", { numeric: "auto" });

const toDate = (d: string | Date) => (d instanceof Date ? d : new Date(d));

export const day = (d: string | Date) => dayFmt.format(toDate(d));
export const moment = (d: string | Date) => `${dayFmt.format(toDate(d))}, ${timeFmt.format(toDate(d))}`;

/** "לפני יומיים" / "בעוד 3 ימים" / "היום" */
export function relative(d: string | Date): string {
  const diff = +toDate(d) - Date.now();
  const abs = Math.abs(diff);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536e6], ["month", 2592e6], ["week", 6048e5], ["day", 864e5], ["hour", 36e5], ["minute", 6e4]];
  for (const [unit, ms] of units) if (abs >= ms) return rtf.format(Math.round(diff / ms), unit);
  return "עכשיו";
}

/** תחילת שבוע: ראשון 00:00 בישראל, שזה עדיין שבת בערב ב-UTC. מוסיפים חצי יום כדי להציג את יום ראשון */
export const weekLabel = (iso: string) => day(new Date(+new Date(iso) + 12 * 3_600_000));

export const until = (d: string | Date | null) => (d ? `עד ${day(d)}` : "לתמיד");
export const daysLeft = (n: number | null) => (n === null ? "" : n === 1 ? "נשאר יום אחד" : `נשארו ${n} ימים`);

/** ISO של היום / עוד n ימים, לשדות תאריך */
export const isoDay = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
};

export const SCORE = ["טוב מאוד", "טוב", "סביר", "רע"] as const;
/** הסטטוס נקבע בסוף תקופה, והאחוז מתעדכן תוך כדי. לכן הם יכולים להיות שונים. */
export const STATUS_HINT = "הסטטוס נקבע לפי התקופה האחרונה שנסגרה. האחוז הוא של התקופה הנוכחית ומתעדכן תוך כדי.";
export const ACTIVITY = { ACTIVE: "פעיל", PARTIAL: "פעיל חלקית", INACTIVE: "לא פעיל" } as const;
export const ACTIVITY_TONE = { ACTIVE: "success", PARTIAL: "warning", INACTIVE: "danger" } as const;
export const ACTIVITY_ICON = { ACTIVE: "🟢", PARTIAL: "🟡", INACTIVE: "🔴" } as const;

/**
 * המדדים שהדרגה נמדדת לפיהם, בתור "ערך/מינימום". הלפר: רק טיקטים. שאר הדרגות: רק רפורטים.
 * מדד עם מינימום 0 לא מוצג, כדי שלא ייראה כמו דרישה.
 */
export function measured(
  n: { reports: number | null; tickets: number | null },
  min: { reports: number; tickets: number },
): { label: string; value: number; min: number }[] {
  return [
    { label: "רפורטים (R)", value: n.reports ?? 0, min: min.reports },
    { label: "טיקטים", value: n.tickets ?? 0, min: min.tickets },
  ].filter((x) => x.min > 0);
}

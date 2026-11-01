/**
 * מפרש תאריך חופשי כמו בשיטס: "19.7.2026", "1.8,2026", "9.19.2026" (חודש ויום הפוכים).
 * מחזיר null אם אי אפשר לפרש.
 */
export function parseLooseDate(input: unknown): Date | null {
  if (input instanceof Date) return isNaN(+input) ? null : input;
  if (typeof input !== "string") return null;
  const m = input.trim().match(/^(\d{1,2})[.,/\-](\d{1,2})[.,/\-](\d{4})$/);
  if (!m) return null;
  let day = Number(m[1]);
  let month = Number(m[2]);
  const year = Number(m[3]);
  if (month > 12 && day <= 12) [day, month] = [month, day];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day, 12));
  return d.getUTCMonth() === month - 1 ? d : null;
}

/** "14.10.2026" לפי התאריך בישראל (00:00 בישראל הוא עדיין היום הקודם ב-UTC). */
export function formatDate(d: Date): string {
  const p = israelParts(d);
  return `${p.day}.${p.month}.${p.year}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "01.11.26" לפי התאריך בישראל. */
export function formatShortDate(d: Date): string {
  const p = israelParts(d);
  return `${pad(p.day)}.${pad(p.month)}.${pad(p.year % 100)}`;
}

/** "18/10/2026" לפי התאריך בישראל. */
export function formatSlashDate(d: Date): string {
  const p = israelParts(d);
  return `${pad(p.day)}/${pad(p.month)}/${p.year}`;
}

const DAY_MS = 86_400_000;
const WEEKDAYS = ["א'", "ב'", "ג'", "ד'", "ה'", "ו'", "ש'"];

/** חלקי תאריך ושעה בשעון ישראל. */
function israelParts(d: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jerusalem", hourCycle: "h23", weekday: "short",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return {
    year: Number(get("year")), month: Number(get("month")), day: Number(get("day")),
    hour: Number(get("hour")), minute: Number(get("minute")), second: Number(get("second")),
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")),
  };
}

/** יום בשבוע (0=ראשון) ושעה בישראל, בלי קשר לאזור הזמן של השרת. */
export function israelWeekdayHour(d: Date): { weekday: number; hour: number } {
  const p = israelParts(d);
  return { weekday: p.weekday, hour: p.hour };
}

/** שעה מקומית בישראל ← UTC (מתחשב בשעון קיץ). */
export function israelTimeToUtc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date {
  const wanted = Date.UTC(y, mo - 1, d, h, mi, s);
  /** ההפרש בין שעון ישראל ל-UTC ברגע מסוים */
  const offset = (t: number) => {
    const p = israelParts(new Date(t));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  // ניחוש ראשון לפי ההפרש ב"רגע" הרצוי, ואז תיקון לפי ההפרש ברגע שיצא.
  // בלי התיקון, ליד מעבר שעון (למשל 24.10 בלילה) יוצאת שעה לא נכונה.
  const first = wanted - offset(wanted);
  return new Date(wanted - offset(first));
}

/** תחילת היום (00:00:00) בישראל של התאריך הנתון. */
export function startOfIsraelDay(d: Date): Date {
  const p = israelParts(d);
  return israelTimeToUtc(p.year, p.month, p.day, 0, 0, 0);
}

/** סוף היום (23:59:59) בישראל של התאריך הנתון. */
export function endOfIsraelDay(d: Date): Date {
  const p = israelParts(d);
  return israelTimeToUtc(p.year, p.month, p.day, 23, 59, 59);
}

/**
 * תאריך מבקשת היעדרות: "14.10.2026" או בלי שנה "14.10".
 * בלי שנה: השנה הנוכחית, ואם התאריך עבר לפני יותר משבוע, השנה הבאה (למשל בקשה בדצמבר ל-3.1).
 */
export function parseRequestDate(input: string, now = new Date()): Date | null {
  const s = input.trim();
  const full = parseLooseDate(s);
  if (full) return full;
  const m = s.match(/^(\d{1,2})[.,/\-](\d{1,2})$/);
  if (!m) return null;
  const year = israelParts(now).year;
  const tryYear = (y: number) => parseLooseDate(`${m[1]}.${m[2]}.${y}`);
  const d = tryYear(year);
  if (!d) return null;
  return +d < +now - 7 * DAY_MS ? tryYear(year + 1) : d;
}

/** "ג' 14.10.2026" (שעון ישראל). */
export function formatDayIL(d: Date): string {
  const p = israelParts(d);
  return `${WEEKDAYS[p.weekday]} ${p.day}.${p.month}.${p.year}`;
}

/** כמה ימים קלנדריים (כולל שני הקצוות) בין שני תאריכים בישראל. */
export function daysInclusive(from: Date, to: Date): number {
  return Math.round((+startOfIsraelDay(to) - +startOfIsraelDay(from)) / DAY_MS) + 1;
}

/** תחילת השבוע (ראשון 00:00) בשעון ישראל. הטבלאות מתאפסות במוצאי שבת. */
export function startOfIsraelWeek(d: Date): Date {
  const p = israelParts(d);
  // ראשון = 0. אחורה לפי היום בשבוע, ובאמצע היום (12:00) כדי לא ליפול על מעבר שעון
  const noon = israelTimeToUtc(p.year, p.month, p.day, 12, 0, 0);
  return startOfIsraelDay(new Date(+noon - p.weekday * DAY_MS));
}

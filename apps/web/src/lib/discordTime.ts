/**
 * זמן לדיסקורד: <t:שניות:צורה>. דיסקורד מציג את התג לכל אחד לפי השעון והשפה שלו,
 * כך ש"20:30" שנכתב בשעון ישראל נראה נכון גם למי שבחו"ל. הכול בדפדפן, בלי שרת.
 */

export type DiscordStyle = "F" | "f" | "D" | "d" | "t" | "T" | "R";

export const DISCORD_STYLES: { style: DiscordStyle; name: string }[] = [
  { style: "F", name: "יום, תאריך ושעה" },
  { style: "f", name: "תאריך ושעה" },
  { style: "D", name: "תאריך" },
  { style: "d", name: "תאריך קצר" },
  { style: "t", name: "שעה" },
  { style: "T", name: "שעה עם שניות" },
  { style: "R", name: "יחסי (בעוד 3 שעות)" },
];

const TZ = "Asia/Jerusalem";

/** כמה שעון ישראל מקדים את UTC ברגע מסוים (שעה או שעתיים, לפי שעון קיץ) */
function israelOffsetMs(at: Date): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  return asUtc - Math.floor(+at / 1000) * 1000;
}

/** תאריך ("2026-11-14") ושעה ("20:30") בשעון ישראל → הרגע עצמו. null אם לא תקין */
export function israelToDate(day: string, time: string): Date | null {
  const d = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const t = time.match(/^(\d{2}):(\d{2})$/);
  if (!d || !t) return null;
  const [y, m, dd, h, mi] = [+d[1]!, +d[2]!, +d[3]!, +t[1]!, +t[2]!];
  if (h > 23 || mi > 59) return null;
  const wall = Date.UTC(y, m - 1, dd, h, mi);
  const check = new Date(wall);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== dd) return null;
  // פעמיים: ההפרש יכול להשתנות בדיוק במעבר לשעון קיץ
  let at = new Date(wall - israelOffsetMs(new Date(wall)));
  at = new Date(wall - israelOffsetMs(at));
  return at;
}

export const discordTag = (at: Date, style: DiscordStyle) => `<t:${Math.floor(+at / 1000)}:${style}>`;

const FORMATS: Record<Exclude<DiscordStyle, "R">, Intl.DateTimeFormatOptions> = {
  F: { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" },
  f: { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" },
  D: { day: "numeric", month: "long", year: "numeric" },
  d: { day: "2-digit", month: "2-digit", year: "numeric" },
  t: { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  T: { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" },
};

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 86_400], ["month", 30 * 86_400], ["week", 7 * 86_400], ["day", 86_400], ["hour", 3_600], ["minute", 60], ["second", 1],
];

/** איך זה ייראה בדיסקורד למי שבשעון ישראל ובעברית (בערך: כל אחד רואה לפי ההגדרות שלו) */
export function preview(at: Date, style: DiscordStyle, now = new Date()): string {
  if (style !== "R") return new Intl.DateTimeFormat("he-IL", { timeZone: TZ, ...FORMATS[style] }).format(at);
  const diff = Math.round((+at - +now) / 1000);
  const [unit, size] = UNITS.find(([, s]) => Math.abs(diff) >= s) ?? ["second", 1];
  return new Intl.RelativeTimeFormat("he", { numeric: "auto" }).format(Math.round(diff / size), unit);
}

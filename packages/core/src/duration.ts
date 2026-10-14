import { endOfIsraelDay, formatDayIL } from "./dates.js";
import { NgError } from "./types.js";

const DAY = 86_400_000;

/** משכי זמן לרשימה השחורה ולעיכוב דרגה. */
export const DURATIONS = [
  { value: "week", name: "שבוע", days: 7 },
  { value: "2weeks", name: "שבועיים", days: 14 },
  { value: "month", name: "חודש", days: 30 },
  { value: "3months", name: "3 חודשים", days: 90 },
  { value: "forever", name: "לתמיד", days: null },
  { value: "custom", name: "מותאם (days או until)", days: null },
] as const;
export type Duration = (typeof DURATIONS)[number]["value"];

/**
 * תאריך סיום לפי הבחירה. null = לתמיד.
 * days / until גוברים על המשך שנבחר. until = סוף היום הזה בשעון ישראל.
 */
export function resolveExpiry(
  opts: { duration: Duration; days?: number | null; until?: Date | null },
  now = new Date(),
): Date | null {
  if (opts.days != null) {
    if (!Number.isInteger(opts.days) || opts.days < 1) throw new NgError("days צריך להיות מספר ימים, 1 או יותר");
    return new Date(+now + opts.days * DAY);
  }
  if (opts.until) {
    const end = endOfIsraelDay(opts.until);
    if (end <= now) throw new NgError("התאריך כבר עבר");
    return end;
  }
  if (opts.duration === "forever") return null;
  if (opts.duration === "custom") throw new NgError("במשך מותאם צריך לכתוב days (מספר ימים) או until (תאריך)");
  return new Date(+now + DURATIONS.find((d) => d.value === opts.duration)!.days! * DAY);
}

/** "עד ג' 21.10.2026" או "לתמיד". */
export function untilText(expiresAt: Date | null): string {
  return expiresAt ? `עד ${formatDayIL(expiresAt)}` : "לתמיד";
}

/** כמה ימים נשארו (מעוגל למעלה), null = לתמיד. */
export function daysLeft(expiresAt: Date | null, now = new Date()): number | null {
  return expiresAt ? Math.max(0, Math.ceil((+expiresAt - +now) / DAY)) : null;
}

/** תנאי Prisma לרשומה פעילה: לא הורדה, ועוד לא פגה. */
export const activeWhere = (now = new Date()) => ({
  liftedAt: null,
  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
});

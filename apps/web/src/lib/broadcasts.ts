/** עמוד ההודעות: מה שהאתר צריך בלי שרת (בחירת נמענים, זמנים בשעון ישראל, שמות הסטטוסים) */
import { israelToDate } from "./discordTime";
import { parseIds } from "./candidates";

export interface Audience { allStaff: boolean; ranks: string[]; mgmt: boolean; ids: string; skipOnLeave: boolean }

export const EMPTY_AUDIENCE: Audience = { allStaff: false, ranks: [], mgmt: false, ids: "", skipOnLeave: false };

/** נבחר מישהו בכלל? */
export const hasAudience = (a: Audience) => a.allStaff || a.mgmt || a.ranks.length > 0 || parseIds(a.ids).length > 0;

/** הכפתורים המהירים: כל הצוות / רק הנהלה / כולם כולל הנהלה. שאר הבחירה (ID, היעדרות) נשמרת */
export type Preset = "staff" | "mgmt" | "all";
export function applyPreset(a: Audience, p: Preset): Audience {
  return { ...a, ranks: [], allStaff: p !== "mgmt", mgmt: p !== "staff" };
}
export function presetOf(a: Audience): Preset | null {
  if (a.ranks.length) return null;
  if (a.allStaff && a.mgmt) return "all";
  if (a.allStaff) return "staff";
  if (a.mgmt) return "mgmt";
  return null;
}

/** דרגה נבחרה / בוטלה. "כל הצוות" מתבטל, כי עכשיו בוחרים דרגות */
export function toggleRank(a: Audience, key: string): Audience {
  const ranks = a.ranks.includes(key) ? a.ranks.filter((k) => k !== key) : [...a.ranks, key];
  return { ...a, allStaff: false, ranks };
}

const TZ = "Asia/Jerusalem";
/** רגע → תאריך ("2026-12-24") ושעה ("20:00") בשעון ישראל, לשדות */
export function israelParts(d: Date): { day: string; time: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** הזמנים המהירים לתזמון. "הערב" רק אם עוד לא עבר */
export function quickTimes(now = new Date()): { label: string; day: string; time: string }[] {
  const today = israelParts(now);
  const tomorrow = israelParts(new Date(+now + 86_400_000));
  const inHour = israelParts(new Date(Math.ceil((+now + 3_600_000) / 300_000) * 300_000));
  const out = [{ label: "בעוד שעה", ...inHour }];
  const tonight = israelToDate(today.day, "20:00");
  if (tonight && +tonight > +now + 5 * 60_000) out.push({ label: "הערב ב-20:00", day: today.day, time: "20:00" });
  out.push({ label: "מחר ב-10:00", day: tomorrow.day, time: "10:00" }, { label: "מחר ב-20:00", day: tomorrow.day, time: "20:00" });
  return out;
}

export type BroadcastStatus = "SCHEDULED" | "SENT" | "CANCELLED";
export const BROADCAST_STATUS: Record<BroadcastStatus, { label: string; tone: "info" | "success" | "neutral" }> = {
  SCHEDULED: { label: "⏰ מתוזמנת", tone: "info" },
  SENT: { label: "נשלחה", tone: "success" },
  CANCELLED: { label: "בוטלה", tone: "neutral" },
};

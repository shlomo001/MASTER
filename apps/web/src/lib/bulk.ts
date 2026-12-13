import { ApiError } from "./api";

/**
 * פעולה על הרבה אנשים, אחד אחרי השני (הודעה לכולם, אזהרה לכולם...).
 *
 * כשהשרת עונה "יותר מדי בקשות" (429), הבקשה לא בוצעה בכלל: מחכים כמה שהשרת ביקש
 * וממשיכים מאותו אדם. ככה גם רשימה ארוכה נשלחת עד הסוף, ולא נכשלת באמצע.
 * שגיאה אחרת (אין הרשאה, דרגה גבוהה ממך וכו') היא כישלון אמיתי: רושמים וממשיכים לבא.
 * לא מנסים שוב שגיאות שרת או רשת, כי ייתכן שהפעולה כן בוצעה, וניסיון נוסף ישלח פעמיים.
 */

export interface BulkPerson { id: string; name: string }

export interface BulkOptions {
  /** נקרא לפני כל המתנה: כמה שניות, כמה בוצעו עד עכשיו ומתוך כמה */
  onWait?: (seconds: number, done: number, total: number) => void;
  sleep?: (ms: number) => Promise<void>;
  /** כמה פעמים לכל היותר לחכות על אותו אדם לפני שמוותרים */
  maxWaits?: number;
}

export interface BulkResult { done: number; failed: string[] }

/** ברירת מחדל כשאין Retry-After, ותקרה כדי לא להיתקע על ערך מוזר */
const DEFAULT_WAIT_S = 10;
const MAX_WAIT_S = 120;

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const errMessage = (e: unknown) => (e instanceof Error ? e.message : "משהו השתבש. נסה שוב.");

export async function runBulk(people: BulkPerson[], fn: (id: string) => Promise<unknown>, opts: BulkOptions = {}): Promise<BulkResult> {
  const sleep = opts.sleep ?? realSleep;
  const maxWaits = opts.maxWaits ?? 10;
  const failed: string[] = [];
  let done = 0;
  for (const p of people) {
    for (let waits = 0; ; waits++) {
      try {
        await fn(p.id);
        done++;
        break;
      } catch (e) {
        if (e instanceof ApiError && e.status === 429 && waits < maxWaits) {
          const s = Math.min(Math.max(e.retryAfter ?? DEFAULT_WAIT_S, 1), MAX_WAIT_S);
          opts.onWait?.(s, done, people.length);
          await sleep(s * 1000);
          continue;
        }
        failed.push(`${p.name}: ${errMessage(e)}`);
        break;
      }
    }
  }
  return { done, failed };
}

/**
 * נעילה לפי מפתח: פעולות על אותו חבר צוות רצות אחת אחרי השנייה.
 * בלי זה, פקודה ואירוע שרצים במקביל יכולים שניהם לראות "אין חדר" ולפתוח שניים.
 */
export class KeyedLock {
  private tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return next;
  }
}

/**
 * שינויי רולים שהבוט עצמו עשה. האירוע guildMemberUpdate שחוזר מהם
 * לא צריך להפעיל שוב את הלוגיקה (הוספה לצוות / הסרה / סנכרון).
 */
export class SelfChanges {
  private until = new Map<string, number>();

  constructor(private windowMs = 10_000, private now = () => Date.now()) {}

  mark(memberId: string) {
    this.until.set(memberId, this.now() + this.windowMs);
  }

  isRecent(memberId: string): boolean {
    const t = this.until.get(memberId);
    if (t === undefined) return false;
    if (t < this.now()) {
      this.until.delete(memberId);
      return false;
    }
    return true;
  }
}

export const memberLock = new KeyedLock();
export const selfRoleChanges = new SelfChanges();

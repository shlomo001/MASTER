import { createHash } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import type { Env } from "./http.js";

/**
 * הגבלת קצב פשוטה בזיכרון: חלון זמן קבוע לכל מפתח.
 * כל עותק של ה-API סופר לבד, אז עם כמה עותקים המגבלה בפועל גדלה בהתאם.
 */
export interface Limit { max: number; windowMs: number }

export interface Limits {
  /** התחברות: כל בקשה עולה קריאות לדיסקורד, ולכן הכי מוגבל. לפי כתובת IP */
  auth: Limit;
  /** כל בקשה של מחובר, לפי הסשן */
  session: Limit;
  /** פעולות שמשנות משהו, לפי הסשן */
  write: Limit;
}

export const DEFAULT_LIMITS: Limits = {
  auth: { max: 20, windowMs: 5 * 60_000 },
  session: { max: 300, windowMs: 60_000 },
  write: { max: 60, windowMs: 60_000 },
};

const MAX_KEYS = 50_000;

/** מחזיר פונקציה שסופרת בקשה למפתח ואומרת כמה שניות לחכות (0 = מותר) */
export function limiter({ max, windowMs }: Limit, now: () => number = Date.now) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (key: string): number => {
    const t = now();
    if (hits.size >= MAX_KEYS) {
      for (const [k, v] of hits) if (v.resetAt <= t) hits.delete(k);
      if (hits.size >= MAX_KEYS) hits.clear();
    }
    const h = hits.get(key);
    if (!h || h.resetAt <= t) {
      hits.set(key, { count: 1, resetAt: t + windowMs });
      return 0;
    }
    h.count++;
    return h.count > max ? Math.ceil((h.resetAt - t) / 1000) : 0;
  };
}

/** כתובת הלקוח: Netlify שם אותה בכותרת משלו. בלי Netlify: הראשונה ב-X-Forwarded-For */
export function clientIp(c: Context<Env>): string {
  return c.req.header("x-nf-client-connection-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

/** הטוקן לא נשמר בזיכרון כמו שהוא */
export const sessionKey = (token: string) => createHash("sha256").update(token).digest("base64url");

export function rateLimited(check: (key: string) => number, keyOf: (c: Context<Env>) => string | null): MiddlewareHandler<Env> {
  return async (c, next) => {
    const key = keyOf(c);
    const wait = key ? check(key) : 0;
    if (wait > 0) {
      c.header("Retry-After", String(wait));
      return c.json({ error: "יותר מדי בקשות. כדאי לחכות רגע ולנסות שוב." }, 429);
    }
    await next();
  };
}

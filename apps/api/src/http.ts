import type { Context } from "hono";
import { z } from "zod";
import { DURATIONS, NgError, parseRequestDate, resolveExpiry, type Actor, type Duration, type SessionUser, type WebRole, type PermKey } from "@ng/core";

/** perms: מה מותר למחובר לפי מטריצת ההרשאות. owner: הבעלים (OWNER_IDS) */
export type Env = {
  Variables: {
    user: SessionUser; role: WebRole; actor: Actor; perms: Set<PermKey>; owner: boolean;
    /** staffMember: רשומה פעילה בצוות. mgmtMember: חבר הנהלה. mgmtAdmin: מנהל קהילה ומעלה */
    staffMember: boolean; mgmtMember: boolean; mgmtAdmin: boolean;
  };
};
export type Ctx = Context<Env>;

/** קוד שגיאה במערכת → קוד HTTP. */
export const STATUS: Record<string, 400 | 403 | 404 | 409> = { BAD_REQUEST: 400, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, NEEDS_CONFIRM: 409 };

/** תאריך מהאתר: "2026-10-14" (שדה תאריך) או "14.10" / "14.10.2026". */
export function parseDay(s: string): Date {
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const d = iso ? new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12)) : parseRequestDate(s);
  if (!d || isNaN(+d)) throw new NgError("תאריך לא תקין");
  return d;
}

/** משך זמן (רשימה שחורה / עיכוב דרגה): בחירה + ימים או תאריך. */
export const durationSchema = z.object({
  duration: z.enum(DURATIONS.map((d) => d.value) as [Duration, ...Duration[]]),
  days: z.number().int().min(1).max(3650).nullish(),
  until: z.string().max(20).nullish(),
});
export function expiryOf(b: z.infer<typeof durationSchema>): Date | null {
  return resolveExpiry({ duration: b.duration, days: b.days ?? null, until: b.until ? parseDay(b.until) : null });
}

export const discordId = z.string().regex(/^\d{17,20}$/, "מספר משתמש בדיסקורד לא תקין");
export const text = (max: number) => z.string().trim().min(1, "שדה חובה").max(max);

export async function body<T extends z.ZodTypeAny>(c: Ctx, schema: T): Promise<z.infer<T>> {
  const raw = await c.req.json().catch(() => ({}));
  return schema.parse(raw);
}

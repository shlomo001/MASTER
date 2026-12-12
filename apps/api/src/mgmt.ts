import type { Context, Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import { prisma } from "@ng/db";
import {
  checkinsBy, effectiveTopRole, endOfIsraelDay, getSettings, giveMgmtWarning, listMgmt, mgmtProfile, myMgmt, NgError, removeMgmtWarning,
  type DiscordGateway,
} from "@ng/core";
import { displayNames } from "./admin.js";
import type { Deps } from "./app.js";
import { discordId } from "./http.js";
import { body, parseDay, text, type Env } from "./http.js";

const DAY = 86_400_000;

/**
 * הגובה של משתמש בשרת לצורך ההנהלה: מיקום הרול האפקטיבי הכי גבוה (בלי רולי בוטים ורולים מוחרגים),
 * והאם הוא "מנהל קהילה ומעלה" (adminRoleId בהגדרות). null = לא בשרת.
 */
export async function mgmtStanding(deps: Deps, discordId: string): Promise<{ position: number; admin: boolean } | null> {
  const [member, roles, { mgmt }] = await Promise.all([deps.discord.member(discordId), deps.discord.roles(), getSettings()]);
  if (!member) return null;
  // הגובה לפי הרול הכי גבוה שאינו רול בוט (בעלים נחשבים גבוהים, גם אם הם לא ברשימת ההנהלה)
  const top = effectiveTopRole(member.roles, roles, mgmt.ignoredRoleIds ?? []);
  const position = top?.position ?? 0;
  const adminPos = mgmt.adminRoleId ? roles.find((r) => r.id === mgmt.adminRoleId)?.position : undefined;
  return { position, admin: adminPos !== undefined && position >= adminPos };
}

/**
 * באיזה אתר ההנהלה פעילה. ברירת המחדל: בכל האתרים (הראשי ו-dev).
 * האתר שולח את הכתובת שלו בכותרת x-ng-site. MGMT_SITES ב-.env מגביל לרשימת אתרים,
 * למשל "dev--ng-staff-manager.netlify.app" כדי לבדוק שינוי רק ב-dev.
 */
export function mgmtSiteEnabled(site: string | undefined): boolean {
  const sites = (process.env.MGMT_SITES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return !sites.length || sites.includes("*") || (!!site && sites.includes(site));
}

/** רק מנהל קהילה ומעלה (או הבעלים). נבדק בכל בקשה (עם המטמון של ההתחברות) */
const mgmtGate: MiddlewareHandler<Env> = async (c, next) => {
  if (!c.get("mgmtAdmin")) return c.json({ error: "העמוד הזה זמין רק למנהל קהילה ומעלה" }, 403);
  await next();
};

/** מותר לפעול רק על מי שנמוך ממך (הבעלים: על כולם). לא על עצמך. */
async function assertCanActOnMgmt(c: Context<Env>, deps: Deps, targetId: string) {
  const actorId = c.get("actor").id;
  if (actorId === targetId) throw new NgError("אי אפשר לפעול על עצמך", "FORBIDDEN");
  if (c.get("owner")) return;
  const [me, target] = await Promise.all([mgmtStanding(deps, actorId), mgmtStanding(deps, targetId)]);
  const stored = await prisma.mgmtMember.findUnique({ where: { discordId: targetId }, select: { topRolePosition: true } });
  const targetPos = target?.position ?? stored?.topRolePosition ?? 0;
  if (!me || me.position <= targetPos) throw new NgError("אפשר לתת או להסיר אזהרה רק למי שנמוך ממך", "FORBIDDEN");
}

const warnType = z.enum(["SINGLE", "DOUBLE", "PRE_REMOVAL"]);

export function registerMgmt(app: Hono<Env>, deps: Deps, gw: DiscordGateway, auth: MiddlewareHandler<Env>) {
  app.use("/mgmt/*", auth, mgmtGate);

  app.get("/mgmt/members", async (c) => {
    const rows = await listMgmt();
    // מה מותר למחובר: רק מי שנמוך ממנו (האתר מסתיר כפתורים, השרת אוכף)
    const me = c.get("owner") ? null : await mgmtStanding(deps, c.get("actor").id);
    return c.json(rows.map((r) => ({ ...r, canAct: r.discordId !== c.get("actor").id && (c.get("owner") || (!!me && me.position > r.topRolePosition)) })));
  });

  app.get("/mgmt/members/:id", async (c) => {
    const id = discordId.parse(c.req.param("id"));
    const p = await mgmtProfile(id);
    const me = c.get("owner") ? null : await mgmtStanding(deps, c.get("actor").id);
    return c.json({ ...p, canAct: id !== c.get("actor").id && (c.get("owner") || (!!me && me.position > p.topRolePosition)) });
  });

  /** היסטוריית ההתפקדויות שלו. כמו כל עמוד ההנהלה: מנהל קהילה ומעלה והבעלים */
  app.get("/mgmt/members/:id/checkins", async (c) => {
    const id = discordId.parse(c.req.param("id"));
    const rows = await checkinsBy(id);
    const names = await displayNames(deps, rows.flatMap((r) => r.targets));
    return c.json(rows.map((r) => ({ ...r, targetNames: r.targets.map((t) => names.get(t) ?? t) })));
  });

  app.post("/mgmt/members/:id/warnings", async (c) => {
    const b = await body(c, z.object({
      reason: text(500), type: warnType.optional(),
      days: z.number().int().min(0).max(3650).nullish(), until: z.string().max(20).nullish(),
      // תאריך תום בטקסט, למשל "החלטה של ...". לא יורדת לבד
      expiryText: z.string().trim().max(200).optional(),
    }));
    const id = discordId.parse(c.req.param("id"));
    await assertCanActOnMgmt(c, deps, id);
    // כמו באזהרות הצוות: תאריך = עד סוף אותו יום, 0 ימים = ללא תפוגה, בלי כלום = ברירת המחדל לפי סוג
    const expiresAt = b.expiryText ? null
      : b.until ? endOfIsraelDay(parseDay(b.until))
      : b.days === 0 ? null
      : b.days ? new Date(Date.now() + b.days * DAY)
      : undefined;
    const w = await giveMgmtWarning(c.get("actor"), id, { reason: b.reason, type: b.type, expiresAt, expiryText: b.expiryText || undefined }, gw);
    return c.json({ number: w.number, expiresAt: w.expiresAt }, 201);
  });

  app.post("/mgmt/warnings/:id/remove", async (c) => {
    const b = await body(c, z.object({ why: z.string().max(300).optional() }));
    const w = await prisma.mgmtWarning.findUnique({ where: { id: c.req.param("id") }, include: { member: true } });
    if (!w) throw new NgError("האזהרה לא נמצאה", "NOT_FOUND");
    await assertCanActOnMgmt(c, deps, w.member.discordId);
    await removeMgmtWarning(c.get("actor"), w.id, b.why, gw);
    return c.json({ ok: true });
  });

  // האזור האישי של חבר הנהלה: רק האזהרות שלו (ורק באתר שבו ההנהלה פעילה)
  app.get("/me/mgmt", async (c) => c.json(c.get("mgmtMember") ? await myMgmt(c.get("user").discordId) : null));
}

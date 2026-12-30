import { randomBytes } from "node:crypto";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z, ZodError } from "zod";
import { randomUUID } from "node:crypto";
import { prisma } from "@ng/db";
import {
  audit, cancelLeaveRequest, createSession, deleteSession, deleteUserSessions, enqueue, getSession, leaseHolder, leaveRange, managerRoleId, myProfile, NgError,
  getSettings, permsFor, queueGateway, requestLeave, SESSION_TTL_MS, type DiscordGateway, type PermKey, type WebRole,
  CANDIDATE_MAX_IMAGE,
} from "@ng/core";
import { requiredPerm } from "./routePerms.js";
import { registerAdmin } from "./admin.js";
import { mgmtSiteEnabled, mgmtStanding, registerMgmt } from "./mgmt.js";
import { registerMgmtLog } from "./mgmtLog.js";
import { registerSits, sitProfile } from "./sits.js";
import { registerLists } from "./lists.js";
import { registerTalkNeeds } from "./talkNeeds.js";
import { registerCandidates } from "./candidates.js";
import { registerBroadcasts } from "./broadcasts.js";
import { registerDuty } from "./duty.js";
import { registerContent } from "./content.js";
import { registerAi, type AiDeps } from "./ai/route.js";
import type { Config } from "./config.js";
import type { DiscordApi } from "./discord.js";
import { body, parseDay, STATUS, text, type Env } from "./http.js";
import { logEvent } from "./log.js";
import { clientIp, DEFAULT_LIMITS, limiter, rateLimited, sessionKey, type Limits } from "./rateLimit.js";

export interface Deps {
  config: Config;
  discord: DiscordApi;
  /** פעולות בדיסקורד. ברירת מחדל: התור שהבוט מבצע */
  gw?: DiscordGateway;
  /** הגבלות קצב. ברירת מחדל: DEFAULT_LIMITS */
  limits?: Limits;
  /** עוזר ה-AI. בלי: כבוי */
  ai?: AiDeps;
}

const SESSION_COOKIE = "ng_session";
/** הנתיב היחיד שמקבל קובץ גדול */
const IMAGE_UPLOAD = /^\/api\/admin\/candidates\/templates\/[a-z]+\/image$/;
const OAUTH_COOKIE = "ng_oauth";
/**
 * הרולים נבדקים מול דיסקורד בכל טעינת דף (/api/me) ובכל פעולה.
 * רק קריאות הנתונים שהדף שולח מיד אחרי הטעינה משתמשות בתוצאה של השניות האחרונות.
 */
const ROLE_CACHE_MS = 10_000;
/** תקלה בדיסקורד: קריאה (לא כתיבה) ממשיכה לפי התוצאה האחרונה עד הזמן הזה */
const ROLE_STALE_MS = 5 * 60_000;

/**
 * כתובת בתוך האתר בלבד (לא קישור החוצה). הדפדפן קורא \ כמו / ומדלג על טאבים,
 * לכן הכתובת מפורשת כמו שהדפדפן יפרש אותה, וכל מה שיוצא מהאתר הופך ל-/.
 */
const safePath = (p: string | undefined) => {
  const base = "https://site.invalid";
  if (!p?.startsWith("/")) return "/";
  try {
    const u = new URL(p, base);
    return u.origin === base ? u.pathname + u.search + u.hash : "/";
  } catch {
    return "/";
  }
};

export function createApp(deps: Deps) {
  const cfg = deps.config;
  const gw = deps.gw ?? queueGateway();
  const app = new Hono<Env>().basePath("/api");
  const cookie = { httpOnly: true, secure: cfg.cookieSecure, sameSite: "Lax", path: "/" } as const;

  app.use("*", secureHeaders());
  // לוג לכל בקשה (בלי query, שם יש קוד התחברות). דחיות נרשמות כאירוע אבטחה
  app.use("*", async (c, next) => {
    const id = randomUUID();
    const started = Date.now();
    c.header("X-Request-Id", id);
    await next();
    const path = c.req.path;
    if (path === "/api/health" || path === "/api/ready") return;
    const status = c.res.status;
    logEvent([401, 403, 429].includes(status) ? "warn" : "info", [401, 403, 429].includes(status) ? "security.denied" : "http.request", {
      requestId: id, method: c.req.method, path, status, ms: Date.now() - started, ip: clientIp(c),
    });
  });
  // כל בקשה עד 64KB. רק העלאת תמונה להודעה למועמדים גדולה יותר (קצת מעל 5MB, הבדיקה המדויקת ב-core)
  const smallBody = bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: "הבקשה גדולה מדי" }, 413) });
  const imageBody = bodyLimit({ maxSize: CANDIDATE_MAX_IMAGE + 64 * 1024, onError: (c) => c.json({ error: "התמונה גדולה מדי (עד 5MB)" }, 413) });
  app.use("*", (c, next) => (c.req.method === "PUT" && IMAGE_UPLOAD.test(c.req.path) ? imageBody : smallBody)(c, next));

  app.onError((err, c) => {
    if (err instanceof NgError) {
      return c.json({ error: err.message, ...(err.code === "NEEDS_CONFIRM" ? { needsConfirm: true } : {}) }, STATUS[err.code] ?? 400);
    }
    if (err instanceof ZodError) return c.json({ error: err.issues.map((i) => i.message).join(" · ") || "קלט לא תקין" }, 400);
    logEvent("error", "http.error", { path: c.req.path, method: c.req.method, message: err.message, stack: err.stack });
    return c.json({ error: "שגיאה פנימית" }, 500);
  });

  // הגנה מזיוף בקשות מאתר אחר: כל פעולה שמשנה משהו חייבת כותרת שרק האתר שלנו שולח, ו-Origin מותר
  app.use("*", async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = c.req.header("origin")?.replace(/\/$/, "");
      if (c.req.header("x-ng-csrf") !== "1" || (origin && !cfg.webOrigins.includes(origin))) {
        return c.json({ error: "בקשה לא מורשית" }, 403);
      }
    }
    await next();
  });

  // התהליך חי (לבדיקת הקונטיינר)
  app.get("/health", (c) => c.json({ ok: true }));
  // המערכת עובדת: המסד עונה והבוט מחזיק נעילה בתוקף. לניטור מבחוץ, ולכן בלי פרטים
  app.get("/ready", async (c) => {
    const ok = await leaseHolder().then((l) => !!l && new Date(l.expiresAt) > new Date()).catch(() => false);
    return c.json({ ok }, ok ? 200 : 503);
  });

  // הגבלת קצב: כל בקשה של מחובר יכולה לעלות קריאות לדיסקורד עם הטוקן של הבוט
  const limits = deps.limits ?? DEFAULT_LIMITS;
  const sessionOf = (c: Context<Env>) => {
    const token = getCookie(c, SESSION_COOKIE);
    return token ? sessionKey(token) : null;
  };
  const readLimited = rateLimited(limiter(limits.session), sessionOf);
  const writeLimited = rateLimited(limiter(limits.write), sessionOf);
  const perSession: MiddlewareHandler<Env> = (c, next) => (c.req.method === "GET" || c.req.method === "HEAD" ? readLimited : writeLimited)(c, next);
  app.use("/auth/*", rateLimited(limiter(limits.auth), clientIp));
  // כל השאר מוגבל לפי הסשן. על הכול ולא לפי רשימת נתיבים, כדי שנתיב חדש לא יישאר בלי הגבלה
  // (כך קרה ל-/mgmt-log ול-/duty). ההתחברות מוגבלת לפי IP למעלה, ובדיקות החיים פתוחות לניטור
  const UNLIMITED = /^\/api\/(auth(\/|$)|health$|ready$)/;
  app.use("*", (c, next) => (UNLIMITED.test(c.req.path) ? next() : perSession(c, next)));

  // ---------- התחברות עם דיסקורד ----------

  /**
   * הכתובת של האתר שממנו הגיעה הבקשה (אתר ראשי / dev / מקומי), מתוך הרשימה המותרת בלבד.
   * דרך Netlify הכותרות לא מכילות את כתובת האתר, ולכן הדף שולח אותה ב-?site=.
   */
  const siteOrigin = (c: { req: { header(name: string): string | undefined } }, asked?: string) => {
    const wanted = asked?.replace(/\/$/, "");
    if (wanted && cfg.webOrigins.includes(wanted)) return wanted;
    for (const host of [c.req.header("x-forwarded-host"), c.req.header("host")]) {
      const o = host && cfg.webOrigins.find((w) => new URL(w).host === host);
      if (o) return o;
    }
    return cfg.webOrigins[0]!;
  };

  app.get("/auth/login", (c) => {
    if (!cfg.clientSecret) return c.json({ error: "ההתחברות עם דיסקורד עוד לא הוגדרה (DISCORD_CLIENT_SECRET)" }, 503);
    const state = randomBytes(16).toString("base64url");
    const site = siteOrigin(c, c.req.query("site"));
    // האתר נשמר עם ה-state: בחזרה מדיסקורד צריך בדיוק את אותה כתובת חזרה
    setCookie(c, OAUTH_COOKIE, `${state}|${site}|${safePath(c.req.query("back"))}`, { ...cookie, maxAge: 600 });
    const url = new URL("https://discord.com/oauth2/authorize");
    url.search = new URLSearchParams({
      client_id: cfg.appId, response_type: "code", scope: "identify", state,
      redirect_uri: `${site}/api/auth/callback`,
    }).toString();
    return c.redirect(url.toString());
  });

  app.get("/auth/callback", async (c) => {
    const [state, site, ...back] = (getCookie(c, OAUTH_COOKIE) ?? "").split("|");
    deleteCookie(c, OAUTH_COOKIE, { path: "/" });
    const code = c.req.query("code");
    if (!state || state !== c.req.query("state") || !code) return c.redirect("/?login=failed");
    const u = await deps.discord.login(code, `${siteOrigin(c, site)}/api/auth/callback`);
    // רק מי שבשרת הדיסקורד (או הבעלים) מקבל סשן: אחרת כל חשבון דיסקורד יכול לגרום לקריאות עם הטוקן של הבוט
    if (!isOwner(u.id) && !(await deps.discord.member(u.id))) {
      await audit({ id: u.id, source: "WEB" }, "auth.denied", u.id, { ip: clientIp(c) });
      return c.redirect("/?login=denied");
    }
    await audit({ id: u.id, source: "WEB" }, "auth.login", u.id, { ip: clientIp(c) });
    const token = await createSession({ discordId: u.id, name: u.name, avatar: u.avatar });
    setCookie(c, SESSION_COOKIE, token, { ...cookie, maxAge: Math.floor(SESSION_TTL_MS / 1000) });
    return c.redirect(safePath(back.join("|")));
  });

  app.post("/auth/logout", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) await deleteSession(token);
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  // ניתוק מכל המכשירים (למשל אחרי חשד שחשבון נפרץ)
  app.post("/auth/logout-all", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    const user = token ? await getSession(token) : null;
    if (!user) return c.json({ error: "צריך להתחבר" }, 401);
    const closed = await deleteUserSessions(user.discordId);
    await audit({ id: user.discordId, source: "WEB" }, "auth.logout_all", user.discordId, { closed, ip: clientIp(c) });
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true, closed });
  });

  // ---------- מי מחובר ומה מותר לו ----------

  /** staff: רשומה פעילה בצוות. mgmtMember: חבר הנהלה (מעל הצוות). mgmtAdmin: מנהל קהילה ומעלה (ניהול אזהרות ההנהלה) */
  type Access = { role: WebRole; perms: Set<PermKey>; owner: boolean; staff: boolean; mgmtMember: boolean; mgmtAdmin: boolean };
  const isOwner = (discordId: string) => cfg.ownerIds.includes(discordId);
  const roleCache = new Map<string, Access & { until: number }>();
  /**
   * מה מותר למחובר: הרולים שלו בדיסקורד מול מטריצת ההרשאות.
   * הנהלה = מי שמורשה לצפות באזור ההנהלה (view). חבר צוות = רשומה פעילה בצוות.
   */
  async function accessOf(discordId: string, fresh: boolean, allowStale: boolean): Promise<Access> {
    const hit = roleCache.get(discordId);
    if (!fresh && hit && hit.until > Date.now()) return hit;
    const loaded = await Promise.all([
      deps.discord.member(discordId),
      prisma.staffMember.findUnique({ where: { discordId }, select: { status: true } }),
      managerRoleId(),
      getSettings(),
      prisma.mgmtMember.findUnique({ where: { discordId }, select: { status: true } }),
      mgmtStanding(deps, discordId),
    ]).catch((e: unknown) => {
      // דיסקורד לא זמין: קריאה ממשיכה לפי התוצאה האחרונה. פעולה שמשנה משהו תמיד נכשלת
      if (allowStale && hit && Date.now() - hit.until < ROLE_STALE_MS) return null;
      throw e;
    });
    if (!loaded) return hit!;
    const [member, staff, managerRole, settings, mgmt, standing] = loaded;
    const owner = isOwner(discordId);
    const perms = permsFor(member?.roles ?? null, owner, settings.permissions, managerRole);
    const isStaff = !!member && !!staff && staff.status !== "REMOVED";
    const mgmtMember = !!member && mgmt?.status === "ACTIVE";
    const mgmtAdmin = owner || !!standing?.admin;
    // חבר הנהלה או מנהל קהילה שאינו בצוות ואין לו הרשאת צפייה: מקבל גישה לאזור האישי (ולעמוד ההנהלה אם מורשה)
    // מי שיש לו רק "צריכים שיחה" (למשל אחראי צוות): נכנס לאתר, ורואה רק את העמוד הזה ואת האזור האישי
    const role: WebRole = owner || (member && perms.has("view")) ? "manager" : isStaff || (member && perms.has("talks")) ? "staff" : "none";
    const access = { role, perms, owner, staff: isStaff, mgmtMember, mgmtAdmin };
    if (roleCache.size > 5_000) roleCache.clear();
    roleCache.set(discordId, { ...access, until: Date.now() + ROLE_CACHE_MS });
    return access;
  }

  const auth: MiddlewareHandler<Env> = async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    const user = token ? await getSession(token) : null;
    if (!user) return c.json({ error: "צריך להתחבר" }, 401);
    c.set("user", user);
    // טעינת דף (/api/me) או פעולה שמשנה משהו: תמיד בדיקה טרייה מול דיסקורד
    const fresh = c.req.path === "/api/me" || c.req.method !== "GET";
    const reading = c.req.method === "GET" || c.req.method === "HEAD";
    const access = await accessOf(user.discordId, fresh, reading);
    // הנהלה (מעל הצוות): בכל האתרים, אלא אם MGMT_SITES מגביל (ראו mgmtSiteEnabled)
    const mgmtOn = mgmtSiteEnabled(c.req.header("x-ng-site"));
    const mgmtMember = mgmtOn && access.mgmtMember;
    const mgmtAdmin = mgmtOn && access.mgmtAdmin;
    // חבר הנהלה או מנהל קהילה שאינו בצוות ואין לו הרשאת צפייה: מקבל גישה לאזור האישי (ולעמוד ההנהלה אם מורשה)
    c.set("role", access.role === "none" && (mgmtMember || mgmtAdmin) ? "staff" : access.role);
    c.set("perms", access.perms);
    c.set("owner", access.owner);
    c.set("mgmtAdmin", mgmtAdmin);
    c.set("staffMember", access.staff);
    c.set("mgmtMember", mgmtMember);
    c.set("actor", { id: user.discordId, source: "WEB" });
    await next();
  };
  const staffOnly: MiddlewareHandler<Env> = async (c, next) => {
    if (c.get("role") === "none") return c.json({ error: "האתר זמין רק לחברי הצוות" }, 403);
    await next();
  };
  // כל נתיב הנהלה: ההרשאה שהוא דורש (routePerms.ts). נתיב שלא בטבלה נחסם.
  // רק מי שרואה את אזור ההנהלה, חוץ מנתיבים שפתוחים לבעלי ההרשאה גם בלעדיו ("צריכים שיחה")
  const adminGate: MiddlewareHandler<Env> = async (c, next) => {
    const route = requiredPerm(c.req.method, c.req.path);
    if (c.get("role") !== "manager" && !route?.standalone) return c.json({ error: "העמוד הזה זמין רק להנהלה" }, 403);
    const need = route?.need ?? null;
    const ok = need === "owner" ? c.get("owner") : need !== null && (Array.isArray(need) ? need : [need]).some((k) => c.get("perms").has(k));
    if (!ok) return c.json({ error: need === "owner" ? "העמוד הזה זמין רק לבעלים של המערכת" : "אין לך הרשאה לפעולה הזו" }, 403);
    await next();
  };

  // "/me/*" תופס גם את "/me" עצמו. "/me" פתוח לכל מחובר, כדי שהאתר יוכל להציג "אין לך גישה"
  app.use("/me/*", auth, async (c, next) => (c.req.path === "/api/me" ? next() : staffOnly(c, next)));
  app.use("/admin/*", auth, adminGate);

  app.get("/me", (c) => c.json({
    user: c.get("user"), role: c.get("role"), owner: c.get("owner"), perms: [...c.get("perms")],
    staff: c.get("staffMember"), mgmtMember: c.get("mgmtMember"), mgmtAdmin: c.get("mgmtAdmin"),
  }));

  // ---------- האזור האישי: רק הנתונים של המחובר ----------
  // אף נתיב כאן לא מקבל מזהה משתמש. הזהות נלקחת רק מההתחברות.

  app.get("/me/profile", async (c) => {
    const id = c.get("user").discordId;
    // בעמוד האישי: כמה צפה ולקח בלבד, בלי חוות הדעת
    return c.json({ ...await myProfile(id), sits: await sitProfile(deps, id, false) });
  });

  app.post("/me/absences", async (c) => {
    const b = await body(c, z.object({ from: z.string().max(20), to: z.string().max(20), reason: text(300) }));
    const range = leaveRange(parseDay(b.from), parseDay(b.to));
    const req = await requestLeave(c.get("actor"), c.get("user").discordId, range, b.reason);
    // הבקשה מגיעה לערוץ הבקשות בדיסקורד, עם כפתורי אישור ודחייה
    await enqueue("post_leave_request", { requestId: req.id });
    return c.json({ number: req.number, text: range.text }, 201);
  });

  app.post("/me/absences/:id/cancel", async (c) => {
    const req = await cancelLeaveRequest(c.get("actor"), c.req.param("id"));
    await enqueue("refresh_leave_request", { requestId: req.id });
    return c.json({ number: req.number });
  });

  registerAdmin(app, deps, gw);
  registerSits(app, deps);
  registerLists(app);
  registerTalkNeeds(app, deps);
  registerCandidates(app, deps);
  registerBroadcasts(app);
  registerAi(app, deps);
  registerContent(app);
  registerMgmt(app, deps, gw, auth);
  registerMgmtLog(app, deps, auth);
  registerDuty(app, deps, auth);
  return app;
}

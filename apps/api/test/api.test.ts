import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, createSession, leaveRange, removeStaff, requestLeave, seedRanks, updateSettings, type Actor } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

const ORIGIN = "https://ng-staff-manager.netlify.app";
const MGR = "999999999999999999";
const id = { boss: "100000000000000001", me: "100000000000000002", other: "100000000000000003", outsider: "100000000000000004", stranger: "100000000000000005", mgr2: "100000000000000006", sup: "100000000000000007" };
/** רול נוסף לבדיקת מטריצת ההרשאות */
const SUP = "888888888888888888";
/** מי בשרת ועם אילו רולים */
const inGuild: Record<string, string[]> = { [id.boss]: [MGR], [id.mgr2]: [MGR], [id.sup]: [SUP], [id.me]: [], [id.other]: [], [id.outsider]: [] };

const discord: DiscordApi = {
  login: vi.fn(async () => ({ id: id.me, name: "Me", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: `• HP | Name${u.slice(-1)} •` } : null)),
  user: vi.fn(async (u: string) => (u === id.stranger || u in inGuild ? { id: u, name: `user${u.slice(-1)}` } : null)),
  roles: vi.fn(async () => [
    { id: MGR, name: "Manager", position: 10, managed: false }, { id: SUP, name: "Supervisor", position: 5, managed: false },
  ]),
  channels: vi.fn(async () => []),
  channelsOf: vi.fn(async () => []),
  rolesOf: vi.fn(async () => []),
  membersOf: vi.fn(async () => []),
};
const app = createApp({
  config: { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN, "http://localhost:5173"], cookieSecure: true, ownerIds: [id.boss] },
  discord,
});
process.env.MANAGER_ROLE_ID = MGR;

const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const get = (path: string, cookie?: string) => app.request(`/api${path}`, { headers: cookie ? { cookie } : {} });
const post = (path: string, data: unknown, cookie?: string, headers: Record<string, string> = {}) =>
  app.request(`/api${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, ...(cookie ? { cookie } : {}), ...headers },
    body: JSON.stringify(data),
  });
const queued = (kind: string) => prisma.pendingAction.findMany({ where: { kind } });

async function reset() {
  for (const t of ["pendingAction", "webSession", "auditLog", "notificationLog", "reportArchive", "blacklist", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  const sys: Actor = { id: "system", source: "SYSTEM" };
  await addStaff(sys, { discordId: id.me, niceName: "Me", rankKey: "helper", activity: "ACTIVE" });
  await addStaff(sys, { discordId: id.other, niceName: "Other", rankKey: "helper" });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("login and roles", () => {
  it("health", async () => expect((await get("/health")).status).toBe(200));

  it("not logged in → 401; logged in → role", async () => {
    expect((await get("/me")).status).toBe(401);
    expect(await (await get("/me", await as(id.me))).json()).toMatchObject({ role: "staff" });
    expect(await (await get("/me", await as(id.boss))).json()).toMatchObject({ role: "manager" });
    expect(await (await get("/me", await as(id.outsider))).json()).toMatchObject({ role: "none" });
  });

  it("roles are checked again on every page load and every action (not only at login)", async () => {
    const cookie = await as(id.mgr2); // לא הבעלים: לבעלים יש תמיד הכול
    expect(await (await get("/me", cookie)).json()).toMatchObject({ role: "manager" });
    expect((await get("/admin/staff", cookie)).status).toBe(200);
    inGuild[id.mgr2] = []; // הורידו לו את רול ההנהלה בדיסקורד
    try {
      // רענון הדף: מיד בלי הנהלה
      expect(await (await get("/me", cookie)).json()).toMatchObject({ role: "none" });
      inGuild[id.mgr2] = [MGR];
      await get("/me", cookie);
      inGuild[id.mgr2] = [];
      // פעולה: נבדק מחדש גם בלי רענון
      expect((await post(`/admin/staff/${id.me}/warnings`, { reason: "x", detail: "פירוט", notes: "xxx" }, cookie)).status).toBe(403);
    } finally {
      inGuild[id.mgr2] = [MGR];
      await get("/me", cookie); // הרול חזר: רענון הדף מחזיר את ההנהלה מיד
    }
  });

  it("settings and system status: only the owner, not every manager", async () => {
    const owner = await as(id.boss);
    const manager = await as(id.mgr2);
    expect(await (await get("/me", owner)).json()).toMatchObject({ role: "manager", owner: true });
    expect(await (await get("/me", manager)).json()).toMatchObject({ role: "manager", owner: false });
    for (const path of ["/admin/status", "/admin/discord/roles", "/admin/discord/channels"]) {
      expect((await get(path, manager)).status, path).toBe(403);
      expect((await get(path, owner)).status, path).toBe(200);
    }
    expect((await post("/admin/sync", {}, manager)).status).toBe(403);
    // סנכרון ידני מהאתר: הבוט גם מעדכן דרגה לפי דיסקורד
    expect((await post("/admin/sync", {}, owner)).status).toBe(202);
    expect((await queued("sync_member")).every((q) => (q.payload as { reconcile?: boolean }).reconcile === true)).toBe(true);
    expect((await post("/admin/report/send", {}, manager)).status).toBe(403);
    const patchSettings = (cookie: string) => app.request("/api/admin/config/settings", {
      method: "PATCH", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify({}),
    });
    expect((await patchSettings(manager)).status).toBe(403);
    expect((await patchSettings(owner)).status).toBe(200);
    // רול התיוג באישורים: נשמר רק דרך הבעלים
    const patchApproval = (cookie: string) => app.request("/api/admin/config/settings", {
      method: "PATCH", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify({ approvalRoleId: "1485705892157591754" }),
    });
    expect((await patchApproval(manager)).status).toBe(403);
    expect((await patchApproval(owner)).status).toBe(200);
    expect((await (await get("/admin/config", owner)).json() as { settings: { approvalRoleId: string } }).settings.approvalRoleId).toBe("1485705892157591754");
    // הערת קידום לדרגה (מידע בלבד): נשמרת ומוצגת לכל ההנהלה; ריקה = בלי הערה
    const patchRank = (cookie: string, promoNote: string | null) => app.request("/api/admin/config/ranks/admin", {
      method: "PATCH", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify({ promoNote }),
    });
    expect((await patchRank(manager, "x")).status).toBe(403);
    expect((await patchRank(owner, "דורש אישור מיוחד")).status).toBe(200);
    const cfg = await (await get("/admin/config", manager)).json() as { ranks: { key: string; promoNote: string | null }[] };
    expect(cfg.ranks.find((r) => r.key === "admin")?.promoNote).toBe("דורש אישור מיוחד");
    await patchRank(owner, null);
    // רשימת הדרגות (לטופס הצירוף) והדוח השבועי נשארים לכל ההנהלה
    expect((await get("/admin/config", manager)).status).toBe(200);
    expect((await get("/admin/report", manager)).status).toBe(200);
  });

  it("someone in the server but not staff can't see anything", async () => {
    const res = await get("/me/profile", await as(id.outsider));
    expect(res.status).toBe(403);
  });

  it("staff can't reach management; management can", async () => {
    expect((await get("/admin/staff", await as(id.me))).status).toBe(403);
    const res = await get("/admin/staff", await as(id.boss));
    expect(res.status).toBe(200);
    expect((await res.json() as { discordId: string }[]).map((m) => m.discordId)).toEqual([id.me, id.other]);
  });

  it("activity: list of saved weeks and a past week (management only)", async () => {
    expect((await get("/admin/activity/weeks", await as(id.me))).status).toBe(403);
    const boss = await as(id.boss);
    const w = await get("/admin/activity/weeks", boss);
    expect(w.status).toBe(200);
    expect(await w.json()).toEqual({ weeks: [] });
    expect((await get("/admin/activity?week=nope", boss)).status).toBe(400);
    const past = await get("/admin/activity?week=2026-10-17T21:00:00.000Z", boss);
    expect(past.status).toBe(200);
    expect(await past.json()).toMatchObject({ results: [], error: expect.any(String) });
  });

  it("Discord login: state check, session cookie, back to the site", async () => {
    const login = await app.request("/api/auth/login?back=/me", { headers: { host: "localhost:5173" } });
    expect(login.status).toBe(302);
    const to = new URL(login.headers.get("location")!);
    expect(to.origin + to.pathname).toBe("https://discord.com/oauth2/authorize");
    expect(to.searchParams.get("redirect_uri")).toBe("http://localhost:5173/api/auth/callback");
    const state = to.searchParams.get("state")!;
    const oauthCookie = login.headers.get("set-cookie")!.split(";")[0]!;

    expect((await app.request(`/api/auth/callback?code=c&state=WRONG`, { headers: { cookie: oauthCookie } })).headers.get("location")).toContain("login=failed");

    const cb = await app.request(`/api/auth/callback?code=c&state=${state}`, { headers: { cookie: oauthCookie } });
    expect(cb.status).toBe(302);
    expect(cb.headers.get("location")).toBe("/me");
    const session = cb.headers.get("set-cookie")!;
    expect(session).toMatch(/ng_session=.+HttpOnly/i);
    expect(session).toMatch(/Secure/);
    expect(await prisma.webSession.count({ where: { discordId: id.me } })).toBe(1);
  });

  it("redirect address only from the allowed sites", async () => {
    const res = await app.request("/api/auth/login", { headers: { host: "evil.example.com" } });
    expect(new URL(res.headers.get("location")!).searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/callback`);
    const evil = await app.request(`/api/auth/login?site=${encodeURIComponent("https://evil.example.com")}`);
    expect(new URL(evil.headers.get("location")!).searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/callback`);
  });

  it("after login, only an address inside the site (no way out with \\ or a tab)", async () => {
    const backAfterLogin = async (back: string) => {
      const login = await app.request(`/api/auth/login?back=${encodeURIComponent(back)}`);
      const state = new URL(login.headers.get("location")!).searchParams.get("state");
      const cb = await app.request(`/api/auth/callback?code=c&state=${state}`, { headers: { cookie: login.headers.get("set-cookie")!.split(";")[0]! } });
      return cb.headers.get("location");
    };
    expect(await backAfterLogin("/\\evil.com")).toBe("/");
    expect(await backAfterLogin("/\t/evil.com")).toBe("/");
    expect(await backAfterLogin("//evil.com")).toBe("/");
    expect(await backAfterLogin("https://evil.com")).toBe("/");
    expect(await backAfterLogin("/admin/staff?rank=helper")).toBe("/admin/staff?rank=helper");
  });

  it("through Netlify (no site host in headers) the page names its site, and the callback uses the same one", async () => {
    const DEV = "http://localhost:5173";
    const viaProxy = { host: "ng.2-28-15-125.sslip.io" };
    const login = await app.request(`/api/auth/login?back=/me&site=${encodeURIComponent(DEV)}`, { headers: viaProxy });
    const to = new URL(login.headers.get("location")!);
    expect(to.searchParams.get("redirect_uri")).toBe(`${DEV}/api/auth/callback`);
    const oauthCookie = login.headers.get("set-cookie")!.split(";")[0]!;
    vi.mocked(discord.login).mockClear();
    const cb = await app.request(`/api/auth/callback?code=c&state=${to.searchParams.get("state")}`, { headers: { ...viaProxy, cookie: oauthCookie } });
    expect(cb.headers.get("location")).toBe("/me");
    expect(discord.login).toHaveBeenCalledWith("c", `${DEV}/api/auth/callback`);
  });

  it("logout ends the session", async () => {
    const cookie = await as(id.me);
    await post("/auth/logout", {}, cookie);
    expect((await get("/me", cookie)).status).toBe(401);
  });
});

describe("permission matrix", () => {
  const patch = (path: string, data: unknown, cookie: string) => app.request(`/api${path}`, {
    method: "PATCH", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify(data),
  });

  it("default: the management role can do everything except owner-only areas", async () => {
    const me = await (await get("/me", await as(id.mgr2))).json() as { perms: string[] };
    expect(me.perms).toEqual(expect.arrayContaining(["view", "warnings", "blacklist", "absences", "message"]));
    expect(me.perms).not.toContain("settings");
  });

  it("a role given only some actions gets exactly those (server enforced)", async () => {
    await updateSettings({ permissions: { view: [MGR, SUP], warnings: [SUP] } });
    try {
      const sup = await as(id.sup);
      expect(await (await get("/me", sup)).json()).toMatchObject({ role: "manager" });
      expect((await get("/admin/staff", sup)).status).toBe(200);
      expect((await post(`/admin/staff/${id.me}/warnings`, { reason: "x", detail: "פירוט", notes: "xxx" }, sup)).status).toBe(201);
      expect((await get("/admin/blacklist", sup)).status).toBe(403);
      expect((await post(`/admin/staff/${id.me}/remove`, { newRole: "שחקן", reason: "סיבה", notes: "xxx" }, sup)).status).toBe(403);
      // רול הניהול איבד את האזהרות, כי המפתח הוגדר בלעדיו
      expect((await post(`/admin/staff/${id.me}/warnings`, { reason: "x", detail: "פירוט", notes: "xxx" }, await as(id.mgr2))).status).toBe(403);
    } finally {
      await updateSettings({ permissions: { view: [MGR], warnings: [MGR] } });
    }
  });

  it("lock: anyone allowed can remove an unlocked entry; a locked one only from the locker's rank up", async () => {
    // רול הניהול (MGR) מעל המפקח (SUP) בדיסקורד
    await updateSettings({ permissions: { view: [MGR, SUP], blacklist: [MGR, SUP], "blacklist.lock": [MGR, SUP], rankhold: [MGR, SUP], "rankhold.lock": [MGR] } });
    const mgr = await as(id.mgr2);
    const sup = await as(id.sup);
    await get("/me", sup);
    await get("/me", mgr);
    // נעל מי שגבוה יותר: הנמוך לא מוריד ולא פותח
    expect((await post("/admin/blacklist", { discordId: id.stranger, duration: "week", reason: "x", notes: "xxx", approvedBy: id.boss, lock: true }, mgr)).status).toBe(201);
    expect((await post(`/admin/blacklist/${id.stranger}/lift`, {}, sup)).status).toBe(403);
    expect((await post(`/admin/blacklist/${id.stranger}/lock`, { locked: false }, sup)).status).toBe(403);
    const list = await (await get("/admin/blacklist", sup)).json() as { locked: boolean; lockedRoleName: string | null }[];
    expect(list[0]).toMatchObject({ locked: true, lockedRoleName: "Manager" });
    // נעל מי שנמוך יותר: הגבוה מוריד
    expect((await post("/admin/blacklist", { discordId: id.outsider, duration: "week", reason: "x", notes: "xxx", approvedBy: id.boss, lock: true }, sup)).status).toBe(201);
    expect((await post(`/admin/blacklist/${id.outsider}/lift`, {}, mgr)).status).toBe(200);
    // לא נעול: כל מי שמורשה מוריד
    expect((await post(`/admin/blacklist/${id.stranger}/lock`, { locked: false }, mgr)).status).toBe(200);
    expect((await post(`/admin/blacklist/${id.stranger}/lift`, {}, sup)).status).toBe(200);
    // עיכוב דרגה: נעילה רק למי שמורשה לנעול
    expect((await post("/admin/rankholds", { discordId: id.me, duration: "week", reason: "x", lock: true }, sup)).status).toBe(403);
    expect((await post("/admin/rankholds", { discordId: id.me, duration: "week", reason: "x", lock: true }, mgr)).status).toBe(201);
    expect((await post(`/admin/rankholds/${id.me}/lift`, {}, sup)).status).toBe(403);
    expect((await post(`/admin/rankholds/${id.me}/lift`, {}, mgr)).status).toBe(200);
  });

  it("removal with a blacklist needs the blacklist permission too", async () => {
    await updateSettings({ permissions: { view: [SUP], "staff.remove": [SUP], blacklist: [] } });
    try {
      const res = await post(`/admin/staff/${id.me}/remove`, { newRole: "שחקן", reason: "סיבה", notes: "xxx", blacklist: { duration: "week" } }, await as(id.sup));
      expect(res.status).toBe(403);
    } finally {
      await updateSettings({ permissions: { view: [MGR], "staff.remove": [MGR], blacklist: [MGR] } });
    }
  });

  it("only the owner can read or change the matrix, even a role allowed to change settings", async () => {
    await updateSettings({ permissions: { view: [MGR], settings: [MGR] } });
    try {
      expect((await get("/admin/permissions", await as(id.mgr2))).status).toBe(403);
      expect((await patch("/admin/config/settings", { permissions: { warnings: [MGR] } }, await as(id.mgr2))).status).toBe(403);
      const owner = await as(id.boss);
      const res = await get("/admin/permissions", owner);
      expect(res.status).toBe(200);
      expect((await res.json() as { keys: { key: string }[] }).keys.map((k) => k.key)).toContain("blacklist");
      expect((await app.request("/api/admin/permissions", {
        method: "PUT", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie: owner },
        body: JSON.stringify({ matrix: { warnings: [SUP] } }),
      })).status).toBe(200);
    } finally {
      await updateSettings({ permissions: { view: [MGR], settings: [], warnings: [MGR] } });
    }
  });
});

describe("protection from requests made by other sites (CSRF)", () => {
  it("a change without the site's header, or from another origin, is refused", async () => {
    const cookie = await as(id.me);
    const data = { from: "2099-01-01", to: "2099-01-02", reason: "x" };
    expect((await post("/me/absences", data, cookie, { "x-ng-csrf": "" })).status).toBe(403);
    expect((await post("/me/absences", data, cookie, { origin: "https://evil.example.com" })).status).toBe(403);
    expect(await prisma.leaveRequest.count()).toBe(0);
  });
});

describe("personal area: only your own data", () => {
  it("asking for someone else's id still returns only yours", async () => {
    const res = await get(`/me/profile?discordId=${id.other}`, await as(id.me));
    const json = await res.text();
    expect(JSON.parse(json).discordId).toBe(id.me);
    expect(json).not.toContain(id.other);
    expect(json).not.toContain("Other");
  });

  it("absence request goes to the Discord requests channel; cancel updates it", async () => {
    const cookie = await as(id.me);
    const d = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const res = await post("/me/absences", { from: d(1), to: d(3), reason: "מבחנים" }, cookie);
    expect(res.status).toBe(201);
    const req = await prisma.leaveRequest.findFirstOrThrow();
    expect((await queued("post_leave_request"))[0]!.payload).toEqual({ requestId: req.id });

    expect((await post(`/me/absences/${req.id}/cancel`, {}, cookie)).status).toBe(200);
    expect((await queued("refresh_leave_request"))[0]!.payload).toEqual({ requestId: req.id });
  });

  it("can't cancel someone else's request", async () => {
    const r = await requestLeave({ id: id.other, source: "DISCORD" }, id.other, leaveRange(new Date(Date.now() + 86_400_000), new Date(Date.now() + 2 * 86_400_000)), "x");
    expect((await post(`/me/absences/${r.id}/cancel`, {}, await as(id.me))).status).toBe(403);
  });
});

describe("management actions go through the same rules and reach Discord via the queue", () => {
  it("promoting someone who was not active: 409 needsConfirm, then promoted with confirmInactive", async () => {
    const cookie = await as(id.boss);
    // "Other" נוצר בלי פעילות (לא פעיל) ואין לו היסטוריה
    const first = await post(`/admin/staff/${id.other}/rank`, { rankKey: "moderator", reason: "סיבה", notes: "xxx" }, cookie);
    expect(first.status).toBe(409);
    expect(await first.json()).toMatchObject({ needsConfirm: true });
    expect((await prisma.staffMember.findUnique({ where: { discordId: id.other } }))?.rankKey).toBe("helper");

    const second = await post(`/admin/staff/${id.other}/rank`, { rankKey: "moderator", reason: "סיבה", notes: "xxx", confirmInactive: true }, cookie);
    expect(second.status).toBe(200);
    expect((await prisma.staffMember.findUnique({ where: { discordId: id.other } }))?.rankKey).toBe("moderator");
    const log = await prisma.auditLog.findFirst({ where: { action: "staff.setrank", target: id.other } });
    expect(log?.payload).toMatchObject({ inactiveOverride: { weeks: 2 } });

    // מי שפעיל: בלי אישור
    expect((await post(`/admin/staff/${id.me}/rank`, { rankKey: "moderator", reason: "סיבה", notes: "xxx" }, cookie)).status).toBe(200);
  });

  it("warning: logged as website, DM queued", async () => {
    const res = await post(`/admin/staff/${id.me}/warnings`, { reason: "איחור", detail: "פירוט", notes: "xxx", days: 10 }, await as(id.boss));
    expect(res.status).toBe(201);
    expect(await prisma.auditLog.findFirst({ where: { action: "warn.give" } })).toMatchObject({ source: "WEB", actor: id.boss });
    expect((await queued("dm"))[0]!.payload).toMatchObject({ discordId: id.me, message: { tone: "warning" } });
  });

  it("blacklist by Discord ID: unknown id refused; a staff member is blocked, then removed and kicked", async () => {
    const cookie = await as(id.boss);
    const bad = await post("/admin/blacklist", { discordId: "100000000000000099", duration: "week", reason: "x", notes: "xxx", approvedBy: id.boss }, cookie);
    expect(bad.status).toBe(400);
    expect((await bad.json() as { error: string }).error).toContain("אין בדיסקורד משתמש");

    const res = await post("/admin/blacklist", { discordId: id.other, duration: "forever", reason: "בגידה", notes: "xxx", approvedBy: id.boss }, cookie);
    expect(await res.json()).toMatchObject({ removedFromStaff: true });
    expect(await prisma.blacklist.findFirst({ where: { discordId: id.other } })).toMatchObject({ staffRank: "helper", name: "user3" });
    expect((await prisma.staffMember.findUnique({ where: { discordId: id.other } }))?.status).toBe("REMOVED");
    // נחסם: הבוט ימחק את החדר האישי בלי לשאול
    expect((await queued("expel_member"))[0]!.payload).toMatchObject({ discordId: id.other, blacklisted: true });

    const outside = await post("/admin/blacklist", { discordId: id.stranger, duration: "custom", days: 14, reason: "ספאם", notes: "xxx", approvedBy: id.boss }, cookie);
    expect(await outside.json()).toMatchObject({ removedFromStaff: false });
  });

  it("blacklist check by ID: anyone with view can check; the list and blocking stay restricted", async () => {
    const boss = await as(id.boss);
    await post("/admin/blacklist", { discordId: id.stranger, duration: "week", reason: "ספאם", notes: "xxx", approvedBy: id.boss }, boss);
    await updateSettings({ permissions: { view: [MGR, SUP], blacklist: [MGR] } });
    try {
      const sup = await as(id.sup);
      const res = await get(`/admin/blacklist/${id.stranger}`, sup);
      expect(res.status).toBe(200);
      const r = await res.json() as {
        active: { number: number; reason: string; daysLeft: number; byName: string | null } | null;
        user: { name: string } | null; total: number; history: { status: string }[];
      };
      expect(r.active).toMatchObject({ reason: "ספאם", daysLeft: 7 });
      expect(r.user).toEqual({ name: "user5" });
      expect(r.total).toBe(1);
      expect(r.history[0]!.status).toBe("active");

      // לא חסום, ומשתמש שלא קיים בדיסקורד
      expect(await (await get(`/admin/blacklist/${id.outsider}`, sup)).json()).toMatchObject({ active: null, total: 0, user: { name: "user4" } });
      expect(await (await get("/admin/blacklist/100000000000000099", sup)).json()).toMatchObject({ active: null, user: null });
      // חבר צוות: הדרגה מוצגת
      expect(await (await get(`/admin/blacklist/${id.me}`, sup)).json()).toMatchObject({ staff: { niceName: "Me", rankName: "הלפר" } });

      // הרשימה המלאה וחסימה: רק למורשים
      expect((await get("/admin/blacklist", sup)).status).toBe(403);
      expect((await post("/admin/blacklist", { discordId: id.outsider, duration: "week", reason: "x", notes: "xxx", approvedBy: id.boss }, sup)).status).toBe(403);
      // ID לא תקין
      expect((await get("/admin/blacklist/123", sup)).status).toBe(400);
    } finally {
      await updateSettings({ permissions: { view: [MGR], blacklist: [MGR] } });
    }
  });

  it("deciding a request updates the Discord card and DMs the member", async () => {
    const r = await requestLeave({ id: id.me, source: "DISCORD" }, id.me, leaveRange(new Date(Date.now() + 86_400_000), new Date(Date.now() + 2 * 86_400_000)), "x");
    expect((await post(`/admin/absence-requests/${r.id}/decide`, { approve: true }, await as(id.boss))).status).toBe(200);
    expect((await queued("refresh_leave_request")).map((q) => q.payload)).toEqual([{ requestId: r.id }]);
    expect((await queued("dm")).some((q) => JSON.stringify(q.payload).includes("אושרה"))).toBe(true);
  });

  it("personal room decision: only for someone already removed, and not on same-or-higher rank", async () => {
    const cookie = await as(id.boss);
    // חבר צוות פעיל: אסור לגעת בחדר שלו
    const active = await post(`/admin/staff/${id.me}/channel`, { action: "delete" }, cookie);
    expect(active.status).toBe(409);
    expect(await queued("channel_decision")).toEqual([]);

    await removeStaff({ id: "system", source: "SYSTEM" }, id.me);
    // מנהל בדרגה שווה: אסור
    await addStaff({ id: "system", source: "SYSTEM" }, { discordId: id.boss, niceName: "Boss", rankKey: "helper" });
    expect((await post(`/admin/staff/${id.me}/channel`, { action: "delete" }, cookie)).status).toBe(403);
    expect(await queued("channel_decision")).toEqual([]);

    await prisma.staffMember.delete({ where: { discordId: id.boss } });
    expect((await post(`/admin/staff/${id.me}/channel`, { action: "archive" }, cookie)).status).toBe(202);
    expect((await queued("channel_decision"))[0]!.payload).toMatchObject({ discordId: id.me, action: "archive" });
  });

  it("errors from the rules come back clearly (same-or-higher rank)", async () => {
    // מנהל שהוא גם חבר צוות בדרגה נמוכה לא יכול לפעול על דרגה גבוהה יותר
    await addStaff({ id: "system", source: "SYSTEM" }, { discordId: id.boss, niceName: "Boss", rankKey: "helper" });
    const res = await post(`/admin/staff/${id.me}/warnings`, { reason: "x", detail: "פירוט", notes: "xxx" }, await as(id.boss));
    expect(res.status).toBe(403);
    expect((await res.json() as { error: string }).error).toContain("הרשאה");
  });
});

describe("phase 2 and 3: action log, direct message, report archive, charts, export", () => {
  const onlySup = (perms: Record<string, string[]>) => updateSettings({ permissions: { view: [MGR, SUP], ...perms } });

  it("action log: who did what to whom, with names, newest first, filtered by member", async () => {
    const boss = await as(id.boss);
    await post(`/admin/staff/${id.me}/warnings`, { reason: "איחור", detail: "פירוט", notes: "xxx" }, boss);
    await post(`/admin/staff/${id.other}/notes`, { text: "הערה" }, boss);
    const res = await get(`/admin/log?member=${id.me}`, boss);
    expect(res.status).toBe(200);
    const log = await res.json() as { rows: { title: string; target: { id: string; name: string } | null; actor: { id: string }; source: string }[]; next: string | null };
    expect(log.rows[0]).toMatchObject({ title: expect.stringContaining("אזהרה"), target: { id: id.me, name: "Me" }, actor: { id: id.boss }, source: "WEB" });
    expect(log.rows.every((r) => r.target?.id === id.me || r.actor.id === id.me)).toBe(true);
    // סינון לפי סוג
    const warns = await (await get("/admin/log?group=warn", boss)).json() as { rows: { title: string }[] };
    expect(warns.rows.length).toBe(1);
  });

  it("action log: who did it has a name even when not on the staff (from Discord, else the website login)", async () => {
    const boss = await as(id.boss); // הבעלים: לא בצוות, אבל בשרת
    await post(`/admin/staff/${id.me}/warnings`, { reason: "איחור", detail: "פירוט", notes: "xxx" }, boss);
    // מישהו שכבר לא בשרת: השם מהכניסה לאתר
    await createSession({ discordId: "100000000000000077", name: "Gone Manager", avatar: null });
    await prisma.auditLog.create({ data: { actor: "100000000000000077", source: "WEB", action: "staff.note", target: id.me, payload: { text: "x" } } });
    const log = await (await get(`/admin/log?member=${id.me}`, boss)).json() as { rows: { actor: { id: string; name: string | null } }[] };
    expect(log.rows.find((r) => r.actor.id === id.boss)?.actor.name).toBe("Name1");
    expect(log.rows.find((r) => r.actor.id === "100000000000000077")?.actor.name).toBe("Gone Manager");
  });

  it("action log pages with 'before'", async () => {
    const sys: Actor = { id: "system", source: "SYSTEM" };
    for (let k = 0; k < 5; k++) await prisma.auditLog.create({ data: { actor: sys.id, source: "SYSTEM", action: "cmd.sync", createdAt: new Date(Date.UTC(2026, 0, 1 + k)) } });
    const boss = await as(id.boss);
    const first = await (await get("/admin/log?group=system&limit=3", boss)).json() as { rows: { at: string }[]; next: string | null };
    expect(first.rows.length).toBe(3);
    expect(first.next).toBe(first.rows[2]!.at);
    const second = await (await get(`/admin/log?group=system&limit=3&before=${encodeURIComponent(first.next!)}`, boss)).json() as { rows: unknown[]; next: string | null };
    expect(second.rows.length).toBe(2);
    expect(second.next).toBeNull();
  });

  it("direct message from the website: goes to the bot's queue, logged, needs the message permission", async () => {
    const res = await post(`/admin/staff/${id.me}/message`, { text: "שלום, תעדכן אותנו בבקשה" }, await as(id.boss));
    expect(res.status).toBe(202);
    expect((await queued("dm"))[0]!.payload).toMatchObject({ discordId: id.me, message: { title: "📨 הודעה מההנהלה", description: "שלום, תעדכן אותנו בבקשה" } });
    expect(await prisma.auditLog.findFirst({ where: { action: "staff.message" } })).toMatchObject({ actor: id.boss, target: id.me, source: "WEB" });

    expect((await post(`/admin/staff/${id.outsider}/message`, { text: "x" }, await as(id.boss))).status).toBe(404);
    expect((await post(`/admin/staff/${id.me}/message`, { text: "" }, await as(id.boss))).status).toBe(400);
    await onlySup({ message: [] });
    expect((await post(`/admin/staff/${id.me}/message`, { text: "x" }, await as(id.sup))).status).toBe(403);
  });

  it("direct message keeps the rank rule (not to same or higher rank)", async () => {
    await addStaff({ id: "system", source: "SYSTEM" }, { discordId: id.boss, niceName: "Boss", rankKey: "helper" });
    expect((await post(`/admin/staff/${id.me}/message`, { text: "x" }, await as(id.boss))).status).toBe(403);
  });

  it("message to many: one request, one combined log, each checked on its own", async () => {
    const boss = await as(id.boss);
    const res = await post("/admin/staff/message-bulk", { text: "שלום לכולם", ids: [id.me, id.other, id.outsider, id.me] }, boss);
    expect(res.status).toBe(202);
    const r = await res.json() as { sent: number; failed: { id: string; error: string }[] };
    expect(r.sent).toBe(2);
    expect(r.failed.map((f) => f.id)).toEqual([id.outsider]);
    expect((await queued("dm")).map((j) => (j.payload as { discordId: string }).discordId).sort()).toEqual([id.me, id.other].sort());
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "staff.message" } } })).toBe(1);
    const log = await prisma.auditLog.findFirst({ where: { action: "staff.message.bulk" } });
    expect(log).toMatchObject({ actor: id.boss, target: null, source: "WEB" });
    expect((log!.payload as { to: { id: string }[] }).to.map((t) => t.id)).toEqual([id.me, id.other]);

    expect((await post("/admin/staff/message-bulk", { text: "x", ids: [] }, boss)).status).toBe(400);
    await onlySup({ message: [] });
    expect((await post("/admin/staff/message-bulk", { text: "x", ids: [id.me] }, await as(id.sup))).status).toBe(403);
  });

  it("sending the weekly report keeps a copy in the archive", async () => {
    const boss = await as(id.boss);
    expect((await post("/admin/report/send", {}, boss)).status).toBe(202);
    const list = await (await get("/admin/reports", boss)).json() as { id: string; createdAt: string; stats: { staff: number } }[];
    expect(list.length).toBe(1);
    expect(list[0]!.stats.staff).toBe(2);
    const one = await (await get(`/admin/reports/${list[0]!.id}`, boss)).json() as { notice: { title: string } };
    expect(one.notice.title).toContain("דוח שבועי");
    await onlySup({ reports: [] });
    expect((await get("/admin/reports", await as(id.sup))).status).toBe(403);
  });

  it("charts: counts per week from the action log", async () => {
    const boss = await as(id.boss);
    await post(`/admin/staff/${id.me}/warnings`, { reason: "x", detail: "פירוט", notes: "xxx" }, boss);
    const s = await (await get("/admin/stats?weeks=4", boss)).json() as { weeks: { start: string; joins: number; warnings: number }[] };
    expect(s.weeks.length).toBe(4);
    const last = s.weeks[3]!;
    expect(last.joins).toBe(2);
    expect(last.warnings).toBe(1);
  });

  it("export for Excel: staff list as a download, only with the export permission", async () => {
    const boss = await as(id.boss);
    const res = await get("/admin/export/staff", boss);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toMatch(/attachment; filename="staff-\d{4}-\d{2}-\d{2}\.csv"/);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM: אקסל מזהה עברית
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("Me");
    expect(text).toContain(id.other);
    for (const kind of ["warnings", "activity", "log"]) expect((await get(`/admin/export/${kind}`, boss)).status, kind).toBe(200);
    expect((await get("/admin/export/secrets", boss)).status).toBe(403);
    await onlySup({ export: [] });
    expect((await get("/admin/export/staff", await as(id.sup))).status).toBe(403);
  });

  it("staff members never reach any of these", async () => {
    const me = await as(id.me);
    for (const p of ["/admin/log", "/admin/reports", "/admin/stats", "/admin/export/staff"]) expect((await get(p, me)).status, p).toBe(403);
    expect((await post(`/admin/staff/${id.other}/message`, { text: "x" }, me)).status).toBe(403);
  });
});

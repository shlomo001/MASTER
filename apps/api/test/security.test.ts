import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { acquireLease, addStaff, createSession, seedRanks } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";
import { limiter, type Limits } from "../src/rateLimit.js";

/** כניסה רק לחברי השרת, הגבלת קצב, ועקיפת דרגות דרך האתר */
const ORIGIN = "https://ng-staff-manager.netlify.app";
const MGR = "900000000000000001";
const ADMIN_ROLE = "900000000000000002";
const HELPER_ROLE = "900000000000000003";
const U = { owner: "100000000000000001", manager: "100000000000000002", member: "100000000000000003", stranger: "100000000000000004", target: "100000000000000005" };
const inGuild: Record<string, string[]> = { [U.owner]: [], [U.manager]: [MGR], [U.member]: [], [U.target]: [] };

let loginAs = U.member;
const discord: DiscordApi = {
  login: vi.fn(async () => ({ id: loginAs, name: "x", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: "name" } : null)),
  user: vi.fn(async (u: string) => ({ id: u, name: "x" })),
  roles: vi.fn(async () => [
    { id: HELPER_ROLE, name: "Helper", position: 2, managed: false },
    { id: MGR, name: "Manager", position: 5, managed: false },
    { id: ADMIN_ROLE, name: "Admin", position: 8, managed: false },
  ]),
  channels: vi.fn(async () => []),
  channelsOf: vi.fn(async () => []),
  rolesOf: vi.fn(async () => []),
  membersOf: vi.fn(async () => []),
};
const config = { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [U.owner] };
const roomy: Limits = { auth: { max: 1000, windowMs: 60_000 }, session: { max: 1000, windowMs: 60_000 }, write: { max: 1000, windowMs: 60_000 } };
const app = createApp({ config, discord, limits: roomy });
process.env.MANAGER_ROLE_ID = MGR;

const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const post = (a: typeof app, path: string, data: unknown, cookie: string) => a.request(`/api${path}`, {
  method: "POST", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify(data),
});

async function loginFlow(a: typeof app) {
  const start = await a.request("/api/auth/login");
  const state = new URL(start.headers.get("location")!).searchParams.get("state");
  return a.request(`/api/auth/callback?code=c&state=${state}`, { headers: { cookie: start.headers.get("set-cookie")!.split(";")[0]! } });
}

async function reset() {
  for (const t of ["pendingAction", "webSession", "auditLog", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  await prisma.rankConfig.update({ where: { key: "helper" }, data: { roleId: HELPER_ROLE } });
  await prisma.rankConfig.update({ where: { key: "senior_admin" }, data: { roleId: ADMIN_ROLE } });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("login", () => {
  it("someone outside the Discord server gets no session", async () => {
    loginAs = U.stranger;
    const res = await loginFlow(app);
    expect(res.headers.get("location")).toContain("login=denied");
    expect(res.headers.get("set-cookie") ?? "").not.toContain("ng_session=");
    expect(await prisma.webSession.count()).toBe(0);
  });

  it("a member of the server gets a session, and so does an owner outside it", async () => {
    loginAs = U.member;
    expect((await loginFlow(app)).headers.get("set-cookie")).toContain("ng_session=");
    delete inGuild[U.owner];
    loginAs = U.owner;
    expect((await loginFlow(app)).headers.get("set-cookie")).toContain("ng_session=");
    inGuild[U.owner] = [];
  });
});

describe("rate limits", () => {
  const tight = (over: Partial<Limits>) => createApp({ config, discord, limits: { ...roomy, ...over } });

  it("login attempts are limited per address, with Retry-After", async () => {
    const a = tight({ auth: { max: 2, windowMs: 60_000 } });
    const hit = (ip: string) => a.request("/api/auth/login", { headers: { "x-nf-client-connection-ip": ip } });
    expect((await hit("1.1.1.1")).status).toBe(302);
    expect((await hit("1.1.1.1")).status).toBe(302);
    const blocked = await hit("1.1.1.1");
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await hit("2.2.2.2")).status).toBe(302);
  });

  it("requests are limited per session, and a blocked request costs no Discord call", async () => {
    const a = tight({ session: { max: 1, windowMs: 60_000 } });
    const cookie = await as(U.member);
    expect((await a.request("/api/me", { headers: { cookie } })).status).toBe(200);
    vi.mocked(discord.member).mockClear();
    expect((await a.request("/api/me", { headers: { cookie } })).status).toBe(429);
    expect(discord.member).not.toHaveBeenCalled();
    expect((await a.request("/api/me", { headers: { cookie: await as(U.target) } })).status).toBe(200);
  });

  it("every signed-in area is limited, including the management log and duty board", async () => {
    for (const path of ["/api/mgmt-log/talks", "/api/duty", "/api/admin/staff"]) {
      const a = tight({ session: { max: 1, windowMs: 60_000 } });
      const cookie = await as(U.member);
      expect((await a.request(path, { headers: { cookie } })).status).not.toBe(429);
      expect((await a.request(path, { headers: { cookie } })).status, path).toBe(429);
    }
  });

  it("writes have their own lower limit; health is not limited", async () => {
    const a = tight({ write: { max: 1, windowMs: 60_000 }, session: { max: 1, windowMs: 60_000 } });
    const cookie = await as(U.manager);
    const write = () => post(a, "/admin/staff", {}, cookie);
    expect((await write()).status).not.toBe(429);
    expect((await write()).status).toBe(429);
    for (let i = 0; i < 5; i++) expect((await a.request("/api/health")).status).toBe(200);
  });

  it("the window resets", () => {
    let t = 0;
    const check = limiter({ max: 1, windowMs: 1000 }, () => t);
    expect(check("k")).toBe(0);
    expect(check("k")).toBe(1);
    t = 1000;
    expect(check("k")).toBe(0);
  });
});

describe("hardening", () => {
  it("security headers on every answer, and a request id", async () => {
    const res = await app.request("/api/health");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("strict-transport-security")).toContain("max-age");
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("a Discord outage: reads continue from the last result, writes fail closed", async () => {
    const cookie = await as(U.manager);
    expect((await app.request("/api/admin/staff", { headers: { cookie } })).status).toBe(200);
    vi.mocked(discord.member).mockRejectedValue(new Error("Discord down"));
    try {
      expect((await app.request("/api/me", { headers: { cookie } })).status).toBe(200);
      expect((await post(app, "/admin/staff", { discordId: U.target, rankKey: "helper" }, cookie)).status).toBe(500);
      // מי שאין לו תוצאה קודמת לא מקבל גישה
      expect((await app.request("/api/me", { headers: { cookie: await as(U.target) } })).status).toBe(500);
    } finally {
      vi.mocked(discord.member).mockImplementation(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: "name" } : null));
    }
    expect(await prisma.staffMember.count()).toBe(0);
  });

  it("logout everywhere needs a session, and closes all of them", async () => {
    const [a, b] = [await as(U.member), await as(U.member)];
    expect((await post(app, "/auth/logout-all", {}, "")).status).toBe(401);
    const res = await post(app, "/auth/logout-all", {}, a);
    expect(await res.json()).toMatchObject({ closed: 2 });
    expect((await app.request("/api/me", { headers: { cookie: b } })).status).toBe(401);
  });

  it("logins are recorded for investigation, and stay out of the general log", async () => {
    loginAs = U.member;
    await loginFlow(app);
    loginAs = U.stranger;
    await loginFlow(app);
    expect((await prisma.auditLog.findMany({ orderBy: { createdAt: "asc" } })).map((a) => a.action)).toEqual(["auth.login", "auth.denied"]);
    const log = await (await app.request("/api/admin/log", { headers: { cookie: await as(U.owner) } })).json() as { rows: unknown[] };
    expect(log.rows).toHaveLength(0);
  });

  it("a manager with a delegated settings permission cannot point the bot at a higher role or an unknown channel", async () => {
    const owner = await as(U.owner);
    const patch = (cookie: string, data: unknown) => app.request("/api/admin/config/settings", {
      method: "PATCH", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify(data),
    });
    const put = await app.request("/api/admin/permissions", {
      method: "PUT", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie: owner },
      body: JSON.stringify({ matrix: { settings: [MGR], view: [MGR] } }),
    });
    expect(put.status).toBe(200);
    const manager = await as(U.manager);
    expect((await patch(manager, { staffBaseRoleIds: [ADMIN_ROLE] })).status).toBe(403);
    expect((await patch(manager, { staffBaseRoleIds: [MGR] })).status).toBe(403);
    expect((await patch(manager, { activityChannelId: "900000000000000099" })).status).toBe(400);
    expect((await patch(manager, { staffBaseRoleIds: [HELPER_ROLE] })).status).toBe(200);
    expect((await patch(owner, { staffBaseRoleIds: [ADMIN_ROLE] })).status).toBe(200);
  });

  it("a bad id on the management routes never reaches Discord", async () => {
    const cookie = await as(U.owner);
    vi.mocked(discord.member).mockClear();
    const res = await app.request(`/api/mgmt/members/${encodeURIComponent("../../users/@me")}`, { headers: { cookie } });
    expect(res.status).toBe(400);
    expect(vi.mocked(discord.member).mock.calls.every(([u]) => /^\d+$/.test(u))).toBe(true);
  });

  it("activity import accepts only links to this server", async () => {
    const a = createApp({ config: { ...config, guildId: "900000000000000050" }, discord, limits: roomy });
    const owner = await as(U.owner);
    const link = (g: string) => ({ link: `https://discord.com/channels/${g}/900000000000000051/900000000000000052` });
    expect((await post(a, "/admin/activity/import", link("900000000000000999"), owner)).status).toBe(400);
    expect((await post(a, "/admin/activity/import", link("900000000000000050"), owner)).status).toBe(202);
  });
});

describe("readiness for outside monitoring", () => {
  it("ok only while the bot holds a valid lease; says nothing else", async () => {
    const check = async () => { const r = await app.request("/api/ready"); return [r.status, await r.json()]; };
    expect(await check()).toEqual([503, { ok: false }]);
    await acquireLease("bot", 60_000);
    expect(await check()).toEqual([200, { ok: true }]);
    await prisma.setting.update({ where: { key: "instanceLease" }, data: { value: { holder: "bot", expiresAt: new Date(Date.now() - 1000).toISOString() } } });
    expect(await check()).toEqual([503, { ok: false }]);
  });
});

describe("rank hierarchy through the website", () => {
  it("a manager cannot add themselves or give a rank at or above their top role; the owner can", async () => {
    const manager = await as(U.manager);
    expect((await post(app, "/admin/staff", { discordId: U.manager, rankKey: "helper" }, manager)).status).toBe(403);
    expect((await post(app, "/admin/staff", { discordId: U.target, rankKey: "senior_admin" }, manager)).status).toBe(403);
    expect(await prisma.staffMember.count()).toBe(0);
    expect((await post(app, "/admin/staff", { discordId: U.target, rankKey: "helper" }, manager)).status).toBe(201);
    const promote = { rankKey: "senior_admin", reason: "סיבה", notes: "xxx", confirmInactive: true };
    expect((await post(app, `/admin/staff/${U.target}/rank`, promote, manager)).status).toBe(403);
    expect((await post(app, `/admin/staff/${U.target}/rank`, promote, await as(U.owner))).status).toBe(200);
  });

  it("a member's old record does not let them act from outside the staff", async () => {
    await addStaff({ id: "system", source: "SYSTEM" }, { discordId: U.target, niceName: "t", rankKey: "helper" });
    expect((await post(app, `/admin/staff/${U.target}/rank`, { rankKey: "senior_admin", reason: "סיבה", notes: "xxx" }, await as(U.member))).status).toBe(403);
  });
});

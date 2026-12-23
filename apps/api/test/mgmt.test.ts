import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { audit, createSession, giveMgmtWarning, syncMgmtMembers, updateSettings } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

/** אזהרות להנהלה: רק מנהל קהילה ומעלה, ורק למי שנמוך ממנו. בלי לוגים ביומן הכללי. */
const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { access: "900000000000000001", adv: "900000000000000002", cm: "900000000000000003", high: "900000000000000004", sa: "900000000000000005" };
const U = { owner: "100000000000000101", cm1: "100000000000000102", cm2: "100000000000000103", high: "100000000000000104", adv: "100000000000000105", lowMgr: "100000000000000106" };
// lowMgr: יש לו את רול הגישה לבוט (צפייה ביומן) אבל הוא לא מנהל קהילה
const inGuild: Record<string, string[]> = {
  [U.owner]: [], [U.cm1]: [R.cm, R.access], [U.cm2]: [R.cm], [U.high]: [R.high], [U.adv]: [R.adv], [U.lowMgr]: [R.access],
};
const discord: DiscordApi = {
  login: vi.fn(async () => ({ id: U.cm1, name: "x", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: `name${u.slice(-1)}` } : null)),
  user: vi.fn(async (u: string) => ({ id: u, name: `user${u.slice(-1)}` })),
  roles: vi.fn(async () => [
    { id: R.sa, name: "SA", position: 5, managed: false }, { id: R.adv, name: "Advisor", position: 8, managed: false },
    { id: R.access, name: "Bot access", position: 9, managed: false }, { id: R.cm, name: "מנהל קהילה", position: 12, managed: false },
    { id: R.high, name: "הנהלה בכירה", position: 15, managed: false },
  ]),
  channels: vi.fn(async () => []),
  channelsOf: vi.fn(async () => []),
  rolesOf: vi.fn(async () => []),
  membersOf: vi.fn(async () => []),
};
const app = createApp({
  config: { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [U.owner] },
  discord,
});
process.env.MANAGER_ROLE_ID = R.access;

const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
// האתר שולח את הכתובת שלו. ברירת המחדל: ההנהלה פעילה בכל האתרים
const DEV = "dev--ng-staff-manager.netlify.app";
const get = (path: string, cookie: string, site: string | null = DEV) =>
  app.request(`/api${path}`, { headers: { cookie, ...(site ? { "x-ng-site": site } : {}) } });
const post = (path: string, data: unknown, cookie: string, site: string | null = DEV) => app.request(`/api${path}`, {
  method: "POST", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie, ...(site ? { "x-ng-site": site } : {}) }, body: JSON.stringify(data),
});
const role = (id: string, name: string, position: number) => ({ id, name, position });

beforeEach(async () => {
  for (const t of ["pendingAction", "webSession", "auditLog", "mgmtMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await updateSettings({ mgmt: { adminRoleId: R.cm, ignoredRoleIds: [R.access], excludedRoleIds: [] } });
  await syncMgmtMembers([
    { discordId: U.cm1, name: "cm1", role: role(R.cm, "מנהל קהילה", 12) },
    { discordId: U.cm2, name: "cm2", role: role(R.cm, "מנהל קהילה", 12) },
    { discordId: U.high, name: "high", role: role(R.high, "הנהלה בכירה", 15) },
    { discordId: U.adv, name: "adv", role: role(R.adv, "Advisor", 8) },
  ]);
});
afterAll(async () => { await prisma.mgmtMember.deleteMany(); await prisma.$disconnect(); });

describe("management warnings API", () => {
  it("on every site by default, including the main site", async () => {
    for (const site of [null, "ng-staff-manager.netlify.app", DEV]) {
      expect((await get("/mgmt/members", await as(U.cm1), site)).status).toBe(200);
      const me = await (await get("/me", await as(U.adv), site)).json() as { role: string; mgmtMember: boolean; mgmtAdmin: boolean };
      expect(me).toMatchObject({ role: "staff", mgmtMember: true, mgmtAdmin: false });
    }
  });

  it("MGMT_SITES limits it to the listed sites: the others see nothing and cannot use it", async () => {
    process.env.MGMT_SITES = DEV;
    try {
      for (const site of [null, "ng-staff-manager.netlify.app"]) {
        expect((await get("/mgmt/members", await as(U.cm1), site)).status).toBe(403);
        expect((await post(`/mgmt/members/${U.adv}/warnings`, { reason: "x" }, await as(U.owner), site)).status).toBe(403);
        const me = await (await get("/me", await as(U.adv), site)).json() as { role: string; mgmtMember: boolean; mgmtAdmin: boolean };
        expect(me).toMatchObject({ role: "none", mgmtMember: false, mgmtAdmin: false });
        expect(await (await get("/me/mgmt", await as(U.cm1), site)).json()).toBeNull();
      }
      expect(await prisma.mgmtWarning.count()).toBe(0);
      expect((await get("/mgmt/members", await as(U.cm1), DEV)).status).toBe(200);
    } finally {
      delete process.env.MGMT_SITES;
    }
  });

  it("only community manager and above (or owner) can open the management area", async () => {
    expect((await get("/mgmt/members", await as(U.adv))).status).toBe(403);
    expect((await get("/mgmt/members", await as(U.lowMgr))).status).toBe(403);
    expect((await get("/mgmt/members", await as(U.cm1))).status).toBe(200);
    expect((await get("/mgmt/members", await as(U.owner))).status).toBe(200);
    const me = await (await get("/me", await as(U.adv))).json() as { role: string; mgmtMember: boolean; mgmtAdmin: boolean };
    expect(me).toMatchObject({ role: "staff", mgmtMember: true, mgmtAdmin: false });
  });

  it("only to someone lower: not yourself, not the same level, not higher; owner to anyone", async () => {
    const cm1 = await as(U.cm1);
    expect((await post(`/mgmt/members/${U.adv}/warnings`, { reason: "איחור" }, cm1)).status).toBe(201);
    expect((await post(`/mgmt/members/${U.cm2}/warnings`, { reason: "x" }, cm1)).status).toBe(403);
    expect((await post(`/mgmt/members/${U.high}/warnings`, { reason: "x" }, cm1)).status).toBe(403);
    expect((await post(`/mgmt/members/${U.cm1}/warnings`, { reason: "x" }, cm1)).status).toBe(403);
    expect((await post(`/mgmt/members/${U.high}/warnings`, { reason: "x" }, await as(U.owner))).status).toBe(201);
    const list = await (await get("/mgmt/members", cm1)).json() as { discordId: string; canAct: boolean }[];
    expect(Object.fromEntries(list.map((m) => [m.discordId, m.canAct]))).toEqual({ [U.high]: false, [U.cm1]: false, [U.cm2]: false, [U.adv]: true });
    // רק הודעה פרטית בתור, בלי שום התראה לערוץ
    expect(await prisma.pendingAction.count({ where: { kind: "dm" } })).toBe(2);
    expect(await prisma.pendingAction.count({ where: { kind: "alert" } })).toBe(0);
  });

  it("removing follows the same rule", async () => {
    const w = await giveMgmtWarning({ id: U.owner, source: "WEB" }, U.high, { reason: "x" });
    expect((await post(`/mgmt/warnings/${w.id}/remove`, {}, await as(U.cm1))).status).toBe(403);
    expect((await post(`/mgmt/warnings/${w.id}/remove`, { why: "טעות" }, await as(U.owner))).status).toBe(200);
  });

  it("personal area shows only my warnings; the general log never shows management actions", async () => {
    await giveMgmtWarning({ id: U.cm1, source: "WEB" }, U.adv, { reason: "שלי" });
    const mine = await (await get("/me/mgmt", await as(U.adv))).json() as { active: { reason: string }[] };
    expect(mine.active.map((w) => w.reason)).toEqual(["שלי"]);
    expect(JSON.stringify(mine)).not.toContain(U.cm1);
    await audit({ id: "system", source: "SYSTEM" }, "warn.give", U.adv, {});
    const log = await (await get("/admin/log", await as(U.owner))).json() as { rows: { title: string }[] };
    expect(log.rows).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "mgmt." } } })).toBe(1);
  });

  it("check-in history: everything he filled or attended, without hidden rows or rank changes with no reason", async () => {
    const H = "100000000000000777";
    for (const t of ["staffTalk", "training", "sitWatch"] as const) await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
    await prisma.staffTalk.create({ data: { discordId: H, subject: "שיחה", attendees: [U.cm1], notes: "x", by: U.adv } });
    await prisma.staffTalk.create({ data: { discordId: H, subject: "נכח", attendees: [U.adv], notes: "x", by: U.cm1 } });
    await prisma.staffTalk.create({ data: { discordId: H, subject: "הוסרה", attendees: [U.adv], notes: "x", by: U.adv, hiddenAt: new Date() } });
    await prisma.training.create({ data: { trainerId: U.adv, trainees: [H], subject: "הדרכה", notes: "x", by: U.adv } });
    await prisma.sitWatch.create({ data: { takerId: U.adv, takerRank: "mgmt", helperId: H, helperRank: "h", sits: 3, opinion: "x", weekStart: new Date() } });
    await audit({ id: U.adv, source: "WEB" }, "warn.give", H, { number: 5, reason: "איחור" });
    await audit({ id: U.adv, source: "WEB" }, "staff.setrank", H, { from: "a", to: "b" });
    await audit({ id: U.cm1, source: "WEB" }, "warn.give", H, { number: 6, reason: "של מישהו אחר" });

    expect((await get(`/mgmt/members/${U.adv}/checkins`, await as(U.adv))).status).toBe(403);
    const res = await get(`/mgmt/members/${U.adv}/checkins`, await as(U.cm1));
    expect(res.status).toBe(200);
    const rows = await res.json() as { kind: string; role: string; subject: string }[];
    expect(rows.map((r) => `${r.kind}:${r.role}:${r.subject}`).sort()).toEqual([
      "sits:by:3 סיטים", "talks:attended:נכח", "talks:by:שיחה", "trainings:trainer:הדרכה", "warnings:by:איחור",
    ]);
  });
});

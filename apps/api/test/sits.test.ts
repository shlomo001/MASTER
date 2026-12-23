import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addSitWatch, addStaff, createSession, seedRanks, startOfIsraelWeek, syncMgmtMembers, updateSettings, type Actor } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { manager: "900000000000000001", inspector: "900000000000000002" };
const U = {
  owner: "110000000000000001", manager: "110000000000000002", inspector: "110000000000000003",
  admin: "110000000000000004", helper: "110000000000000005", helper2: "110000000000000006",
};
const inGuild: Record<string, string[]> = {
  [U.owner]: [], [U.manager]: [R.manager], [U.inspector]: [R.manager, R.inspector], [U.admin]: [], [U.helper]: [], [U.helper2]: [],
};
const discord = {
  login: vi.fn(async () => ({ id: U.owner, name: "x", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: "name" } : null)),
  user: vi.fn(async (u: string) => ({ id: u, name: "user" })),
  roles: vi.fn(async () => [
    { id: R.inspector, name: "『🔰』מפקח", position: 12, managed: false }, { id: R.manager, name: "Manager", position: 3, managed: false },
  ]),
  channels: vi.fn(async () => []),
  channelsOf: vi.fn(async () => []),
  rolesOf: vi.fn(async () => []),
  membersOf: vi.fn(async () => []),
} as DiscordApi;
const app = createApp({
  config: { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [U.owner] },
  discord,
});
process.env.MANAGER_ROLE_ID = R.manager;

const sys: Actor = { id: "system", source: "SYSTEM" };
const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const get = (path: string, cookie: string) => app.request(`/api${path}`, { headers: { cookie } });
const post = (path: string, cookie: string) => app.request(`/api${path}`, {
  method: "POST", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: "{}",
});

interface Week {
  weeks: string[]; weekStart: string; canHide: boolean;
  helpers: { discordId: string; name: string | null; sits: number; watches: number }[];
  takers: { rankKey: string; rankName: string; rows: { discordId: string; name: string | null; sits: number; helpers: number }[] }[];
  records: { id: string; takerName: string | null; helperName: string | null; sits: number; opinion: string }[];
}

beforeEach(async () => {
  for (const t of ["sitWatch", "pendingAction", "webSession", "auditLog", "notificationLog", "mgmtMember", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await updateSettings({ mgmt: { adminRoleId: R.inspector, ignoredRoleIds: [], excludedRoleIds: [] } });
  await syncMgmtMembers([{ discordId: U.inspector, name: "inspector", role: { id: R.inspector, name: "『🔰』מפקח", position: 12 } }]);
  await addStaff(sys, { discordId: U.admin, niceName: "אדמין", rankKey: "admin" });
  await addStaff(sys, { discordId: U.helper, niceName: "הלפר", rankKey: "helper" });
  await addStaff(sys, { discordId: U.helper2, niceName: "הלפר2", rankKey: "helper" });
  await addSitWatch({ id: U.admin, source: "DISCORD" }, { helper: U.helper, sits: 7, opinion: "פנימי-חוות-דעת" });
});
afterAll(async () => { await prisma.sitWatch.deleteMany(); await prisma.$disconnect(); });

describe("the sits page", () => {
  it("shows the week to a manager: helpers, takers by rank and the records with names", async () => {
    const res = await get("/admin/sits", await as(U.manager));
    expect(res.status).toBe(200);
    const w = await res.json() as Week;
    expect(w.helpers).toEqual([
      { discordId: U.helper, name: "הלפר", sits: 7, watches: 1 },
      { discordId: U.helper2, name: "הלפר2", sits: 0, watches: 0 },
    ]);
    expect(w.takers).toEqual([{ rankKey: "admin", rankName: "אדמין", rows: [{ discordId: U.admin, name: "אדמין", sits: 7, watches: 1, helpers: 1 }] }]);
    expect(w.records).toMatchObject([{ takerName: "אדמין", helperName: "הלפר", sits: 7, opinion: "פנימי-חוות-דעת" }]);
    expect(w.weeks).toEqual([startOfIsraelWeek(new Date()).toISOString()]);
    expect(w.canHide).toBe(false);
  });

  it("an older week by its date, and a bad date is a 400", async () => {
    const c = await as(U.manager);
    const old = await (await get(`/admin/sits?week=${new Date("2026-01-04T22:00:00Z").toISOString()}`, c)).json() as Week;
    expect(old.records).toEqual([]);
    expect(old.helpers.every((h) => h.sits === 0)).toBe(true);
    expect((await get("/admin/sits?week=yesterday", c)).status).toBe(400);
  });

  it("staff members who are not managers cannot see it", async () => {
    expect((await get("/admin/sits", await as(U.helper))).status).toBe(403);
  });
});

describe("hiding a record from the site", () => {
  const firstId = async (c: string) => ((await (await get("/admin/sits", c)).json()) as Week).records[0]!.id;

  it("an inspector can; it leaves the page and the row stays", async () => {
    const c = await as(U.inspector);
    expect(((await (await get("/admin/sits", c)).json()) as Week).canHide).toBe(true);
    expect((await post(`/admin/sits/${await firstId(c)}/hide`, c)).status).toBe(200);
    expect(((await (await get("/admin/sits", c)).json()) as Week).records).toEqual([]);
    expect(await prisma.sitWatch.count()).toBe(1);
  });

  it("a manager who is not an inspector cannot", async () => {
    const c = await as(U.manager);
    expect((await post(`/admin/sits/${await firstId(c)}/hide`, c)).status).toBe(403);
    expect(await prisma.sitWatch.count({ where: { hiddenAt: null } })).toBe(1);
  });

  it("an unknown record is a 404", async () => {
    expect((await post("/admin/sits/nope/hide", await as(U.owner))).status).toBe(404);
  });
});

describe("profiles", () => {
  it("the helper's own page shows how many sits, never the opinion", async () => {
    const res = await get("/me/profile", await as(U.helper));
    const text = await res.text();
    expect(JSON.parse(text).sits.weeks).toEqual([{ weekStart: startOfIsraelWeek(new Date()).toISOString(), watched: 7, took: 0 }]);
    expect(text).not.toContain("פנימי-חוות-דעת");
  });

  it("the managers' page of the helper shows the weeks and the opinions", async () => {
    const p = await (await get(`/admin/staff/${U.helper}`, await as(U.manager))).json() as { sits: { weeks: unknown[]; opinions: { takerName: string; opinion: string }[] } };
    expect(p.sits.weeks).toHaveLength(1);
    expect(p.sits.opinions).toMatchObject([{ takerName: "אדמין", opinion: "פנימי-חוות-דעת" }]);
  });
});

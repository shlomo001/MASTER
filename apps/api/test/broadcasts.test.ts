import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, createSession, seedRanks, updateSettings } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

const ORIGIN = "https://ng-staff-manager.netlify.app";
const MGR = "999999999999999999";
const SUP = "888888888888888888";
const boss = "100000000000000001";
const sup = "100000000000000007";
const staff = { a: "100000000000000002", b: "100000000000000003" };
const mgmt = "100000000000000006";
const inGuild: Record<string, string[]> = { [boss]: [MGR], [sup]: [SUP], [staff.a]: [], [staff.b]: [] };

const discord: DiscordApi = {
  login: vi.fn(async () => ({ id: boss, name: "Boss", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: `Name${u.slice(-2)}` } : null)),
  user: vi.fn(async (u: string) => ({ id: u, name: `user${u.slice(-2)}` })),
  roles: vi.fn(async () => [{ id: MGR, name: "Manager", position: 10, managed: false }, { id: SUP, name: "Sup", position: 5, managed: false }]),
  channels: vi.fn(async () => []),
  channelsOf: vi.fn(async () => []),
  rolesOf: vi.fn(async () => []),
  membersOf: vi.fn(async () => []),
};
const app = createApp({
  config: { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [boss] },
  discord,
});
process.env.MANAGER_ROLE_ID = MGR;

const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const get = (path: string, cookie: string) => app.request(`/api${path}`, { headers: { cookie } });
const post = (path: string, data: unknown, cookie: string) => app.request(`/api${path}`, {
  method: "POST", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify(data),
});
const audience = (a: object = {}) => ({ allStaff: false, ranks: [], mgmt: false, ids: "", skipOnLeave: false, ...a });
const msg = (a: object, extra: object = {}) => ({ title: "", text: "פגישת צוות הערב", showSender: true, audience: audience(a), exclude: [], sendAt: null, ...extra });

async function reset() {
  for (const t of ["broadcast", "pendingAction", "webSession", "auditLog", "mgmtMember", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  const sys = { id: "system", source: "SYSTEM" as const };
  await addStaff(sys, { discordId: staff.a, niceName: "A", rankKey: "helper" });
  await addStaff(sys, { discordId: staff.b, niceName: "B", rankKey: "admin" });
  await prisma.mgmtMember.create({ data: { discordId: mgmt, name: "M" } });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("messages page (website)", () => {
  it("page data, preview, send to ranks + management, schedule, cancel", async () => {
    const c = await as(boss);
    const page = await (await get("/admin/broadcasts", c)).json() as { ranks: { key: string; count: number }[]; mgmtCount: number; canMgmt: boolean };
    expect(page).toMatchObject({ mgmtCount: 1, canMgmt: true });
    expect(page.ranks.find((r) => r.key === "helper")?.count).toBe(1);

    const pre = await (await post("/admin/broadcasts/preview", { audience: audience({ allStaff: true, mgmt: true }) }, c)).json() as { people: { discordId: string }[] };
    expect(pre.people.map((p) => p.discordId)).toEqual([mgmt, staff.b, staff.a]);

    const res = await post("/admin/broadcasts", msg({ ranks: ["helper"], mgmt: true }), c);
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ queued: 2, status: "SENT" });
    expect(await prisma.pendingAction.count({ where: { kind: "broadcast_dm" } })).toBe(2);

    const at = new Date(Date.now() + 3_600_000).toISOString();
    const s = await (await post("/admin/broadcasts", msg({ allStaff: true }, { sendAt: at }), c)).json() as { id: string; status: string };
    expect(s.status).toBe("SCHEDULED");
    expect(await prisma.pendingAction.count({ where: { kind: "broadcast_dm" } })).toBe(2);
    const list = await (await get("/admin/broadcasts", c)).json() as { list: { id: string; status: string }[] };
    expect(list.list[0]).toMatchObject({ id: s.id, status: "SCHEDULED" });
    expect((await get(`/admin/broadcasts/${s.id}`, c)).status).toBe(200);
    expect((await post(`/admin/broadcasts/${s.id}/cancel`, {}, c)).status).toBe(200);
    expect((await post(`/admin/broadcasts/${s.id}/send-now`, {}, c)).status).toBe(404);

    expect((await post("/admin/broadcasts", msg({ allStaff: true }, { sendAt: "מחר" }), c)).status).toBe(400);
    expect((await post("/admin/broadcasts", msg({ allStaff: true }, { text: "" }), c)).status).toBe(400);
  });

  it("needs the message permission; management needs its own permission", async () => {
    await updateSettings({ permissions: { view: [MGR, SUP], message: [MGR, SUP], "message.mgmt": [MGR] } });
    const c = await as(sup);
    const page = await (await get("/admin/broadcasts", c)).json() as { canMgmt: boolean };
    expect(page.canMgmt).toBe(false);
    const pre = await (await post("/admin/broadcasts/preview", { audience: audience({ mgmt: true, ranks: ["helper"] }) }, c)).json() as { people: { discordId: string; skip: string | null }[] };
    expect(pre.people.find((p) => p.discordId === mgmt)?.skip).toBe("אין לך הרשאה לשלוח להנהלה");
    expect(await (await post("/admin/broadcasts", msg({ mgmt: true, ranks: ["helper"] }), c)).json()).toMatchObject({ queued: 1 });
    expect((await post("/admin/broadcasts", msg({ mgmt: true }), c)).status).toBe(400);

    await updateSettings({ permissions: { view: [MGR, SUP], message: [MGR] } });
    const c2 = await as(sup);
    await get("/me", c2); // טעינת דף: ההרשאות נבדקות מחדש
    expect((await get("/admin/broadcasts", c2)).status).toBe(403);
    expect((await post("/admin/broadcasts", msg({ allStaff: true }), c2)).status).toBe(403);
  });
});

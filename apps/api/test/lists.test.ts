import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, createSession, seedRanks, type Actor } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { manager: "900000000000000001" };
const U = { manager: "120000000000000001", helper: "120000000000000002", admin: "120000000000000003" };
const inGuild: Record<string, string[]> = { [U.manager]: [R.manager], [U.helper]: [], [U.admin]: [] };
const discord = {
  login: vi.fn(async () => ({ id: U.manager, name: "x", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: "name" } : null)),
  user: vi.fn(async (u: string) => ({ id: u, name: "user" })),
  roles: vi.fn(async () => [{ id: R.manager, name: "Manager", position: 3, managed: false }]),
  channels: vi.fn(async () => []),
  channelsOf: vi.fn(async () => []),
  rolesOf: vi.fn(async () => []),
  membersOf: vi.fn(async () => []),
} as DiscordApi;
const app = createApp({
  config: { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [] },
  discord,
});
process.env.MANAGER_ROLE_ID = R.manager;

const sys: Actor = { id: "system", source: "SYSTEM" };
const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const get = (path: string, cookie: string) => app.request(`/api${path}`, { headers: { cookie } });

beforeEach(async () => {
  for (const t of ["sitWatch", "pendingAction", "webSession", "auditLog", "notificationLog", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await addStaff(sys, { discordId: U.helper, niceName: "הלפר", rankKey: "helper" });
  await addStaff(sys, { discordId: U.admin, niceName: "אדמין", rankKey: "admin" });
});
afterAll(async () => { await prisma.$disconnect(); });

describe("the list builder data", () => {
  it("a manager gets one row per staff member, for the chosen period", async () => {
    const res = await get("/admin/lists?period=last", await as(U.manager));
    expect(res.status).toBe(200);
    const d = await res.json() as { period: string; weekStart: string | null; ranks: { key: string }[]; members: { discordId: string; niceName: string }[] };
    expect(d.period).toBe("last");
    expect(d.weekStart).toMatch(/^\d{4}-/);
    expect(d.members.map((m) => m.niceName).sort()).toEqual(["אדמין", "הלפר"]);
    expect(d.ranks[0]!.key).toBe("senior_admin");
  });

  it("all the time in the rank has no single week", async () => {
    const d = await (await get("/admin/lists?period=rank", await as(U.manager))).json() as { weekStart: string | null };
    expect(d.weekStart).toBeNull();
  });

  it("this week by default, and an unknown period is refused", async () => {
    const d = await (await get("/admin/lists", await as(U.manager))).json() as { period: string };
    expect(d.period).toBe("current");
    expect((await get("/admin/lists?period=year", await as(U.manager))).status).toBe(400);
  });

  it("without signing in there is nothing", async () => {
    expect((await app.request("/api/admin/lists")).status).toBe(401);
    expect((await get("/admin/lists", "ng_session=not-a-real-session")).status).toBe(401);
  });

  it("staff without the view permission get nothing", async () => {
    expect((await get("/admin/lists", await as(U.helper))).status).toBe(403);
    expect((await get("/admin/lists", await as(U.admin))).status).toBe(403);
  });
});

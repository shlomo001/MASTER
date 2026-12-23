import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { createSession, syncMgmtMembers, updateSettings } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { admin: "900000000000000002", mod: "900000000000000003" };
const U = { owner: "100000000000000201", a: "100000000000000202", b: "100000000000000203", c: "100000000000000204", outsider: "100000000000000205" };
const inGuild: Record<string, string[]> = { [U.owner]: [], [U.a]: [R.admin], [U.b]: [R.mod], [U.c]: [R.mod], [U.outsider]: [] };
const discord = {
  login: vi.fn(async () => ({ id: U.owner, name: "x", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: "name" } : null)),
  user: vi.fn(async (u: string) => ({ id: u, name: "user" })),
  roles: vi.fn(async () => []),
  channels: vi.fn(async () => []),
  channelsOf: vi.fn(async () => []),
  rolesOf: vi.fn(async () => []),
  membersOf: vi.fn(async () => []),
} as DiscordApi;
const app = createApp({
  config: { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [U.owner] },
  discord,
});

const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const get = (path: string, cookie: string) => app.request(`/api${path}`, { headers: { cookie } });
const post = (path: string, data: unknown, cookie: string) => app.request(`/api${path}`, {
  method: "POST", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify(data),
});

interface Board { current: { id: string; weeks: { id: string; slots: { id: string; name: string }[] }[] } | null; canEdit: boolean }

beforeEach(async () => {
  for (const t of ["dutyCycle", "dutyConfig", "pendingAction", "webSession", "auditLog", "mgmtMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await updateSettings({ mgmt: { adminRoleId: R.admin, ignoredRoleIds: [], excludedRoleIds: [] } });
  await syncMgmtMembers([
    { discordId: U.a, name: "רביד", role: { id: R.admin, name: "מנהל קהילה", position: 12 } },
    { discordId: U.b, name: "אריאל", role: { id: R.mod, name: "מודרטור", position: 8 } },
    { discordId: U.c, name: "נועה", role: { id: R.mod, name: "מודרטור", position: 8 } },
  ]);
});
afterAll(async () => { await prisma.$disconnect(); });

describe("duty API", () => {
  it("every management member sees the table, which is created on first look", async () => {
    const res = await get("/duty", await as(U.b));
    expect(res.status).toBe(200);
    const board = (await res.json()) as Board;
    expect(board.canEdit).toBe(false);
    expect(board.current!.weeks).toHaveLength(4);
    expect(board.current!.weeks.flatMap((w) => w.slots.map((s) => s.name)).sort()).toEqual(["אריאל", "נועה", "רביד"].sort());
    expect((await get("/duty", await as(U.outsider))).status).toBe(403);
  });

  it("only the owner edits", async () => {
    const board = (await (await get("/duty", await as(U.owner))).json()) as Board;
    expect(board.canEdit).toBe(true);
    const week = board.current!.weeks[0]!;
    expect((await post(`/duty/weeks/${week.id}/slots`, { name: "אורח" }, await as(U.a))).status).toBe(403);
    expect((await get("/duty/config", await as(U.a))).status).toBe(403);
    expect((await post(`/duty/cycles/${board.current!.id}/reshuffle`, {}, await as(U.a))).status).toBe(403);
    expect((await post(`/duty/weeks/${week.id}/slots`, { name: "אורח" }, await as(U.owner))).status).toBe(201);
    expect((await get("/duty/config", await as(U.owner))).status).toBe(200);
  });

  it("holders of a role that removes from management (owner role) show under that role, unchecked by default", async () => {
    const OWNER_ROLE = "900000000000000001";
    const BOSS = "100000000000000206";
    await updateSettings({ mgmt: { adminRoleId: R.admin, ignoredRoleIds: [], excludedRoleIds: [OWNER_ROLE] } });
    vi.mocked(discord.rolesOf).mockResolvedValueOnce([
      { id: OWNER_ROLE, name: "בעלים", position: 20, managed: false },
      { id: R.admin, name: "מנהל קהילה", position: 12, managed: false },
    ]);
    vi.mocked(discord.membersOf).mockResolvedValueOnce([
      { id: BOSS, name: "הבוס", roleIds: [OWNER_ROLE], bot: false },
      { id: U.b, name: "אריאל", roleIds: [R.mod], bot: false },
      { id: "100000000000000299", name: "bot", roleIds: [OWNER_ROLE], bot: true },
    ]);
    const cookie = await as(U.owner);
    type Cfg = { roles: { id: string; name: string; on: boolean; count: number }[]; people: { discordId: string; name: string; roleId: string; inPool: boolean; why: string | null }[] };
    const cfg = (await (await get("/duty/config", cookie)).json()) as Cfg;
    expect(cfg.roles[0]).toMatchObject({ id: OWNER_ROLE, name: "בעלים", on: false, count: 1 });
    expect(cfg.people.find((p) => p.discordId === BOSS)).toMatchObject({ name: "הבוס", roleId: OWNER_ROLE, inPool: false, why: "מעל התקרה" });
    expect(cfg.people.some((p) => p.discordId === U.owner)).toBe(false);

    // אפשר להוסיף אותו ידנית לשבוע, ואת מי שלא ברשימה לא
    const board = (await (await get("/duty", cookie)).json()) as Board;
    const week = board.current!.weeks[0]!;
    expect((await post(`/duty/weeks/${week.id}/slots`, { discordId: BOSS }, cookie)).status).toBe(201);
    expect((await post(`/duty/weeks/${week.id}/slots`, { discordId: U.outsider }, cookie)).status).toBe(400);

    // סימון הרול מכניס לערבוב. תקלה בדיסקורד משאירה את הרשימה הקודמת
    vi.mocked(discord.rolesOf).mockRejectedValueOnce(new Error("down"));
    expect((await post("/duty/config", { roleIds: [OWNER_ROLE, R.admin, R.mod], includeIds: [], excludeIds: [], reminderText: "" }, cookie)).status).toBe(200);
    const cfg2 = (await (await get("/duty/config", cookie)).json()) as Cfg;
    expect(cfg2.roles.find((r) => r.id === OWNER_ROLE)!.on).toBe(true);
    expect(cfg2.people.find((p) => p.discordId === BOSS)!.inPool).toBe(true);
  });
});

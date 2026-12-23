import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, createSession, seedContent, seedRanks, syncMgmtMembers, updateSettings, type Actor } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { manager: "900000000000000001", inspector: "900000000000000002" };
const U = {
  manager: "130000000000000001", helper: "130000000000000002", mod: "130000000000000003",
  mgmt: "130000000000000004", stranger: "130000000000000005",
};
const inGuild: Record<string, string[]> = { [U.manager]: [R.manager], [U.helper]: [], [U.mod]: [], [U.mgmt]: [R.inspector] };
const discord = {
  login: vi.fn(async () => ({ id: U.manager, name: "x", avatar: null })),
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
  config: { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [] },
  discord,
});
process.env.MANAGER_ROLE_ID = R.manager;

const sys: Actor = { id: "system", source: "SYSTEM" };
const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const get = (path: string, cookie: string) => app.request(`/api${path}`, { headers: { cookie } });
const post = (path: string, cookie: string, b: unknown = {}) => app.request(`/api${path}`, {
  method: "POST", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify(b),
});

interface Commands { commands: { id: string; cmd: string; rankKey: string | null }[]; params: { name: string }[]; canEdit: boolean }
const newCmd = { section: "game", rankKey: "helper", group: "כללי", cmd: "/new {id}", alt: null, description: "חדשה", note: null, limits: { id: { max: 4 } }, options: null };

beforeEach(async () => {
  for (const t of ["gameCommand", "commandParam", "trainingChapter", "trainingGuide", "pendingAction", "webSession", "auditLog", "notificationLog", "mgmtMember", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await seedContent();
  await updateSettings({ mgmt: { adminRoleId: R.inspector, ignoredRoleIds: [], excludedRoleIds: [] } });
  await syncMgmtMembers([{ discordId: U.mgmt, name: "mgmt", role: { id: R.inspector, name: "『🔰』מפקח", position: 12 } }]);
  await addStaff(sys, { discordId: U.helper, niceName: "הלפר", rankKey: "helper" });
  await addStaff(sys, { discordId: U.mod, niceName: "מוד", rankKey: "moderator" });
});
afterAll(async () => { await prisma.$disconnect(); });

describe("the commands page", () => {
  it("a helper gets only helper and ticket commands, and can't edit", async () => {
    const d = await (await get("/me/commands", await as(U.helper))).json() as Commands;
    expect(new Set(d.commands.map((c) => c.rankKey))).toEqual(new Set(["helper", null]));
    expect(d.commands).toHaveLength(14);
    expect(d.params.length).toBe(33);
    expect(d.canEdit).toBe(false);
  });

  it("a moderator also gets the helper commands", async () => {
    const d = await (await get("/me/commands", await as(U.mod))).json() as Commands;
    expect(d.commands).toHaveLength(35);
  });

  it("management and managers get everything, and a manager can edit", async () => {
    const m = await (await get("/me/commands", await as(U.manager))).json() as Commands;
    expect(m.commands).toHaveLength(64);
    expect(m.canEdit).toBe(true);
    const g = await (await get("/me/commands", await as(U.mgmt))).json() as Commands;
    expect(g.commands).toHaveLength(64);
  });

  it("not signed in, or not on the staff: nothing", async () => {
    expect((await app.request("/api/me/commands")).status).toBe(401);
    expect((await get("/me/commands", await as(U.stranger))).status).toBe(403);
  });
});

describe("the trainings page", () => {
  it("managers and management see the four guides", async () => {
    for (const who of [U.manager, U.mgmt]) {
      const res = await get("/me/trainings", await as(who));
      expect(res.status).toBe(200);
      const d = await res.json() as { guides: { rankKey: string; chapters: unknown[] }[] };
      expect(d.guides.map((g) => g.rankKey)).toEqual(["helper", "moderator", "admin", "senior_admin"]);
    }
  });

  it("a regular staff member doesn't", async () => {
    expect((await get("/me/trainings", await as(U.helper))).status).toBe(403);
    expect((await get("/me/trainings", await as(U.mod))).status).toBe(403);
  });
});

describe("editing", () => {
  it("a manager adds, edits, hides, brings back and moves a command", async () => {
    const cookie = await as(U.manager);
    const res = await post("/admin/content/commands", cookie, newCmd);
    expect(res.status).toBe(201);
    const { id } = await res.json() as { id: string };
    expect((await post(`/admin/content/commands/${id}`, cookie, { ...newCmd, description: "עודכנה" })).status).toBe(200);
    expect((await post(`/admin/content/commands/${id}/move`, cookie, { dir: -1 })).status).toBe(200);
    expect((await post(`/admin/content/commands/${id}/hide`, cookie)).status).toBe(200);
    const hidden = await (await get("/admin/content/hidden", cookie)).json() as { commands: { id: string }[] };
    expect(hidden.commands.map((c) => c.id)).toEqual([id]);
    expect((await post(`/admin/content/commands/${id}/restore`, cookie)).status).toBe(200);
    expect(await prisma.gameCommand.findUnique({ where: { id } })).toMatchObject({ description: "עודכנה", hiddenAt: null });
  });

  it("a manager edits a field, a guide and a chapter", async () => {
    const cookie = await as(U.manager);
    expect((await post("/admin/content/params/id", cookie, { label: "ID", short: null, placeholder: "5", ltr: true, num: true, options: [] })).status).toBe(200);
    expect((await post("/admin/content/guides/helper", cookie, { title: "הדרכה", about: "" })).status).toBe(200);
    const added = await post("/admin/content/chapters", cookie, { rankKey: "helper", number: 20, title: "פרק", body: "תוכן" });
    expect(added.status).toBe(201);
    const { id } = await added.json() as { id: string };
    expect((await post(`/admin/content/chapters/${id}`, cookie, { rankKey: "helper", number: 20, title: "פרק 2", body: "x" })).status).toBe(200);
    expect((await post(`/admin/content/chapters/${id}/hide`, cookie)).status).toBe(200);
  });

  it("bad input is refused", async () => {
    const cookie = await as(U.manager);
    expect((await post("/admin/content/commands", cookie, { ...newCmd, cmd: "x".repeat(500) })).status).toBe(400);
    expect((await post("/admin/content/commands", cookie, { ...newCmd, section: "x" })).status).toBe(400);
    expect((await post("/admin/content/commands/nope/hide", cookie)).status).toBe(404);
    expect((await post("/admin/content/params/bad%20name", cookie, { label: "x", short: null, placeholder: null, ltr: false, num: false, options: [] })).status).toBe(400);
  });

  it("staff, management without the permission, and a manager whose permission was removed can't edit", async () => {
    expect((await post("/admin/content/commands", await as(U.helper), newCmd)).status).toBe(403);
    expect((await post("/admin/content/commands", await as(U.mgmt), newCmd)).status).toBe(403);
    await updateSettings({ permissions: { view: [R.manager], content: [] } });
    const cookie = await as(U.manager);
    expect((await post("/admin/content/commands", cookie, newCmd)).status).toBe(403);
    expect(((await (await get("/me/commands", cookie)).json()) as Commands).canEdit).toBe(false);
  });

  it("a change without the site's header is refused (CSRF)", async () => {
    const res = await app.request("/api/admin/content/commands", {
      method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, cookie: await as(U.manager) }, body: JSON.stringify(newCmd),
    });
    expect(res.status).toBe(403);
  });
});

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, createSession, getSettings, seedRanks, syncMgmtMembers, updateSettings, type Actor } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { manager: "900000000000000001", admin: "900000000000000002", sa: "900000000000000005" };
const U = {
  owner: "100000000000000101", mgmt: "100000000000000102", manager: "100000000000000103",
  staff: "100000000000000104", other: "100000000000000105",
};
const SECOND = "500000000000000000";
const inGuild: Record<string, string[]> = { [U.owner]: [], [U.mgmt]: [R.admin], [U.manager]: [R.manager], [U.staff]: [], [U.other]: [] };
// השרת השני: רול "מנהל" נבחר כהנהלה, רול "בעלים" מוציא
const S = { player: "600000000000000001", cm: "600000000000000002", owner: "600000000000000003" };
const SECOND_ROLES = [
  { id: S.player, name: "שחקן", position: 1, managed: false }, { id: S.cm, name: "מנהל", position: 6, managed: false },
  { id: S.owner, name: "בעלים", position: 9, managed: false },
];
const secondMembers = [
  { id: U.other, name: "Other", roleIds: [S.cm], bot: false },
  { id: U.staff, name: "Staff", roleIds: [S.player], bot: false },
  { id: U.owner, name: "Owner", roleIds: [S.cm, S.owner], bot: false },
];
const secondChannels = vi.fn(async () => [{ id: "800000000000000001", name: "אזהרות", type: 0, parentId: null }]);
const discord = {
  login: vi.fn(async () => ({ id: U.owner, name: "x", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: "name" } : null)),
  user: vi.fn(async (u: string) => (u === "100000000000000999" ? null : { id: u, name: "user" })),
  roles: vi.fn(async () => [
    { id: R.sa, name: "SA", position: 5, managed: false }, { id: R.manager, name: "Manager", position: 3, managed: false },
    { id: R.admin, name: "מנהל קהילה", position: 12, managed: false },
  ]),
  channels: vi.fn(async () => []),
  channelsOf: secondChannels,
  rolesOf: vi.fn(async (g: string) => (g === SECOND ? SECOND_ROLES : [])),
  membersOf: vi.fn(async (g: string) => (g === SECOND ? secondMembers : [])),
} as DiscordApi;
const app = createApp({
  config: { appId: "APP", clientSecret: "s", botToken: "t", guildId: "g", webOrigins: [ORIGIN], cookieSecure: true, ownerIds: [U.owner] },
  discord,
});
process.env.MANAGER_ROLE_ID = R.manager;

const sys: Actor = { id: "system", source: "SYSTEM" };
const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const get = (path: string, cookie: string) => app.request(`/api${path}`, { headers: { cookie } });
const send = (method: string, path: string, data: unknown, cookie: string) => app.request(`/api${path}`, {
  method, headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify(data),
});
const post = (path: string, data: unknown, cookie: string) => send("POST", path, data, cookie);
const payload = async (action: string) => (await prisma.auditLog.findFirst({ where: { action }, orderBy: { createdAt: "desc" } }))?.payload as Record<string, unknown>;

beforeEach(async () => {
  for (const t of ["pendingAction", "webSession", "auditLog", "notificationLog", "staffTalk", "training", "blacklist", "mgmtMember", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await updateSettings({ mgmt: { adminRoleId: R.admin, ignoredRoleIds: [], excludedRoleIds: [] } });
  await syncMgmtMembers([{ discordId: U.mgmt, name: "mgmt", role: { id: R.admin, name: "מנהל קהילה", position: 12 } }]);
  await addStaff(sys, { discordId: U.staff, niceName: "S", rankKey: "admin" });
});
afterAll(async () => { await prisma.$disconnect(); });

describe("required form fields", () => {
  it("a warning needs the detail and notes", async () => {
    const c = await as(U.owner);
    expect((await post(`/admin/staff/${U.staff}/warnings`, { reason: "x" }, c)).status).toBe(400);
    expect((await post(`/admin/staff/${U.staff}/warnings`, { reason: "x", detail: "y", notes: "  " }, c)).status).toBe(400);
    expect((await post(`/admin/staff/${U.staff}/warnings`, { reason: "x", detail: "y", notes: "xxx" }, c)).status).toBe(201);
    expect(await payload("warn.give")).toMatchObject({ detail: "y", notes: "xxx" });
  });

  it("a rank change needs a reason and notes", async () => {
    const c = await as(U.owner);
    expect((await post(`/admin/staff/${U.staff}/rank`, { rankKey: "helper" }, c)).status).toBe(400);
    expect((await post(`/admin/staff/${U.staff}/rank`, { rankKey: "helper", reason: "טעויות", notes: "xxx" }, c)).status).toBe(200);
    expect(await payload("staff.setrank")).toMatchObject({ reason: "טעויות", notes: "xxx" });
  });

  it("a promotion from the site records a training, and a demotion does not", async () => {
    const c = await as(U.owner);
    await post(`/admin/staff/${U.staff}/rank`, { rankKey: "helper", reason: "x", notes: "y" }, c);
    expect(await prisma.training.count()).toBe(0);
    expect((await post(`/admin/staff/${U.staff}/rank`, { rankKey: "moderator", reason: "x", notes: "y", confirmInactive: true }, c)).status).toBe(200);
    expect(await prisma.training.findFirst()).toMatchObject({ trainerId: U.owner, trainees: [U.staff], notes: "xxx" });
  });

  it("a removal needs the new role, reason and notes", async () => {
    const c = await as(U.owner);
    expect((await post(`/admin/staff/${U.staff}/remove`, {}, c)).status).toBe(400);
    expect((await post(`/admin/staff/${U.staff}/remove`, { newRole: "מנכל", reason: "x", notes: "y" }, c)).status).toBe(400);
    expect((await post(`/admin/staff/${U.staff}/remove`, { newRole: "שחקן", reason: "עפה", notes: "xxx" }, c)).status).toBe(200);
    expect(await payload("staff.remove")).toMatchObject({ newRole: "שחקן", reason: "עפה", notes: "xxx" });
  });

  it("a blacklist entry needs notes and a real approver", async () => {
    const c = await as(U.owner);
    const base = { discordId: U.other, duration: "forever", reason: "ציטר" };
    expect((await post("/admin/blacklist", base, c)).status).toBe(400);
    expect((await post("/admin/blacklist", { ...base, notes: "x", approvedBy: "abc" }, c)).status).toBe(400);
    const bad = await post("/admin/blacklist", { ...base, notes: "x", approvedBy: "100000000000000999" }, c);
    expect(bad.status).toBe(400);
    expect(await prisma.blacklist.count()).toBe(0);
    expect((await post("/admin/blacklist", { ...base, notes: "x", approvedBy: U.mgmt }, c)).status).toBe(201);
    expect(await payload("blacklist.add")).toMatchObject({ notes: "x", approvedBy: U.mgmt });
  });

  it("blacklisting a staff member sends the removal as a demotion too", async () => {
    await post("/admin/blacklist", { discordId: U.staff, duration: "forever", reason: "ציטר", notes: "x", approvedBy: U.mgmt }, await as(U.owner));
    expect(await payload("staff.remove")).toMatchObject({ newRole: "אזרח", reason: "ציטר", notes: "x" });
  });

  it("a management warning can end with free text, and then has no date", async () => {
    await syncMgmtMembers([
      { discordId: U.mgmt, name: "mgmt", role: { id: R.admin, name: "מנהל קהילה", position: 12 } },
      { discordId: U.other, name: "other", role: { id: R.sa, name: "SA", position: 5 } },
    ]);
    const res = await post(`/mgmt/members/${U.other}/warnings`, { reason: "x", expiryText: "החלטה של ההנהלה", days: 5 }, await as(U.owner));
    expect(res.status).toBe(201);
    const w = await prisma.mgmtWarning.findFirst();
    expect(w).toMatchObject({ expiryText: "החלטה של ההנהלה", expiresAt: null });
  });
});

describe("internal notes", () => {
  it("the member's own page does not show the detail or notes, the managers' page does", async () => {
    await post(`/admin/staff/${U.staff}/warnings`, { reason: "גלוי", detail: "פנימי-הסבר", notes: "פנימי-הערה" }, await as(U.owner));
    const mine = await (await get("/me/profile", await as(U.staff))).text();
    expect(mine).toContain("גלוי");
    expect(mine).not.toContain("פנימי");
    expect(await (await get(`/admin/staff/${U.staff}`, await as(U.owner))).text()).toContain("פנימי-הערה");
  });
});

describe("talks and trainings", () => {
  const talk = { discordId: U.staff, subject: "חוסר פעילות", attendees: `<@${U.mgmt}>`, notes: "רגיש" };
  const training = { trainees: `<@${U.staff}> ${U.other}`, subject: "הדרכה לצוות", notes: "xxx" };

  it("every management member can record and read", async () => {
    const c = await as(U.mgmt);
    expect((await post("/mgmt-log/talks", talk, c)).status).toBe(201);
    expect((await post("/mgmt-log/trainings", training, c)).status).toBe(201);
    const talks = await (await get("/mgmt-log/talks", c)).json() as { subject: string; notes: string }[];
    expect(talks[0]).toMatchObject({ subject: "חוסר פעילות", notes: "רגיש" });
    expect(await prisma.training.findFirst()).toMatchObject({ trainerId: U.mgmt, trainees: [U.staff, U.other] });
  });

  it("nobody outside management, even a manager or staff member", async () => {
    for (const who of [U.manager, U.staff]) {
      const c = await as(who);
      expect((await get("/mgmt-log/talks", c)).status).toBe(403);
      expect((await post("/mgmt-log/talks", talk, c)).status).toBe(403);
      expect((await post("/mgmt-log/trainings", training, c)).status).toBe(403);
    }
    expect(await prisma.staffTalk.count()).toBe(0);
  });

  it("the owner can too", async () => {
    expect((await post("/mgmt-log/talks", talk, await as(U.owner))).status).toBe(201);
  });

  it("needs real people and required fields", async () => {
    const c = await as(U.mgmt);
    expect((await post("/mgmt-log/talks", { ...talk, attendees: "מאור" }, c)).status).toBe(400);
    expect((await post("/mgmt-log/talks", { ...talk, attendees: "100000000000000999" }, c)).status).toBe(400);
    expect((await post("/mgmt-log/talks", { ...talk, notes: "" }, c)).status).toBe(400);
    expect((await post("/mgmt-log/trainings", { ...training, trainees: "" }, c)).status).toBe(400);
  });

  it("teleport: management only, nothing required but not empty, logged for the second server", async () => {
    const c = await as(U.mgmt);
    expect((await post("/mgmt-log/teleports", { items: "radio x2", to: `<@${U.staff}>` }, c)).status).toBe(201);
    const row = await prisma.auditLog.findFirst({ where: { action: "teleport.add" } });
    expect(row).toMatchObject({ actor: U.mgmt, target: U.staff });
    expect(row!.payload).toMatchObject({ by: U.mgmt, items: "radio x2", reason: "" });
    expect((await post("/mgmt-log/teleports", {}, c)).status).toBe(400);
    expect((await post("/mgmt-log/teleports", { items: "x", extra: 1 }, c)).status).toBe(400);
    expect((await post("/mgmt-log/teleports", { items: "x" }, await as(U.manager))).status).toBe(403);
    expect(await prisma.auditLog.count({ where: { action: "teleport.add" } })).toBe(1);
  });

  it("event record: management only, attendees parsed, not empty", async () => {
    const c = await as(U.mgmt);
    expect((await post("/mgmt-log/events", { attendees: `<@${U.mgmt}> ${U.other}`, staff: `<@${U.staff}>`, name: "סומו", prize: "150 אלף" }, c)).status).toBe(201);
    const row = await prisma.auditLog.findFirst({ where: { action: "event.add" } });
    expect(row).toMatchObject({ actor: U.mgmt, target: null });
    expect(row!.payload).toMatchObject({ attendees: [U.mgmt, U.other], staff: [U.staff], name: "סומו", prize: "150 אלף", summary: "" });
    expect((await post("/mgmt-log/events", {}, c)).status).toBe(400);
    expect((await post("/mgmt-log/events", { name: "x" }, await as(U.staff))).status).toBe(403);
  });

  describe("hiding from the site", () => {
    const seniorMgmt = "100000000000000106";
    const juniorMgmt = "100000000000000107";
    beforeEach(async () => {
      inGuild[seniorMgmt] = [R.admin];
      inGuild[juniorMgmt] = [R.sa];
      await syncMgmtMembers([
        { discordId: U.mgmt, name: "mgmt", role: { id: R.admin, name: "מנהל קהילה", position: 12 } },
        { discordId: seniorMgmt, name: "senior", role: { id: R.admin, name: "מנהל קהילה", position: 12 } },
        { discordId: juniorMgmt, name: "junior", role: { id: R.sa, name: "SA", position: 5 } },
      ]);
    });
    afterAll(() => { delete inGuild[seniorMgmt]; delete inGuild[juniorMgmt]; });

    const record = async (path: string, data: unknown) => {
      expect((await post(path, data, await as(U.owner))).status).toBe(201);
      const list = await (await get(path, await as(U.owner))).json() as { id: string }[];
      return list[0]!.id;
    };

    it("a community manager and up hides a talk, and it leaves the page", async () => {
      const id = await record("/mgmt-log/talks", talk);
      const c = await as(seniorMgmt);
      expect((await post(`/mgmt-log/talks/${id}/hide`, {}, c)).status).toBe(200);
      expect(await (await get("/mgmt-log/talks", c)).json()).toEqual([]);
      expect(await prisma.staffTalk.count()).toBe(1);
    });

    it("the owner hides a training", async () => {
      const id = await record("/mgmt-log/trainings", training);
      expect((await post(`/mgmt-log/trainings/${id}/hide`, {}, await as(U.owner))).status).toBe(200);
      expect(await (await get("/mgmt-log/trainings", await as(U.owner))).json()).toEqual([]);
    });

    it("a lower management member can read but not hide", async () => {
      const id = await record("/mgmt-log/talks", talk);
      const c = await as(juniorMgmt);
      expect((await get("/mgmt-log/talks", c)).status).toBe(200);
      expect((await post(`/mgmt-log/talks/${id}/hide`, {}, c)).status).toBe(403);
      expect(((await (await get("/mgmt-log/talks", c)).json()) as unknown[]).length).toBe(1);
    });

    it("hiding an unknown record is a 404", async () => {
      expect((await post("/mgmt-log/talks/nope/hide", {}, await as(U.owner))).status).toBe(404);
    });

    it("hiding creates no work for the bot, so Discord is untouched", async () => {
      const id = await record("/mgmt-log/talks", talk);
      const before = await prisma.pendingAction.count();
      await post(`/mgmt-log/talks/${id}/hide`, {}, await as(U.owner));
      expect(await prisma.pendingAction.count()).toBe(before);
    });
  });

  it("the notes stay out of the general log and its export", async () => {
    const c = await as(U.owner);
    await post("/mgmt-log/talks", talk, c);
    const log = await (await get("/admin/log", c)).text();
    expect(log).not.toContain("רגיש");
    expect(log).not.toContain("חוסר פעילות");
    expect(await (await get("/admin/export/log", c)).text()).not.toContain("רגיש");
  });
});

describe("second server settings", () => {
  const settings = (data: unknown, c: string) => send("PATCH", "/admin/config/settings", data, c);

  it("everything is off by default", async () => {
    const s = await getSettings();
    expect(s.mirror.enabled).toBe(false);
    expect(s.activitySource.enabled).toBe(false);
    expect(s.activitySource.dryRun).toBe(true);
    expect(s.secondGuild.guildId).toBeNull();
  });

  it("not open to managers by default", async () => {
    expect((await settings({ secondGuild: { guildId: SECOND } }, await as(U.manager))).status).toBe(403);
    expect((await settings({ secondGuild: { guildId: SECOND } }, await as(U.owner))).status).toBe(200);
  });

  it("saving a server re-registers the commands", async () => {
    await settings({ secondGuild: { guildId: SECOND } }, await as(U.owner));
    expect(await prisma.pendingAction.count({ where: { kind: "register_commands" } })).toBe(1);
  });

  it("turning the messages on starts from now, and only once", async () => {
    const c = await as(U.owner);
    const before = Date.now();
    await settings({ mirror: { enabled: true } }, c);
    const since = (await getSettings()).mirror.since!;
    expect(+new Date(since)).toBeGreaterThanOrEqual(before - 1000);
    await settings({ mirror: { enabled: true, blacklistRoleId: "800000000000000009" } }, c);
    expect((await getSettings()).mirror.since).toBe(since);
  });

  it("since cannot be set by hand, so old rows cannot be flooded out", async () => {
    expect((await settings({ mirror: { since: "2020-01-01T00:00:00Z" } }, await as(U.owner))).status).toBe(400);
  });

  it("lists the second server's channels", async () => {
    const c = await as(U.owner);
    await settings({ secondGuild: { guildId: SECOND } }, c);
    const res = await (await get("/admin/discord/second-guild/channels", c)).json() as { joined: boolean; channels: { name: string }[] };
    expect(res.joined).toBe(true);
    expect(res.channels[0]!.name).toBe("אזהרות");
    expect(secondChannels).toHaveBeenCalledWith(SECOND);
  });

  it("before the bot joins, the page gets a clear answer and not an error", async () => {
    const c = await as(U.owner);
    expect(await (await get("/admin/discord/second-guild/channels", c)).json()).toEqual({ joined: false, channels: [] });
    await settings({ secondGuild: { guildId: SECOND } }, c);
    secondChannels.mockRejectedValueOnce(new Error("Discord 403"));
    expect(await (await get("/admin/discord/second-guild/channels", c)).json()).toEqual({ joined: false, channels: [] });
  });

  it("a manager with the settings permission still cannot change the server", async () => {
    await updateSettings({ permissions: { settings: [R.manager] } });
    expect((await settings({ secondGuild: { guildId: SECOND } }, await as(U.manager))).status).toBe(403);
    expect((await getSettings()).secondGuild.guildId).toBeNull();
  });
});

describe("management from the second server", () => {
  const settings = (data: unknown, c: string) => send("PATCH", "/admin/config/settings", data, c);
  const toSecond = { source: "second", secondRoleIds: [S.cm], secondExcludedRoleIds: [S.owner] };

  it("cannot pick the second server before it is set, or without any role", async () => {
    const c = await as(U.owner);
    expect((await settings({ mgmt: toSecond }, c)).status).toBe(400);
    await settings({ secondGuild: { guildId: SECOND } }, c);
    expect((await settings({ mgmt: { ...toSecond, secondRoleIds: [] } }, c)).status).toBe(400);
    expect((await getSettings()).mgmt.source).toBe("main");
  });

  it("lists the second server's roles for picking", async () => {
    const c = await as(U.owner);
    expect(await (await get("/admin/discord/second-guild/roles", c)).json()).toEqual({ joined: false, roles: [] });
    await settings({ secondGuild: { guildId: SECOND } }, c);
    const res = await (await get("/admin/discord/second-guild/roles", c)).json() as { joined: boolean; roles: { name: string }[] };
    expect(res.joined).toBe(true);
    expect(res.roles.map((r) => r.name)).toContain("מנהל");
  });

  it("preview shows who joins and who drops out, and changes nothing", async () => {
    const c = await as(U.owner);
    await settings({ secondGuild: { guildId: SECOND } }, c);
    const res = await send("POST", "/admin/config/mgmt-preview", toSecond, c);
    expect(res.status).toBe(200);
    const p = await res.json() as { total: number; joining: { discordId: string; roleName: string }[]; leaving: { discordId: string }[] };
    expect(p.total).toBe(1);
    expect(p.joining).toEqual([{ discordId: U.other, name: "Other", roleName: "מנהל" }]);
    expect(p.leaving.map((r) => r.discordId)).toEqual([U.mgmt]);
    expect(await prisma.mgmtMember.count({ where: { status: "ACTIVE" } })).toBe(1);
    expect((await getSettings()).mgmt.source).toBe("main");
  });

  it("preview needs the settings permission", async () => {
    expect((await send("POST", "/admin/config/mgmt-preview", toSecond, await as(U.staff))).status).toBe(403);
  });

  it("if the bot cannot read the second server's members, the preview says so", async () => {
    const c = await as(U.owner);
    await settings({ secondGuild: { guildId: SECOND } }, c);
    vi.mocked(discord.membersOf).mockRejectedValueOnce(new Error("Discord 403: Missing Access"));
    const res = await send("POST", "/admin/config/mgmt-preview", toSecond, c);
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("הבוט יהיה בשרת");
  });

  it("switching the source asks the bot to resync and allows the intended change; other edits do not", async () => {
    const c = await as(U.owner);
    await settings({ secondGuild: { guildId: SECOND } }, c);
    expect((await settings({ mgmt: toSecond }, c)).status).toBe(200);
    expect((await getSettings()).mgmt).toMatchObject(toSecond);
    const jobs = await prisma.pendingAction.findMany({ where: { kind: "sync_mgmt" } });
    expect(jobs.map((j) => j.payload)).toEqual([{ force: true }]);
    // שמירה בלי שינוי במקור או ברולים: סנכרון רגיל, עם ההגנה
    await settings({ mgmt: { adminRoleId: R.admin } }, c);
    const later = await prisma.pendingAction.findMany({ where: { kind: "sync_mgmt" }, orderBy: { createdAt: "asc" } });
    expect(later.map((j) => j.payload)).toEqual([{ force: true }, {}]);
  });

  it("the second server cannot be removed while management comes from it", async () => {
    const c = await as(U.owner);
    await settings({ secondGuild: { guildId: SECOND } }, c);
    await settings({ mgmt: toSecond }, c);
    expect((await settings({ secondGuild: { guildId: null } }, c)).status).toBe(400);
    expect((await getSettings()).secondGuild.guildId).toBe(SECOND);
  });
});

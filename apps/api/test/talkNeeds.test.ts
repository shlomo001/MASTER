import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, createSession, seedRanks, syncMgmtMembers, updateSettings, type Actor } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

/**
 * "צריכים שיחה", בדיקת ID ו"מה מחכה לך" באתר.
 * רואים: כל מי שיש לו צפייה. משנים: רק מי שיש לו "ניהול שיחות" (בהתחלה: כל מי שיש לו צפייה). צוות רגיל: כלום.
 */
const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { manager: "900000000000000201", viewer: "900000000000000202", inspector: "900000000000000203", teamLead: "900000000000000204", outsider: "900000000000000205" };
const BOARD = "900000000000000299";
const U = {
  manager: "150000000000000001", viewer: "150000000000000002", helper: "150000000000000003", admin: "150000000000000004",
  stranger: "150000000000000005", mgmt: "150000000000000006", removed: "150000000000000007", teamLead: "150000000000000008", outsider: "150000000000000009",
};
const inGuild: Record<string, string[]> = {
  [U.manager]: [R.manager], [U.viewer]: [R.viewer], [U.helper]: [], [U.admin]: [], [U.mgmt]: [R.inspector], [U.removed]: [], [U.teamLead]: [R.teamLead], [U.outsider]: [R.outsider],
};
const discord = {
  login: vi.fn(async () => ({ id: U.manager, name: "x", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: "name" } : null)),
  user: vi.fn(async (u: string) => (u === U.stranger + "9" ? null : { id: u, name: "user" })),
  roles: vi.fn(async () => [
    { id: R.inspector, name: "『🔰』מפקח", position: 12, managed: false },
    { id: R.manager, name: "Manager", position: 3, managed: false }, { id: R.viewer, name: "Viewer", position: 2, managed: false },
  ]),
  channels: vi.fn(async () => [{ id: BOARD, name: "talks", type: 0, parentId: null }]),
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
const get = (path: string, cookie?: string) => app.request(`/api${path}`, { headers: cookie ? { cookie } : {} });
const send = (method: string, path: string, cookie: string | undefined, b: unknown = {}, csrf = true) => app.request(`/api${path}`, {
  method, headers: { "content-type": "application/json", ...(csrf ? { "x-ng-csrf": "1" } : {}), origin: ORIGIN, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(b),
});
const post = (path: string, cookie: string | undefined, b: unknown = {}, csrf = true) => send("POST", path, cookie, b, csrf);

let C: Record<keyof typeof U, string>;

beforeAll(async () => {
  await prisma.webSession.deleteMany();
  C = Object.fromEntries(await Promise.all(Object.entries(U).map(async ([k, v]) => [k, await as(v)]))) as typeof C;
});
beforeEach(async () => {
  for (const t of ["talkNeed", "pendingAction", "auditLog", "warning", "mgmtMember", "staffTalk", "training", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany: () => Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await addStaff(sys, { discordId: U.helper, niceName: "דני", rankKey: "helper" });
  await addStaff(sys, { discordId: U.admin, niceName: "אלמוג", rankKey: "admin" });
  await addStaff(sys, { discordId: U.removed, niceName: "יוסי", rankKey: "helper" });
  await prisma.staffMember.update({ where: { discordId: U.removed }, data: { status: "REMOVED" } });
  // רול שרואה את אזור ההנהלה, אבל "צריכים שיחה" צומצם לרול הניהול ולאחראי צוות (שלא רואה את אזור ההנהלה)
  await updateSettings({ permissions: { view: [R.manager, R.viewer], talks: [R.manager, R.teamLead, R.outsider] } });
  await syncMgmtMembers([
    { discordId: U.mgmt, name: "mgmt", role: { id: R.inspector, name: "『🔰』מפקח", position: 12 } },
    { discordId: U.teamLead, name: "lead", role: { id: R.teamLead, name: "『〽️』אחראי צוות", position: 11 } },
  ]);
});
afterAll(async () => { await prisma.webSession.deleteMany(); await prisma.$disconnect(); });

const addHelper = (cookie = C.manager) => post("/admin/talk-needs", cookie, { discordId: U.helper, reason: "דיבר לא יפה בטיקט", plan: "", serious: false });

describe("the talks list on the site", () => {
  it("a manager sees it; a viewer sees it but can't change it", async () => {
    expect((await addHelper()).status).toBe(201);
    const res = await get("/admin/talk-needs", C.manager);
    expect(res.status).toBe(200);
    const d = await res.json() as { open: { discordId: string; niceName: string }[]; canEdit: boolean; channelSet: boolean };
    expect(d.open.map((t) => t.niceName)).toEqual(["דני"]);
    expect([d.canEdit, d.channelSet]).toEqual([true, false]);
    const v = await get("/admin/talk-needs", C.viewer);
    expect(v.status).toBe(200);
    expect(((await v.json()) as { canEdit: boolean }).canEdit).toBe(false);
  });

  it("staff, a management member without the manager role, a stranger and a signed-out visitor see nothing", async () => {
    await addHelper();
    for (const who of [C.helper, C.admin, C.mgmt, C.stranger]) expect((await get("/admin/talk-needs", who)).status).toBe(403);
    expect((await get("/admin/talk-needs")).status).toBe(401);
  });

  it("without the talks permission nothing changes, and every action is refused", async () => {
    const t = await (await addHelper()).json() as { id: string };
    const before = JSON.stringify(await prisma.talkNeed.findMany());
    for (const [method, path, b] of [
      ["POST", "/admin/talk-needs", { discordId: U.admin, reason: "x" }],
      ["PATCH", `/admin/talk-needs/${t.id}`, { plan: "x" }],
      ["POST", `/admin/talk-needs/${t.id}/done`, { outcome: "x" }],
      ["POST", `/admin/talk-needs/${t.id}/cancel`, { why: "x" }],
      ["POST", "/admin/talk-needs/board", {}],
    ] as const) {
      for (const who of [C.viewer, C.helper, C.admin, C.mgmt]) expect((await send(method, path, who, b)).status).toBe(403);
    }
    expect(JSON.stringify(await prisma.talkNeed.findMany())).toBe(before);
  });

  it("add, plan, talk and cancel, from the site", async () => {
    const t = await (await addHelper()).json() as { id: string };
    expect((await send("PATCH", `/admin/talk-needs/${t.id}`, C.manager, { plan: "לדבר על הטיקטים", serious: true })).status).toBe(200);
    expect((await post(`/admin/talk-needs/${t.id}/done`, C.manager, { outcome: "הבטיח לשפר" })).status).toBe(200);
    expect(await prisma.talkNeed.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({
      plan: "לדבר על הטיקטים", serious: true, status: "DONE", outcome: "הבטיח לשפר", doneBy: U.manager, doneVia: "web",
    });
    const t2 = await (await post("/admin/talk-needs", C.manager, { discordId: U.admin, reason: "בטעות" })).json() as { id: string };
    expect((await post(`/admin/talk-needs/${t2.id}/cancel`, C.manager, { why: "נוסף בטעות" })).status).toBe(200);
    expect(await prisma.talkNeed.count()).toBe(2);
  });

  it("bad input, unknown records and staff, and requests from outside the site are refused", async () => {
    expect((await post("/admin/talk-needs", C.manager, { discordId: "abc", reason: "x" })).status).toBe(400);
    expect((await post("/admin/talk-needs", C.manager, { discordId: U.stranger, reason: "x" })).status).toBe(404);
    expect((await post("/admin/talk-needs", C.manager, { discordId: U.removed, reason: "x" })).status).toBe(404);
    expect((await post("/admin/talk-needs", C.manager, { discordId: U.helper, reason: "" })).status).toBe(400);
    expect((await post("/admin/talk-needs", C.manager, { discordId: U.helper, reason: "x".repeat(501) })).status).toBe(400);
    expect((await addHelper()).status).toBe(201);
    expect((await addHelper()).status).toBe(409);
    const t = await prisma.talkNeed.findFirstOrThrow();
    expect((await post(`/admin/talk-needs/${t.id}/done`, C.manager, { outcome: "" })).status).toBe(400);
    expect((await post("/admin/talk-needs/nope/done", C.manager, { outcome: "x" })).status).toBe(404);
    expect((await send("PATCH", "/admin/talk-needs/nope", C.manager, { plan: "x" })).status).toBe(404);
    expect((await post(`/admin/talk-needs/${t.id}/done`, C.manager, { outcome: "x" }, false)).status).toBe(403);
    expect((await prisma.talkNeed.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("OPEN");
  });

  it("posting again in Discord needs a channel chosen in the settings", async () => {
    expect((await post("/admin/talk-needs/board", C.manager)).status).toBe(400);
    expect((await send("PATCH", "/admin/config/settings", C.manager, { talkBoardChannelId: BOARD })).status).toBe(403);
    await updateSettings({ talkBoardChannelId: BOARD });
    await prisma.pendingAction.deleteMany();
    expect((await post("/admin/talk-needs/board", C.manager)).status).toBe(200);
    expect((await prisma.pendingAction.findMany()).map((a) => [a.kind, a.payload])).toEqual([["talk_board", { repost: true }]]);
  });

  it("the staff member's page shows the talks that were needed", async () => {
    await addHelper();
    const p = await (await get(`/admin/staff/${U.helper}`, C.manager)).json() as { talkNeeds: { reason: string; status: string }[] };
    expect(p.talkNeeds).toMatchObject([{ reason: "דיבר לא יפה בטיקט", status: "OPEN" }]);
  });

  it("a staff member's own page never shows it", async () => {
    await addHelper();
    const me = await (await get("/me/profile", C.helper)).text();
    expect(me).not.toContain("דיבר לא יפה");
    expect(me).not.toContain("talkNeed");
  });
});

describe('a role ticked only for "needs a talk" (אחראי צוות), without the management area', () => {
  it("sees the list, with the staff to pick from, and can add, plan, mark and cancel", async () => {
    const me = await (await get("/me", C.teamLead)).json() as { role: string; perms: string[] };
    expect(me.perms).toEqual(["talks"]);
    expect(me.role).toBe("staff");
    expect((await post("/admin/talk-needs", C.teamLead, { discordId: U.helper, reason: "צריך לדבר" })).status).toBe(201);
    const d = await (await get("/admin/talk-needs", C.teamLead)).json() as { open: { id: string }[]; canEdit: boolean; members: { discordId: string; niceName: string; rankName: string }[] };
    expect(d.canEdit).toBe(true);
    expect(d.members.map((m) => m.niceName).sort()).toEqual(["אלמוג", "דני"]);
    const id = d.open[0]!.id;
    expect((await send("PATCH", `/admin/talk-needs/${id}`, C.teamLead, { plan: "x" })).status).toBe(200);
    expect((await post(`/admin/talk-needs/${id}/done`, C.teamLead, { outcome: "דיברנו" })).status).toBe(200);
    expect((await post("/admin/talk-needs", C.teamLead, { discordId: U.admin, reason: "בטעות" })).status).toBe(201);
  });

  it("but nothing else in the management area", async () => {
    for (const path of ["/admin/staff", `/admin/staff/${U.helper}`, "/admin/waiting", `/admin/lookup/${U.helper}`, "/admin/warnings", "/admin/lists", "/admin/sits"]) {
      expect([path, (await get(path, C.teamLead)).status]).toEqual([path, 403]);
    }
  });

  it("someone with only this permission, not on the staff and not in management, gets nothing in the personal area", async () => {
    expect((await get("/admin/talk-needs", C.outsider)).status).toBe(200);
    for (const path of ["/me/commands", "/me/trainings"]) expect([path, (await get(path, C.outsider)).status]).toEqual([path, 403]);
    expect(await (await get("/me/profile", C.outsider)).text()).not.toContain("niceName");
  });

  it("the people who only see the area still don't get the staff list for adding", async () => {
    const d = await (await get("/admin/talk-needs", C.viewer)).json() as { members?: unknown };
    expect(d.members).toBeUndefined();
  });
});

describe("a talk that took place is recorded as a talk roll call", () => {
  it("present: whoever marked it, or the people given (mentions or IDs)", async () => {
    const t = await (await addHelper()).json() as { id: string };
    expect((await post(`/admin/talk-needs/${t.id}/done`, C.manager, { outcome: "דיברנו", attendees: `<@${U.mgmt}> ${U.teamLead}` })).status).toBe(200);
    expect(await prisma.staffTalk.findFirstOrThrow()).toMatchObject({ discordId: U.helper, attendees: [U.mgmt, U.teamLead], notes: "דיברנו" });
    const t2 = await (await post("/admin/talk-needs", C.manager, { discordId: U.admin, reason: "x" })).json() as { id: string };
    expect((await post(`/admin/talk-needs/${t2.id}/done`, C.manager, { outcome: "y" })).status).toBe(200);
    expect((await prisma.staffTalk.findFirstOrThrow({ where: { discordId: U.admin } })).attendees).toEqual([U.manager]);
  });

  it("someone Discord doesn't know is refused, and nothing is marked", async () => {
    const t = await (await addHelper()).json() as { id: string };
    expect((await post(`/admin/talk-needs/${t.id}/done`, C.manager, { outcome: "y", attendees: U.stranger + "9" })).status).toBe(400);
    expect((await prisma.talkNeed.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("OPEN");
    expect(await prisma.staffTalk.count()).toBe(0);
  });
});

describe("the settings", () => {
  it("the board channel can be chosen by whoever edits the settings, only from the server's channels", async () => {
    await updateSettings({ permissions: { view: [R.manager, R.viewer], talks: [R.manager], settings: [R.manager] } });
    expect((await send("PATCH", "/admin/config/settings", C.manager, { talkBoardChannelId: "900000000000000777" })).status).toBe(400);
    expect((await send("PATCH", "/admin/config/settings", C.manager, { talkBoardChannelId: BOARD })).status).toBe(200);
    const s = await (await get("/admin/config", C.manager)).json() as { settings: { talkBoardChannelId: string } };
    expect(s.settings.talkBoardChannelId).toBe(BOARD);
  });

  it("turning the automatic adding off and on, and the weeks for 'serious' (2 to 12)", async () => {
    await updateSettings({ permissions: { view: [R.manager, R.viewer], talks: [R.manager], settings: [R.manager] } });
    for (const seriousWeeks of [0, 1, 13, 2.5]) {
      expect((await send("PATCH", "/admin/config/settings", C.manager, { talkNeeds: { seriousWeeks } })).status).toBe(400);
    }
    expect((await send("PATCH", "/admin/config/settings", C.manager, { talkNeeds: { enabled: false, seriousWeeks: 3 } })).status).toBe(200);
    const s = await (await get("/admin/config", C.manager)).json() as { settings: { talkNeeds: unknown } };
    expect(s.settings.talkNeeds).toEqual({ enabled: false, seriousWeeks: 3 });
    expect((await send("PATCH", "/admin/config/settings", C.viewer, { talkNeeds: { enabled: true } })).status).toBe(403);
  });
});

describe("ID lookup", () => {
  it("everyone who sees the management area; nobody else", async () => {
    const res = await get(`/admin/lookup/${U.helper}`, C.viewer);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "staff", staff: { niceName: "דני" }, discordName: "user", inServer: true });
    for (const who of [C.helper, C.admin, C.mgmt, C.stranger]) expect((await get(`/admin/lookup/${U.helper}`, who)).status).toBe(403);
    expect((await get("/admin/lookup/abc", C.manager)).status).toBe(403);
  });

  it("someone Discord doesn't know", async () => {
    vi.mocked(discord.user).mockResolvedValueOnce(null);
    const d = await (await get(`/admin/lookup/${U.stranger}`, C.manager)).json() as { state: string; discordName: string | null; inServer: boolean };
    expect(d).toMatchObject({ state: "never", discordName: null, inServer: false });
  });

  it("roll call records and management data only for those already allowed to see them", async () => {
    await prisma.staffTalk.create({ data: { discordId: U.helper, subject: "x", attendees: [U.admin], notes: "סוד", by: U.admin } });
    const d = await (await get(`/admin/lookup/${U.helper}`, C.manager)).json() as { records: unknown; mgmt: unknown };
    expect([d.records, d.mgmt]).toEqual([null, null]);
    expect(JSON.stringify(d)).not.toContain("סוד");
  });
});

describe("what's waiting", () => {
  it("everyone who sees the management area; nobody else", async () => {
    await addHelper();
    const res = await get("/admin/waiting", C.viewer);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ talks: { open: 1, serious: 0 } });
    for (const who of [C.helper, C.admin, C.mgmt, C.stranger]) expect((await get("/admin/waiting", who)).status).toBe(403);
  });
});

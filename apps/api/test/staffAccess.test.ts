import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, addTalkNeed, createSession, seedContent, seedRanks, syncMgmtMembers, updateSettings, type Actor } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

/**
 * מה צוות רגיל לא אמור לראות או לשנות: בונה הרשימות, ההדרכות, עריכת הפקודות וההדרכות, צפיות בסיטים,
 * "צריכים שיחה", בדיקת ID, "מה מחכה לך" ושאר אזור הניהול.
 * כל דרגה בצוות (בלי תפקיד מנהל בדיסקורד) נבדקת מול כל נתיב, וגם שאחרי כל הניסיונות שום דבר במסד לא השתנה.
 */
const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { manager: "900000000000000101", inspector: "900000000000000102" };
const U = {
  manager: "140000000000000001", helper: "140000000000000002", mod: "140000000000000003", admin: "140000000000000004",
  senior: "140000000000000005", removed: "140000000000000006", mgmt: "140000000000000007", stranger: "140000000000000008",
};
const inGuild: Record<string, string[]> = {
  [U.manager]: [R.manager], [U.helper]: [], [U.mod]: [], [U.admin]: [], [U.senior]: [], [U.removed]: [], [U.mgmt]: [R.inspector],
};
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
const get = (path: string, cookie?: string) => app.request(`/api${path}`, { headers: cookie ? { cookie } : {} });
const post = (path: string, cookie: string | undefined, b: unknown = {}, method = "POST") => app.request(`/api${path}`, {
  method, headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(b),
});

const newCmd = { section: "game", rankKey: "helper", group: "כללי", cmd: "/new {id}", alt: null, description: "חדשה", note: null, limits: null, options: null };
const LEVEL: Record<string, number> = { helper: 1, moderator: 2, admin: 3, senior_admin: 4 };
let cmdId = "", chapterId = "", talkId = "";

/** כל נתיבי העריכה של הפקודות וההדרכות, עם גוף תקין, כדי שהחסימה תהיה בגלל ההרשאה ולא בגלל קלט */
const editRoutes = (): [path: string, body: unknown, method?: string][] => [
  ["/admin/content/commands", newCmd],
  [`/admin/content/commands/${cmdId}`, { ...newCmd, description: "שונתה" }],
  [`/admin/content/commands/${cmdId}/hide`, {}],
  [`/admin/content/commands/${cmdId}/restore`, {}],
  [`/admin/content/commands/${cmdId}/move`, { dir: 1 }],
  ["/admin/content/params/id", { label: "ID", short: null, placeholder: "5", ltr: true, num: true, options: [] }],
  ["/admin/content/guides/helper", { title: "שונה", about: "" }],
  ["/admin/content/chapters", { rankKey: "helper", number: 99, title: "פרק", body: "x" }],
  [`/admin/content/chapters/${chapterId}`, { rankKey: "helper", number: 1, title: "שונה", body: "x" }],
  [`/admin/content/chapters/${chapterId}/hide`, {}],
  [`/admin/content/chapters/${chapterId}/restore`, {}],
  [`/admin/content/chapters/${chapterId}/move`, { dir: 1 }],
  ["/admin/sits/whatever/hide", {}],
  ["/admin/talk-needs", { discordId: U.mod, reason: "x" }],
  [`/admin/talk-needs/${talkId}`, { plan: "x" }, "PATCH"],
  [`/admin/talk-needs/${talkId}/done`, { outcome: "x" }],
  [`/admin/talk-needs/${talkId}/cancel`, { why: "x" }],
  ["/admin/talk-needs/board", {}],
];
const adminReads = [
  "/admin/lists", "/admin/lists?period=last", "/admin/lists?period=rank", "/admin/content/hidden", "/admin/sits",
  "/admin/staff", `/admin/staff/${U.helper}`, "/admin/warnings", "/admin/activity", "/admin/promo", "/admin/log",
  "/admin/talk-needs", `/admin/lookup/${U.helper}`, "/admin/waiting",
];

async function snapshot() {
  const [commands, params, guides, chapters, audit, talkNeeds, boards] = await Promise.all([
    prisma.gameCommand.findMany({ orderBy: { id: "asc" } }), prisma.commandParam.findMany({ orderBy: { name: "asc" } }),
    prisma.trainingGuide.findMany({ orderBy: { rankKey: "asc" } }), prisma.trainingChapter.findMany({ orderBy: { id: "asc" } }),
    prisma.auditLog.count({ where: { action: { startsWith: "content." } } }),
    prisma.talkNeed.findMany({ orderBy: { id: "asc" } }), prisma.pendingAction.count({ where: { kind: "talk_board" } }),
  ]);
  return JSON.stringify({ commands, params, guides, chapters, audit, talkNeeds, boards });
}

beforeAll(async () => {
  for (const t of ["gameCommand", "commandParam", "trainingChapter", "trainingGuide", "sitWatch", "talkNeed", "pendingAction", "webSession", "auditLog", "notificationLog", "mgmtMember", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await seedContent();
  await updateSettings({ mgmt: { adminRoleId: R.inspector, ignoredRoleIds: [], excludedRoleIds: [] } });
  await syncMgmtMembers([{ discordId: U.mgmt, name: "mgmt", role: { id: R.inspector, name: "『🔰』מפקח", position: 12 } }]);
  await addStaff(sys, { discordId: U.helper, niceName: "הלפר", rankKey: "helper" });
  await addStaff(sys, { discordId: U.mod, niceName: "מוד", rankKey: "moderator" });
  await addStaff(sys, { discordId: U.admin, niceName: "אדמין", rankKey: "admin" });
  await addStaff(sys, { discordId: U.senior, niceName: "ראשי", rankKey: "senior_admin" });
  await addStaff(sys, { discordId: U.removed, niceName: "הוסר", rankKey: "senior_admin" });
  await prisma.staffMember.update({ where: { discordId: U.removed }, data: { status: "REMOVED" } });
  cmdId = (await prisma.gameCommand.findFirstOrThrow({ where: { rankKey: "helper" } })).id;
  chapterId = (await prisma.trainingChapter.findFirstOrThrow({ where: { rankKey: "helper" } })).id;
  // פקודה אחת של הלפר מוסתרת: אף אחד מהצוות לא אמור לראות אותה
  await prisma.gameCommand.update({ where: { id: cmdId }, data: { hiddenAt: new Date(), hiddenBy: U.manager } });
  // מישהו שממתין לשיחה, עם סיבה שאף אחד מהצוות לא אמור לראות
  talkId = (await addTalkNeed(sys, { discordId: U.helper, reason: "סיבה פנימית של ההנהלה" })).id;
  await updateSettings({ talkBoardChannelId: "900000000000000150" });
});
afterAll(async () => { await prisma.$disconnect(); });

const STAFF = [["helper", U.helper, "helper"], ["moderator", U.mod, "moderator"], ["admin", U.admin, "admin"], ["senior admin", U.senior, "senior_admin"]] as const;

describe.each(STAFF)("a %s on the staff (no manager role in Discord)", (_label, who, rankKey) => {
  it("sees only commands up to their own rank, without hidden ones or who edited them, and can't edit", async () => {
    const res = await get("/me/commands", await as(who));
    expect(res.status).toBe(200);
    const raw = await res.text();
    const d = JSON.parse(raw) as { commands: { id: string; section: string; rankKey: string | null }[]; canEdit: boolean };
    const expected = await prisma.gameCommand.count({
      where: { hiddenAt: null, OR: [{ section: "tickets" }, { rankKey: { in: Object.keys(LEVEL).filter((k) => LEVEL[k]! <= LEVEL[rankKey]!) } }] },
    });
    expect(d.commands).toHaveLength(expected);
    for (const c of d.commands) if (c.section === "game") expect(LEVEL[c.rankKey!]!).toBeLessThanOrEqual(LEVEL[rankKey]!);
    expect(d.commands.map((c) => c.id)).not.toContain(cmdId);
    expect(raw).not.toMatch(/createdBy|updatedBy|hiddenBy|hiddenAt/);
    expect(d.canEdit).toBe(false);
  });

  it("their own page never shows that they're waiting for a talk, or why", async () => {
    const raw = await (await get("/me/profile", await as(who))).text();
    expect(raw).not.toContain("סיבה פנימית של ההנהלה");
    expect(raw).not.toMatch(/talkNeed/i);
  });

  it("can't open the trainings, the list builder, the hidden items, the sits or any other management page", async () => {
    const cookie = await as(who);
    expect((await get("/me/trainings", cookie)).status).toBe(403);
    for (const path of adminReads) expect([path, (await get(path, cookie)).status]).toEqual([path, 403]);
  });

  it("can't change any command, field, guide or chapter, and nothing changed in the database", async () => {
    const cookie = await as(who);
    const before = await snapshot();
    for (const [path, b, method] of editRoutes()) expect([path, (await post(path, cookie, b, method)).status]).toEqual([path, 403]);
    expect(await snapshot()).toBe(before);
  });
});

describe("others who shouldn't get in", () => {
  it("a removed staff member: no commands and no trainings", async () => {
    const cookie = await as(U.removed);
    expect((await get("/me/commands", cookie)).status).toBe(403);
    expect((await get("/me/trainings", cookie)).status).toBe(403);
    for (const path of adminReads) expect([path, (await get(path, cookie)).status]).toEqual([path, 403]);
  });

  it("someone who isn't on the staff: nothing at all", async () => {
    const cookie = await as(U.stranger);
    for (const path of ["/me/commands", "/me/trainings", ...adminReads]) expect([path, (await get(path, cookie)).status]).toEqual([path, 403]);
    const before = await snapshot();
    for (const [path, b, method] of editRoutes()) expect([path, (await post(path, cookie, b, method)).status]).toEqual([path, 403]);
    expect(await snapshot()).toBe(before);
  });

  it("not signed in: nothing at all", async () => {
    for (const path of ["/me/commands", "/me/trainings", ...adminReads]) expect([path, (await get(path)).status]).toEqual([path, 401]);
    const before = await snapshot();
    for (const [path, b, method] of editRoutes()) expect([path, (await post(path, undefined, b, method)).status]).toEqual([path, 401]);
    expect(await snapshot()).toBe(before);
  });

  it("management without the edit permission sees the trainings but can't change anything", async () => {
    const cookie = await as(U.mgmt);
    expect((await get("/me/trainings", cookie)).status).toBe(200);
    const before = await snapshot();
    for (const [path, b, method] of editRoutes()) expect([path, (await post(path, cookie, b, method)).status]).toEqual([path, 403]);
    expect(await snapshot()).toBe(before);
  });
});

describe("control: the same requests work for a manager", () => {
  it("so the 403s above are about permissions, not broken requests", async () => {
    const cookie = await as(U.manager);
    expect((await get("/me/trainings", cookie)).status).toBe(200);
    expect((await get("/admin/lists", cookie)).status).toBe(200);
    expect((await get("/admin/content/hidden", cookie)).status).toBe(200);
    expect((await post(`/admin/content/commands/${cmdId}/restore`, cookie)).status).toBe(200);
    expect((await post(`/admin/content/chapters/${chapterId}/move`, cookie, { dir: 1 })).status).toBe(200);
    for (const path of ["/admin/talk-needs", `/admin/lookup/${U.helper}`, "/admin/waiting"]) expect([path, (await get(path, cookie)).status]).toEqual([path, 200]);
    expect((await post(`/admin/talk-needs/${talkId}`, cookie, { plan: "לדבר" }, "PATCH")).status).toBe(200);
    expect((await post("/admin/talk-needs/board", cookie)).status).toBe(200);
  });
});

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addLeave, addStaff, createSession, renderMirror, routeAudit, seedRanks, seedTalkGuide, syncMgmtMembers, TALK_GUIDE_KEY, updateSettings, type Actor } from "@ng/core";
import { createApp } from "../src/app.js";
import type { DiscordApi } from "../src/discord.js";

const ORIGIN = "https://ng-staff-manager.netlify.app";
const R = { manager: "900000000000000001", admin: "900000000000000002" };
const U = {
  owner: "100000000000000201", a: "100000000000000202", b: "100000000000000203", manager: "100000000000000204",
  admin1: "100000000000000301", mod1: "100000000000000302", helper1: "100000000000000303", helper2: "100000000000000304",
};
const inGuild: Record<string, string[]> = {
  [U.owner]: [], [U.a]: [R.admin], [U.b]: [R.admin], [U.manager]: [R.manager],
  [U.admin1]: [], [U.mod1]: [], [U.helper1]: [], [U.helper2]: [],
};
const discord = {
  login: vi.fn(async () => ({ id: U.owner, name: "x", avatar: null })),
  member: vi.fn(async (u: string) => (u in inGuild ? { roles: inGuild[u]!, displayName: "name" } : null)),
  user: vi.fn(async (u: string) => (u === "100000000000000999" ? null : { id: u, name: "user" })),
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
process.env.MANAGER_ROLE_ID = R.manager;

const sys: Actor = { id: "system", source: "SYSTEM" };
const as = async (who: string) => `ng_session=${await createSession({ discordId: who, name: "x", avatar: null })}`;
const get = (path: string, cookie: string) => app.request(`/api${path}`, { headers: { cookie } });
const post = (path: string, data: unknown, cookie: string) => app.request(`/api${path}`, {
  method: "POST", headers: { "content-type": "application/json", "x-ng-csrf": "1", origin: ORIGIN, cookie }, body: JSON.stringify(data),
});

/** סבב לפי דרגות: אדמינים ומודרייטורים אצל a, הלפרים אצל b */
const byRanks = {
  title: "שיחות אישיות לצוות",
  mode: "RANKS",
  groups: [
    { name: "אדמינים ומודרייטורים", rankKeys: ["senior_admin", "admin", "moderator"], interviewerIds: [U.a], room: "Staff Voice 1" },
    { name: "הלפרים", rankKeys: ["helper"], interviewerIds: [U.b], room: "Staff Voice 3" },
  ],
};
const talkFor = (discordId: string) => ({ discordId, raised: "הכול טוב", mgmtNotes: "לשים לב לטיקטים", summary: "ממשיך כרגיל" });

interface Progress {
  canManage: boolean;
  totals: { done: number; total: number; pct: number };
  buckets: { key: string; name: string; done: number; total: number; pct: number }[];
  members: { discordId: string; onLeave: boolean; talk: { number: number } | null }[];
}
const progress = async (id: string, who: string) => (await (await get(`/mgmt-log/rounds/${id}/progress`, await as(who))).json()) as Progress;
const newRound = async (data: unknown = byRanks) => {
  const res = await post("/mgmt-log/rounds", data, await as(U.owner));
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
};

beforeEach(async () => {
  for (const t of [
    "pendingAction", "webSession", "auditLog", "staffTalk", "talkClaim", "talkAssignment", "talkRoundGroup", "talkRound", "leave",
    "trainingChapter", "trainingGuide", "mgmtMember", "staffMember", "setting",
  ] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await updateSettings({ mgmt: { adminRoleId: R.admin, ignoredRoleIds: [], excludedRoleIds: [] } });
  await syncMgmtMembers([
    { discordId: U.a, name: "רביד", role: { id: R.admin, name: "מנהל קהילה", position: 12 } },
    { discordId: U.b, name: "אריאל", role: { id: R.admin, name: "מנהל קהילה", position: 12 } },
  ]);
  await addStaff(sys, { discordId: U.admin1, niceName: "Admin1", rankKey: "admin" });
  await addStaff(sys, { discordId: U.mod1, niceName: "Mod1", rankKey: "moderator" });
  await addStaff(sys, { discordId: U.helper1, niceName: "Helper1", rankKey: "helper" });
  await addStaff(sys, { discordId: U.helper2, niceName: "Helper2", rankKey: "helper" });
});
afterAll(async () => { await prisma.$disconnect(); });

describe("talk guide", () => {
  it("is seeded once, also when trainings already exist, and is not one of the rank trainings", async () => {
    await seedTalkGuide();
    expect(await prisma.trainingChapter.count({ where: { rankKey: TALK_GUIDE_KEY } })).toBe(5);
    await prisma.trainingChapter.deleteMany({ where: { rankKey: TALK_GUIDE_KEY, number: 3 } });
    await seedTalkGuide();
    expect(await prisma.trainingChapter.count({ where: { rankKey: TALK_GUIDE_KEY } })).toBe(4);
    const data = (await (await get("/mgmt-log/rounds", await as(U.a))).json()) as { guide: { chapters: unknown[] }; canManage: boolean };
    expect(data.guide.chapters).toHaveLength(4);
    expect(data.canManage).toBe(false);
    const trainings = (await (await get("/me/trainings", await as(U.owner))).json()) as { guides: { rankKey: string }[] };
    expect(trainings.guides.map((g) => g.rankKey)).not.toContain(TALK_GUIDE_KEY);
  });
});

describe("rounds", () => {
  it("only a talks manager creates a round; the owner grants and revokes", async () => {
    expect((await post("/mgmt-log/rounds", byRanks, await as(U.a))).status).toBe(403);
    expect((await post(`/mgmt-log/talk-managers/${U.a}`, { on: true }, await as(U.b))).status).toBe(403);
    expect((await post(`/mgmt-log/talk-managers/${U.a}`, { on: true }, await as(U.owner))).status).toBe(200);
    expect((await post("/mgmt-log/rounds", byRanks, await as(U.a))).status).toBe(201);
    expect((await post(`/mgmt-log/talk-managers/${U.a}`, { on: false }, await as(U.owner))).status).toBe(200);
    expect((await post("/mgmt-log/rounds", byRanks, await as(U.a))).status).toBe(403);
    expect(await prisma.auditLog.count({ where: { action: { in: ["talks.manager.grant", "talks.manager.revoke"] } } })).toBe(2);
    // לא נשלח לערוצי הלוג הכלליים
    for (const action of ["talks.manager.grant", "talks.round.add", "talks.round.close", "talks.followup.done"]) expect(routeAudit({ action }, {})).toBeNull();
  });

  it("the owner grants by Discord ID: only an active management member, with a clear error otherwise", async () => {
    const c = await as(U.owner);
    const res = await post(`/mgmt-log/talk-managers/${U.b}`, { on: true }, c);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: "אריאל", changed: true });
    const list = (await (await get("/mgmt-log/talk-managers", c)).json()) as { discordId: string; talksManager: boolean }[];
    expect(list.find((m) => m.discordId === U.b)?.talksManager).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "talks.manager.grant", target: U.b } })).toBe(1);
    // פעם שנייה: לא משנה ולא נרשם שוב
    expect(await (await post(`/mgmt-log/talk-managers/${U.b}`, { on: true }, c)).json()).toMatchObject({ changed: false });
    expect(await prisma.auditLog.count({ where: { action: "talks.manager.grant", target: U.b } })).toBe(1);

    const staffOnly = await post(`/mgmt-log/talk-managers/${U.helper1}`, { on: true }, c);
    expect(staffOnly.status).toBe(404);
    expect(((await staffOnly.json()) as { error: string }).error).toContain("לא שייך לחבר הנהלה פעיל");
    expect((await post("/mgmt-log/talk-managers/12345", { on: true }, c)).status).toBe(400);
  });

  it("is management only", async () => {
    const id = await newRound();
    for (const who of [U.manager, U.helper1]) {
      expect((await get(`/mgmt-log/rounds/${id}/progress`, await as(who))).status).toBe(403);
      expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), await as(who))).status).toBe(403);
    }
  });

  it("checks the groups and the interviewers", async () => {
    const c = await as(U.owner);
    expect((await post("/mgmt-log/rounds", { ...byRanks, groups: [] }, c)).status).toBe(400);
    expect((await post("/mgmt-log/rounds", { ...byRanks, groups: [{ ...byRanks.groups[0], rankKeys: ["nope"] }] }, c)).status).toBe(400);
    expect((await post("/mgmt-log/rounds", { ...byRanks, groups: [byRanks.groups[0], { ...byRanks.groups[1], rankKeys: ["admin"] }] }, c)).status).toBe(400);
    expect((await post("/mgmt-log/rounds", { ...byRanks, groups: [{ ...byRanks.groups[0], interviewerIds: ["100000000000000999"] }] }, c)).status).toBe(400);
    expect((await post("/mgmt-log/rounds", { title: "x", mode: "MANUAL" }, c)).status).toBe(400);
    expect(await prisma.talkRound.count()).toBe(0);
  });
});

describe("who sees and records whom", () => {
  it("by ranks: each interviewer sees and records only their own; the leaderboard is for everyone", async () => {
    const id = await newRound();
    const a = await progress(id, U.a);
    expect(a.members.map((m) => m.discordId).sort()).toEqual([U.admin1, U.mod1].sort());
    expect(a.buckets).toHaveLength(2);
    expect((await progress(id, U.b)).members.map((m) => m.discordId).sort()).toEqual([U.helper1, U.helper2].sort());
    expect((await progress(id, U.owner)).members).toHaveLength(4);

    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), await as(U.a))).status).toBe(403);
    expect((await get(`/mgmt-log/rounds/${id}/prep/${U.helper1}`, await as(U.a))).status).toBe(403);
    expect((await get(`/mgmt-log/rounds/${id}/prep/${U.helper1}`, await as(U.b))).status).toBe(200);
    const res = await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), await as(U.b));
    expect(res.status).toBe(201);

    const p = await progress(id, U.a);
    expect(p.totals).toEqual({ done: 1, total: 4, pct: 25 });
    expect(p.buckets[0]).toMatchObject({ name: "הלפרים", done: 1, total: 2, pct: 50 });
    expect(p.buckets[1]).toMatchObject({ done: 0, total: 2, pct: 0 });
  });

  it("a manual assignment wins over the rank group", async () => {
    const id = await newRound({ ...byRanks, assignments: [{ staffDiscordId: U.helper1, interviewerIds: [U.a] }] });
    expect((await progress(id, U.a)).members.map((m) => m.discordId)).toContain(U.helper1);
    expect((await progress(id, U.b)).members.map((m) => m.discordId)).toEqual([U.helper2]);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), await as(U.a))).status).toBe(201);
  });

  it("manual: only who was assigned is in the round, and the leaderboard is per interviewer", async () => {
    const id = await newRound({
      title: "ידני", mode: "MANUAL",
      assignments: [{ staffDiscordId: U.mod1, interviewerIds: [U.a] }, { staffDiscordId: U.helper2, interviewerIds: [U.b] }],
    });
    const p = await progress(id, U.owner);
    expect(p.members.map((m) => m.discordId).sort()).toEqual([U.mod1, U.helper2].sort());
    expect(p.buckets.map((b) => b.key).sort()).toEqual([`i:${U.a}`, `i:${U.b}`].sort());
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), await as(U.owner))).status).toBe(400);
  });

  it("manual: two management members can share one person, both see them and either one records the talk", async () => {
    const id = await newRound({
      title: "שני אחראים", mode: "MANUAL",
      assignments: [{ staffDiscordId: U.mod1, interviewerIds: [U.a, U.b] }, { staffDiscordId: U.helper2, interviewerIds: [U.b] }],
    });
    expect((await progress(id, U.a)).members.map((m) => m.discordId)).toEqual([U.mod1]);
    expect((await progress(id, U.b)).members.map((m) => m.discordId).sort()).toEqual([U.mod1, U.helper2].sort());
    const p = await progress(id, U.owner);
    expect(p.buckets.map((b) => b.key).sort()).toEqual([`i:${[U.a, U.b].sort().join("+")}`, `i:${U.b}`].sort());
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.mod1), await as(U.b))).status).toBe(201);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.mod1), await as(U.a))).status).toBe(400);

    const full = (await (await get(`/mgmt-log/rounds/${id}`, await as(U.owner))).json()) as { assignments: { staffDiscordId: string; interviewerIds: string[] }[] };
    expect(full.assignments.find((a) => a.staffDiscordId === U.mod1)?.interviewerIds).toEqual([U.a, U.b]);
    expect(full.assignments.find((a) => a.staffDiscordId === U.helper2)?.interviewerIds).toEqual([U.b]);
  });

  it("the same interviewer twice is stored once, and an unknown one or none at all is refused", async () => {
    const id = await newRound({ title: "ידני", mode: "MANUAL", assignments: [{ staffDiscordId: U.mod1, interviewerIds: [U.a, U.a] }] });
    const full = (await (await get(`/mgmt-log/rounds/${id}`, await as(U.owner))).json()) as { assignments: { interviewerIds: string[] }[] };
    expect(full.assignments[0]?.interviewerIds).toEqual([U.a]);
    for (const interviewerIds of [[U.a, "100000000000000999"], []]) {
      const bad = await post("/mgmt-log/rounds", { title: "ידני", mode: "MANUAL", assignments: [{ staffDiscordId: U.mod1, interviewerIds }] }, await as(U.owner));
      expect(bad.status).toBe(400);
    }
  });

  it("ranks: a person assigned to two interviewers from one group stays in that group", async () => {
    const id = await newRound({ ...byRanks, assignments: [{ staffDiscordId: U.helper1, interviewerIds: [U.a, U.b] }] });
    const p = await progress(id, U.owner);
    expect(p.buckets.map((b) => b.name).sort()).toEqual(["אדמינים ומודרייטורים", "הלפרים"].sort());
    expect((await progress(id, U.b)).members.map((m) => m.discordId)).toContain(U.helper1);
  });

  it("general: every management member sees everyone and the leaderboard ranks who recorded", async () => {
    const id = await newRound({ title: "כללי", mode: "GENERAL" });
    expect((await progress(id, U.a)).members).toHaveLength(4);
    await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), await as(U.a));
    await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper2), await as(U.a));
    await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.mod1), await as(U.b));
    const p = await progress(id, U.b);
    expect(p.buckets.map((b) => [b.key, b.done])).toEqual([[`i:${U.a}`, 2], [`i:${U.b}`, 1]]);
    expect(p.totals).toEqual({ done: 3, total: 4, pct: 75 });
  });

  it("someone on leave who has not talked yet is not counted", async () => {
    const id = await newRound();
    const now = new Date();
    await addLeave(sys, U.helper2, new Date(now.getTime() - 86_400_000), new Date(now.getTime() + 86_400_000), "חופש");
    const p = await progress(id, U.owner);
    expect(p.totals.total).toBe(3);
    expect(p.members.find((m) => m.discordId === U.helper2)?.onLeave).toBe(true);
  });
});

describe("recording a talk", () => {
  it("needs what came up and the summary, once per person, and sends the second server the talk form check-in plus the answers", async () => {
    const id = await newRound();
    const c = await as(U.b);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, { ...talkFor(U.helper1), raised: " " }, c)).status).toBe(400);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, { ...talkFor(U.helper1), summary: "" }, c)).status).toBe(400);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, { ...talkFor(U.helper1), extra: 1 }, c)).status).toBe(400);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, { ...talkFor(U.helper1), followUp: "לבדוק את החדר האישי" }, c)).status).toBe(201);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), c)).status).toBe(400);

    const t = await prisma.staffTalk.findFirst();
    expect(t).toMatchObject({
      roundId: id, discordId: U.helper1, subject: "שיחות אישיות לצוות", attendees: [U.b], notes: "ממשיך כרגיל",
      raised: "הכול טוב", mgmtNotes: "לשים לב לטיקטים", summary: "ממשיך כרגיל", followUp: "לבדוק את החדר האישי", by: U.b,
    });
    const row = await prisma.auditLog.findFirst({ where: { action: "talk.add" } });
    const msg = renderMirror({ ...row!, payload: row!.payload }, {}, {}, null)!;
    // אותו פורמט כמו חלון "רישום שיחה" (ההערות הן הסיכום), ואחריו התשובות והערות ההנהלה
    expect(msg.content).toContain("נושא השיחה: שיחות אישיות לצוות");
    expect(msg.content).toContain("הערות: ממשיך כרגיל");
    expect(msg.content).toContain("דברים שעלו בשיחה: הכול טוב");
    expect(msg.content).toContain("הערות הנהלה: לשים לב לטיקטים");
    expect(msg.content.indexOf("הערות: ממשיך כרגיל")).toBeLessThan(msg.content.indexOf("דברים שעלו בשיחה"));

    // הסרה מהאתר מפנה את המקום לרישום מחדש
    await post(`/mgmt-log/talks/${t!.id}/hide`, {}, await as(U.owner));
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), c)).status).toBe(201);
  });

  it("\"talk done\" from the talks page: the regular talk form, counted in the round, sent in the regular format", async () => {
    const id = await newRound();
    const quick = (discordId: string) => ({ discordId, subject: "שיחות אישיות לצוות", attendees: U.b, notes: "דיברנו על הטיקטים", roundId: id });
    // הלפר משויך ל-b, לא ל-a
    expect((await post("/mgmt-log/talks", quick(U.helper1), await as(U.a))).status).toBe(403);
    const c = await as(U.b);
    expect((await post("/mgmt-log/talks", quick(U.helper1), c)).status).toBe(201);
    // פעם אחת בסבב, גם מול האשף
    expect((await post("/mgmt-log/talks", quick(U.helper1), c)).status).toBe(400);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), c)).status).toBe(400);

    const t = await prisma.staffTalk.findFirst();
    expect(t).toMatchObject({ roundId: id, discordId: U.helper1, notes: "דיברנו על הטיקטים", raised: null, summary: null, attendees: [U.b] });
    expect((await progress(id, U.b)).members.find((m) => m.discordId === U.helper1)?.talk?.number).toBe(t!.number);

    const row = await prisma.auditLog.findFirst({ where: { action: "talk.add" } });
    const msg = renderMirror({ ...row!, payload: row!.payload }, {}, {}, null)!;
    expect(msg.content).toContain("הערות: דיברנו על הטיקטים");
    expect(msg.content).not.toContain("דברים שעלו בשיחה");
  });

  it("the talk form has no visible limit: long notes and subject are kept", async () => {
    const long = "שורה ארוכה של הערות מהשיחה\n".repeat(120);
    const res = await post("/mgmt-log/talks", { discordId: U.helper1, subject: "נ".repeat(500), attendees: U.b, notes: long }, await as(U.b));
    expect(res.status).toBe(201);
    expect((await prisma.staffTalk.findFirst())?.notes).toBe(long.trim());
  });

  it("sends the summary to the personal room together with the check-in, only when asked and there is a room", async () => {
    const id = await newRound();
    const c = await as(U.b);
    await prisma.staffMember.update({ where: { discordId: U.helper1 }, data: { personalChannelId: "800000000000000001" } });
    const queued = () => prisma.pendingAction.findMany({ where: { kind: "talk_room" } });

    const res = await post(`/mgmt-log/rounds/${id}/talks`, { ...talkFor(U.helper1), sendToRoom: true }, c);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; room: string };
    expect(body.room).toBe("queued");
    expect((await queued()).map((q) => q.payload)).toEqual([{ talkId: body.id }]);
    expect(await prisma.auditLog.count({ where: { action: "talk.add" } })).toBe(1);

    // בלי חדר אישי: ההתפקדות נרשמת, ושום דבר לא נשלח
    const noRoom = await post(`/mgmt-log/rounds/${id}/talks`, { ...talkFor(U.helper2), sendToRoom: true }, c);
    expect(((await noRoom.json()) as { room: string }).room).toBe("no_room");
    // לא ביקשו (ברירת מחדל): כמו קודם
    const off = await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.mod1), await as(U.a));
    expect(off.status).toBe(201);
    expect(((await off.json()) as { room: string }).room).toBe("off");
    expect(await queued()).toHaveLength(1);

    // שיחה שנכשלה (כבר נרשמה בסבב) לא שולחת כלום
    expect((await post(`/mgmt-log/rounds/${id}/talks`, { ...talkFor(U.helper1), sendToRoom: true }, c)).status).toBe(400);
    expect(await queued()).toHaveLength(1);
  });

  it("a closed round takes no new talks and cannot be changed", async () => {
    const id = await newRound();
    expect((await post(`/mgmt-log/rounds/${id}/close`, {}, await as(U.a))).status).toBe(403);
    expect((await post(`/mgmt-log/rounds/${id}/close`, {}, await as(U.owner))).status).toBe(200);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), await as(U.b))).status).toBe(400);
    expect((await post(`/mgmt-log/rounds/${id}`, byRanks, await as(U.owner))).status).toBe(400);
  });

  it("a follow-up is closed by who recorded it, or a talks manager", async () => {
    const id = await newRound();
    await post(`/mgmt-log/rounds/${id}/talks`, { ...talkFor(U.helper1), followUp: "x" }, await as(U.b));
    const t = await prisma.staffTalk.findFirstOrThrow();
    expect((await post(`/mgmt-log/talks/${t.id}/follow-up-done`, {}, await as(U.a))).status).toBe(403);
    expect((await post(`/mgmt-log/talks/${t.id}/follow-up-done`, {}, await as(U.b))).status).toBe(200);
    expect((await prisma.staffTalk.findUniqueOrThrow({ where: { id: t.id } })).followUpDoneBy).toBe(U.b);
  });
});

describe("moving people during a round", () => {
  const transfer = async (id: string, staffDiscordId: string, interviewerIds: string[], who = U.owner) =>
    post(`/mgmt-log/rounds/${id}/transfer`, { staffDiscordId, interviewerIds }, await as(who));

  it("a round manager moves someone to another management member, even one with nobody yet, and back to the group", async () => {
    const id = await newRound();
    // רק מנהל סבבים
    expect((await transfer(id, U.helper1, [U.a], U.b)).status).toBe(403);
    expect((await transfer(id, U.helper1, [U.manager])).status).toBe(200);
    let p = await progress(id, U.owner);
    expect(p.buckets.map((b) => b.key)).toContain(`i:${U.manager}`);
    expect((await progress(id, U.b)).members.map((m) => m.discordId)).toEqual([U.helper2]);
    expect(await prisma.auditLog.count({ where: { action: "talks.round.transfer", target: U.helper1 } })).toBe(1);

    // הוספת עוד אחראי בלי להוריד את הקיים
    expect((await transfer(id, U.helper1, [U.manager, U.b])).status).toBe(200);
    expect((await progress(id, U.b)).members.map((m) => m.discordId).sort()).toEqual([U.helper1, U.helper2].sort());

    // חזרה לקבוצה: השיוך הידני נמחק
    expect((await transfer(id, U.helper1, [])).status).toBe(200);
    expect(await prisma.talkAssignment.count()).toBe(0);
    p = await progress(id, U.owner);
    expect(p.buckets.map((b) => b.key)).not.toContain(`i:${U.manager}`);
  });

  it("does not move someone who already talked, and not in a general or closed round", async () => {
    const id = await newRound();
    await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.helper1), await as(U.b));
    expect((await transfer(id, U.helper1, [U.a])).status).toBe(400);
    const general = await newRound({ title: "כללי", mode: "GENERAL" });
    expect((await transfer(general, U.helper2, [U.a])).status).toBe(400);
    await post(`/mgmt-log/rounds/${id}/close`, {}, await as(U.owner));
    expect((await transfer(id, U.helper2, [U.a])).status).toBe(400);
  });

  it("manual round: cannot leave someone with no one", async () => {
    const id = await newRound({ title: "ידני", mode: "MANUAL", assignments: [{ staffDiscordId: U.mod1, interviewerIds: [U.a] }] });
    expect((await transfer(id, U.mod1, [])).status).toBe(400);
    expect((await transfer(id, U.mod1, [U.b])).status).toBe(200);
    expect((await progress(id, U.b)).members.map((m) => m.discordId)).toEqual([U.mod1]);
  });
});

describe("one talk at a time", () => {
  const claim = async (id: string, staff: string, who: string) => post(`/mgmt-log/rounds/${id}/claim/${staff}`, {}, await as(who));

  it("who started a talk holds the person, and the others cannot start or record one", async () => {
    const id = await newRound({ ...byRanks, groups: [{ ...byRanks.groups[0]!, interviewerIds: [U.a, U.b] }, byRanks.groups[1]!] });
    expect((await claim(id, U.mod1, U.a)).status).toBe(200);
    // שוב על ידי אותו אחד: בסדר
    expect((await claim(id, U.mod1, U.a)).status).toBe(200);
    expect((await claim(id, U.mod1, U.b)).status).toBe(409);
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.mod1), await as(U.b))).status).toBe(409);
    const quick = { discordId: U.mod1, subject: "x", attendees: U.b, notes: "y", roundId: id };
    expect((await post("/mgmt-log/talks", quick, await as(U.b))).status).toBe(409);
    const seen = (await progress(id, U.b)).members.find((m) => m.discordId === U.mod1) as unknown as { claim: { by: string } | null };
    expect(seen.claim?.by).toBe(U.a);

    // מי שתפס רושם, והנעילה נעלמת
    expect((await post(`/mgmt-log/rounds/${id}/talks`, talkFor(U.mod1), await as(U.a))).status).toBe(201);
    expect(await prisma.talkClaim.count()).toBe(0);
    // ואחרי שדיבר אי אפשר לתפוס אותו שוב בסבב
    expect((await claim(id, U.mod1, U.b)).status).toBe(400);
  });

  it("released by who started it or a round manager, and expires after three hours", async () => {
    const id = await newRound({ ...byRanks, groups: [{ ...byRanks.groups[0]!, interviewerIds: [U.a, U.b] }, byRanks.groups[1]!] });
    await claim(id, U.mod1, U.a);
    expect((await post(`/mgmt-log/rounds/${id}/release/${U.mod1}`, {}, await as(U.b))).status).toBe(403);
    expect((await post(`/mgmt-log/rounds/${id}/release/${U.mod1}`, {}, await as(U.a))).status).toBe(200);
    expect((await claim(id, U.mod1, U.b)).status).toBe(200);
    expect((await post(`/mgmt-log/rounds/${id}/release/${U.mod1}`, {}, await as(U.owner))).status).toBe(200);

    await claim(id, U.admin1, U.a);
    await prisma.talkClaim.updateMany({ data: { startedAt: new Date(Date.now() - 3 * 60 * 60 * 1000 - 1000) } });
    expect((await progress(id, U.b)).members.find((m) => m.discordId === U.admin1)).toMatchObject({ claim: null });
    expect((await claim(id, U.admin1, U.b)).status).toBe(200);
  });

  it("someone in the middle of a talk moves only to a list that keeps who is talking with them", async () => {
    const id = await newRound();
    await claim(id, U.helper1, U.b);
    expect((await post(`/mgmt-log/rounds/${id}/transfer`, { staffDiscordId: U.helper1, interviewerIds: [U.a] }, await as(U.owner))).status).toBe(409);
    expect((await post(`/mgmt-log/rounds/${id}/transfer`, { staffDiscordId: U.helper1, interviewerIds: [U.a, U.b] }, await as(U.owner))).status).toBe(200);
  });
});

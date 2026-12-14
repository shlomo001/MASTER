import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor, TalkNeedList, TalkNeedView } from "@ng/core";

const { reportError } = vi.hoisted(() => ({ reportError: vi.fn(async () => undefined) }));
vi.mock("../src/errors.js", () => ({ reportError, redactTokens: (s: string) => s, initErrorReporting: () => undefined }));

const { prisma } = await import("@ng/db");
const { addStaff, addTalkNeed, getTalkBoardRef, saveTalkBoardRef, seedRanks, updateSettings } = await import("@ng/core");
const { handleTalkDoneModal, handleTalkPick, refreshTalkBoard, renderTalkBoard, TALK_DONE } = await import("../src/talkBoard.js");

const sys: Actor = { id: "system", source: "SYSTEM" };
const MAIN = "610000000000000000";
const CH = "610000000000000001";
const U = { helper: "310000000000000001", admin: "310000000000000002", mgr: "310000000000000003", nobody: "310000000000000004" };
process.env.MANAGER_ROLE_ID = "MGR";

const view = (o: Partial<TalkNeedView>): TalkNeedView => ({
  id: "t", number: 1, discordId: U.helper, niceName: "דני", rankKey: "helper", rankName: "הלפר", rankLevel: 1, serious: false, auto: true,
  weekStart: null, reason: "לא עבר מינימום: 12/30 טיקטים", plan: "", status: "OPEN", outcome: null, doneBy: null, doneAt: null, doneVia: null,
  createdBy: "system", createdAt: new Date(), remindAt: null, remindTo: null, ...o,
});
const list = (open: TalkNeedView[], done: TalkNeedView[] = []): TalkNeedList => ({ open, done, since: new Date() });
const desc = (p: ReturnType<typeof renderTalkBoard>) => p.embeds[0]!.data.description ?? "";
const menuIds = (p: ReturnType<typeof renderTalkBoard>) => p.components.map((r) => r.toJSON().components[0]!.custom_id);

describe("the board message", () => {
  it("serious on top, then by rank from the top, then the talks that took place this week", () => {
    const p = renderTalkBoard(list([
      view({ id: "a", discordId: "1", serious: true, rankName: "הלפר" }),
      view({ id: "b", discordId: "2", rankName: "אדמין", rankLevel: 3, plan: "לדבר על הרפורטים" }),
      view({ id: "c", discordId: "3", rankName: "הלפר", rankLevel: 1 }),
    ], [view({ id: "d", discordId: "4", status: "DONE", outcome: "הבטיח לשפר" })]));
    const d = desc(p);
    const at = (s: string) => d.indexOf(s);
    expect(at("**🔴 חמורים**")).toBeLessThan(at("**אדמין**"));
    expect(at("**אדמין**")).toBeLessThan(at("**הלפר**"));
    expect(at("**הלפר**")).toBeLessThan(at("**✅ עברו שיחה השבוע**"));
    expect(d).toContain("<@1> · הלפר · לא עבר מינימום");
    expect(d).toContain("↳ תוכנית: לדבר על הרפורטים");
    expect(d).toContain("<@4> · הבטיח לשפר");
  });

  it("tags without pinging anyone", () => {
    expect(renderTalkBoard(list([view({})])).allowedMentions).toEqual({ parse: [] });
  });

  it("one menu for every 25 names, up to 4. The rest are marked on the site", () => {
    const many = (n: number) => Array.from({ length: n }, (_, k) => view({ id: `id${k}`, discordId: String(1000 + k) }));
    expect(menuIds(renderTalkBoard(list(many(25))))).toEqual(["talkboard:pick:0"]);
    expect(menuIds(renderTalkBoard(list(many(26))))).toEqual(["talkboard:pick:0", "talkboard:pick:1"]);
    const big = renderTalkBoard(list(many(130)));
    expect(menuIds(big)).toHaveLength(4);
    expect(big.embeds[0]!.data.footer?.text).toContain("באתר");
    expect(desc(big).length).toBeLessThanOrEqual(4096);
  });

  it("nobody waiting: says so, with no menu", () => {
    const p = renderTalkBoard(list([]));
    expect(desc(p)).toContain("אין כרגע מי שממתין לשיחה");
    expect(p.components).toEqual([]);
  });
});

// ---------- התפריט והחלון ----------

const member = (manager: boolean) => ({ id: "x", roles: { cache: new Map(manager ? [["MGR", {}]] : []) } });

beforeEach(async () => {
  await prisma.talkNeed.deleteMany();
  await prisma.staffTalk.deleteMany();
  await prisma.pendingAction.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
  await addStaff(sys, { discordId: U.helper, niceName: "דני", rankKey: "helper" });
  process.env.DISCORD_GUILD_ID = MAIN;
  delete process.env.DRY_RUN;
  reportError.mockClear();
});
afterAll(async () => {
  await prisma.talkNeed.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await prisma.$disconnect();
});

function pick(manager: boolean, value: string, messageId = "board1") {
  return {
    user: { id: manager ? U.mgr : U.nobody }, guildId: MAIN, member: member(manager), message: { id: messageId }, values: [value],
    reply: vi.fn(async () => undefined), showModal: vi.fn(async (_m: unknown) => undefined),
  };
}
const known = new Set([U.mgr, U.admin, U.nobody]);
function done(manager: boolean, id: string, outcome: string, attendees = "") {
  return {
    user: { id: manager ? U.mgr : U.nobody }, guildId: MAIN, member: member(manager), customId: `${TALK_DONE}${id}`,
    client: { users: { fetch: vi.fn(async (u: string) => { if (!known.has(u)) throw new Error("Unknown User"); return { id: u }; }) } },
    fields: { getTextInputValue: (k: string) => (k === "outcome" ? outcome : attendees) },
    deferReply: vi.fn(async () => undefined), editReply: vi.fn(async (_m: unknown) => undefined),
  };
}
const text = (i: { editReply: { mock: { calls: unknown[][] } } }) =>
  (i.editReply.mock.calls.at(-1)![0] as { embeds: { data: { description?: string } }[] }).embeds[0]!.data.description ?? "";

describe("marking a talk from the menu", () => {
  it("a manager gets the 'what came out of it' window", async () => {
    const t = await addTalkNeed(sys, { discordId: U.helper, reason: "x" });
    await saveTalkBoardRef({ channelId: CH, messageId: "board1", postedAt: "" });
    const i = pick(true, t.id);
    await handleTalkPick(i as never);
    expect(i.reply).not.toHaveBeenCalled();
    expect((i.showModal.mock.calls[0]![0] as { data: { custom_id: string } }).data.custom_id).toBe(`${TALK_DONE}${t.id}`);
  });

  it("someone without permission gets a private 'no permission', and no window", async () => {
    const t = await addTalkNeed(sys, { discordId: U.helper, reason: "x" });
    const i = pick(false, t.id);
    await handleTalkPick(i as never);
    expect(i.showModal).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalledOnce();
  });

  it("an old board message or a talk already marked: no window", async () => {
    const t = await addTalkNeed(sys, { discordId: U.helper, reason: "x" });
    await saveTalkBoardRef({ channelId: CH, messageId: "board2", postedAt: "" });
    const old = pick(true, t.id, "board1");
    await handleTalkPick(old as never);
    expect(old.showModal).not.toHaveBeenCalled();
    const gone = pick(true, "nope", "board2");
    await handleTalkPick(gone as never);
    expect(gone.showModal).not.toHaveBeenCalled();
  });

  it("the window marks the talk as done from Discord, and asks for the board to update", async () => {
    const t = await addTalkNeed(sys, { discordId: U.helper, reason: "x" });
    await prisma.pendingAction.deleteMany();
    const i = done(true, t.id, "הבטיח לשפר");
    await handleTalkDoneModal(i as never);
    expect(await prisma.talkNeed.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({ status: "DONE", outcome: "הבטיח לשפר", doneBy: U.mgr, doneVia: "discord" });
    expect(await prisma.pendingAction.count({ where: { kind: "talk_board" } })).toBe(1);
    expect(text(i)).toContain("סומן: התקיימה שיחה");
  });

  it("the window has who was there from management, and records a talk roll call", async () => {
    const t = await addTalkNeed(sys, { discordId: U.helper, reason: "לא עבר מינימום" });
    const pickI = pick(true, t.id);
    await saveTalkBoardRef({ channelId: CH, messageId: "board1", postedAt: "" });
    await handleTalkPick(pickI as never);
    const modal = (pickI.showModal.mock.calls[0]![0] as { toJSON(): { components: { components: { custom_id: string; required: boolean }[] }[] } }).toJSON();
    expect(modal.components.map((r) => [r.components[0]!.custom_id, r.components[0]!.required])).toEqual([["outcome", true], ["attendees", false]]);
    await handleTalkDoneModal(done(true, t.id, "הבטיח לשפר", `<@${U.admin}>`) as never);
    expect(await prisma.staffTalk.findFirstOrThrow({ where: { discordId: U.helper } })).toMatchObject({ subject: "לא עבר מינימום", attendees: [U.admin], notes: "הבטיח לשפר", by: U.mgr });
  });

  it("empty = only whoever marked it. Someone Discord doesn't know: nothing is marked, and what was written comes back", async () => {
    const t = await addTalkNeed(sys, { discordId: U.helper, reason: "x" });
    const bad = done(true, t.id, "דיברנו", "310000000000000777");
    await handleTalkDoneModal(bad as never);
    expect((await prisma.talkNeed.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("OPEN");
    expect(text(bad)).toContain("דיברנו");
    await handleTalkDoneModal(done(true, t.id, "דיברנו") as never);
    expect((await prisma.staffTalk.findFirstOrThrow({ where: { discordId: U.helper } })).attendees).toEqual([U.mgr]);
  });

  it("without permission the window marks nothing", async () => {
    const t = await addTalkNeed(sys, { discordId: U.helper, reason: "x" });
    const i = done(false, t.id, "x");
    await handleTalkDoneModal(i as never);
    expect((await prisma.talkNeed.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("OPEN");
  });
});

// ---------- שליחה ועדכון ----------

const sentMessages: { id: string; url: string; edit: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }[] = [];
const messages = new Map<string, (typeof sentMessages)[number]>();
const message = (id: string) => {
  const m = { id, url: `https://discord.com/channels/${MAIN}/${CH}/${id}`, edit: vi.fn(async () => m), delete: vi.fn(async () => undefined) };
  messages.set(id, m);
  return m;
};
const channel = {
  id: CH, guildId: MAIN, isTextBased: () => true,
  send: vi.fn(async (_p: unknown) => { const m = message(`new${sentMessages.length + 1}`); sentMessages.push(m); return m; }),
  messages: { fetch: vi.fn(async (id: string) => { const m = messages.get(id); if (!m) throw new Error("Unknown Message"); return m; }) },
};
const client = { channels: { fetch: async (id: string) => (id === CH ? channel : null) } };
const gw = { alert: vi.fn(async () => undefined) };

describe("posting and updating the board", () => {
  beforeEach(async () => {
    sentMessages.length = 0; messages.clear(); channel.send.mockClear(); gw.alert.mockClear();
    await updateSettings({ talkBoardChannelId: CH });
    await addTalkNeed(sys, { discordId: U.helper, reason: "x" });
  });

  it("a weekly post: a new message, and the old one keeps its text but loses its menu", async () => {
    const old = message("old1");
    await saveTalkBoardRef({ channelId: CH, messageId: "old1", postedAt: "" });
    await refreshTalkBoard(client as never, gw, { repost: true });
    expect(channel.send).toHaveBeenCalledOnce();
    expect((channel.send.mock.calls[0]![0] as { allowedMentions: unknown }).allowedMentions).toEqual({ parse: [] });
    expect(await getTalkBoardRef()).toMatchObject({ channelId: CH, messageId: "new1" });
    expect(old.delete).not.toHaveBeenCalled();
    expect(old.edit).toHaveBeenCalledWith(expect.objectContaining({ components: [], content: expect.stringContaining("new1") }));
  });

  it("a change: the same message is edited", async () => {
    const cur = message("cur1");
    await saveTalkBoardRef({ channelId: CH, messageId: "cur1", postedAt: "" });
    await refreshTalkBoard(client as never, gw, { repost: false });
    expect(cur.edit).toHaveBeenCalledOnce();
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("the message was deleted: a new one is posted, and management is alerted", async () => {
    await saveTalkBoardRef({ channelId: CH, messageId: "deleted", postedAt: "" });
    await refreshTalkBoard(client as never, gw, { repost: false });
    expect(channel.send).toHaveBeenCalledOnce();
    expect(gw.alert).toHaveBeenCalledOnce();
    expect((await getTalkBoardRef())!.messageId).toBe("new1");
  });

  it("no channel chosen, or the bot is in test mode: nothing is sent", async () => {
    await updateSettings({ talkBoardChannelId: null });
    await refreshTalkBoard(client as never, gw, { repost: true });
    expect(channel.send).not.toHaveBeenCalled();
    await updateSettings({ talkBoardChannelId: CH });
    process.env.DRY_RUN = "true";
    await refreshTalkBoard(client as never, gw, { repost: true });
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("a channel outside the main server is refused", async () => {
    const elsewhere = { ...channel, guildId: "999" };
    const other = { channels: { fetch: async () => elsewhere } };
    await expect(refreshTalkBoard(other as never, gw, { repost: true })).rejects.toThrow();
    expect(channel.send).not.toHaveBeenCalled();
  });
});

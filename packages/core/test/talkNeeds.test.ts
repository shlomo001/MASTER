import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma, type WarningType } from "@ng/db";
import {
  addStaff, addTalkNeed, cancelTalkNeed, completeTalkNeed, describeAudit, memberTalkNeeds, queueWeek, routeAudit, routeMirror,
  runClosedWeek, seedRanks, sendDueTalkReminders, setTalkReminder, startOfIsraelWeek, talkNeedList, updateSettings, updateTalkNeed, type Actor,
} from "../src/index.js";

/**
 * "צריכים שיחה": אחרי שנסגר שבוע, כל מי שלא עבר מינימום נכנס לרשימה.
 * "חמור" נקבע רק לפי אזהרות פעילות (לא שפגו ולא שהוסרו) ולפי רצף של שבועות.
 */
const sys: Actor = { id: "system", source: "SYSTEM" };
const mgr: Actor = { id: "210000000000000099", source: "WEB" };
const U = {
  helper: "210000000000000001", helper2: "210000000000000002", mod: "210000000000000003", admin: "210000000000000004",
  away: "210000000000000005", notSlot: "210000000000000006", gone: "210000000000000007", fresh: "210000000000000008",
  stranger: "210000000000000009",
};
const DAY = 86_400_000;
// שבועות מיום ראשון (שעון ישראל). העבודה הרגילה: בלי קריאה אוטומטית של הטבלאות
const W1 = startOfIsraelWeek(new Date("2026-11-02T12:00:00Z"));
const W2 = new Date(+W1 + 7 * DAY);
const W3 = new Date(+W2 + 7 * DAY);
const W4 = new Date(+W3 + 7 * DAY);
const during = (w: Date) => new Date(+w + 3 * DAY);

async function reset() {
  await prisma.talkNeed.deleteMany();
  await prisma.staffTalk.deleteMany();
  await prisma.activityWeek.deleteMany();
  await prisma.warning.deleteMany();
  await prisma.pendingAction.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}

const staffId = async (discordId: string) => (await prisma.staffMember.findUniqueOrThrow({ where: { discordId } })).id;

/** שורת פעילות לשבוע. ברירת מחדל: הלפר עם מינימום 30 טיקטים */
async function week(discordId: string, weekStart: Date, v: { tickets?: number; reports?: number; minTickets?: number; minReports?: number; onLeave?: boolean } = {}) {
  const m = await prisma.staffMember.findUniqueOrThrow({ where: { discordId } });
  await prisma.activityWeek.create({
    data: {
      staffId: m.id, weekStart, rankKey: m.rankKey, status: "INACTIVE", pct: v.onLeave ? null : 40, onLeave: v.onLeave ?? false,
      reports: v.reports ?? 0, tickets: v.tickets ?? 0, minReports: v.minReports ?? 0, minTickets: v.minTickets ?? 30,
    },
  });
}

async function warn(discordId: string, type: WarningType, o: { expired?: boolean; removed?: boolean } = {}) {
  await prisma.warning.create({
    data: {
      staffId: await staffId(discordId), type, reason: "x", issuedBy: sys.id,
      expiresAt: o.expired ? new Date(+W3 - DAY) : null, active: !o.removed, ...(o.removed ? { removedAt: W2, removedBy: sys.id } : {}),
    },
  });
}

const open = () => prisma.talkNeed.findMany({ where: { status: "OPEN" }, orderBy: { number: "asc" } });
const one = async (discordId: string) => prisma.talkNeed.findFirstOrThrow({ where: { discordId } });

beforeEach(async () => {
  await reset();
  for (const [id, rankKey] of [
    [U.helper, "helper"], [U.helper2, "helper"], [U.mod, "moderator"], [U.admin, "admin"],
    [U.away, "helper"], [U.notSlot, "helper"], [U.gone, "helper"], [U.fresh, "helper"],
  ] as const) {
    await addStaff(sys, { discordId: id, niceName: `n${id.slice(-1)}`, rankKey });
  }
  await prisma.staffMember.update({ where: { discordId: U.notSlot }, data: { notSlot: true } });
  await prisma.staffMember.update({ where: { discordId: U.gone }, data: { status: "REMOVED" } });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("who is added when a week closes", () => {
  it("everyone who missed the minimum, with the numbers in the reason", async () => {
    await week(U.helper, W2, { tickets: 12 });
    await week(U.mod, W2, { reports: 40, minReports: 60, tickets: 30, minTickets: 25 });
    await queueWeek(W2, during(W3));
    const rows = await open();
    expect(rows.map((r) => r.discordId).sort()).toEqual([U.helper, U.mod].sort());
    expect(await one(U.helper)).toMatchObject({ auto: true, weekStart: W2, serious: false, reason: "לא עבר מינימום: 12/30 טיקטים", createdBy: "system" });
    expect((await one(U.mod)).reason).toBe("לא עבר מינימום: 40/60 רפורטים");
  });

  it("not who passed, was on leave, is not-slot, was removed, or has no numbers for that week", async () => {
    await week(U.helper, W2, { tickets: 30 });
    await week(U.away, W2, { tickets: 0, onLeave: true });
    await week(U.notSlot, W2, { tickets: 0 });
    await week(U.gone, W2, { tickets: 0 });
    await queueWeek(W2, during(W3));
    expect(await open()).toEqual([]);
  });
});

describe('"serious": a streak of weeks, or active warnings only', () => {
  it("two weeks in a row without the minimum", async () => {
    await week(U.helper, W1, { tickets: 5 });
    await week(U.helper, W2, { tickets: 12 });
    await queueWeek(W2, during(W3));
    expect(await one(U.helper)).toMatchObject({ serious: true, reason: "לא עבר מינימום: 12/30 טיקטים · שבועיים ברצף" });
  });

  it("a week that passed, or a week on leave, breaks the streak", async () => {
    await week(U.helper, W1, { tickets: 30 });
    await week(U.helper, W2, { tickets: 12 });
    await week(U.helper2, W1, { onLeave: true });
    await week(U.helper2, W2, { tickets: 12 });
    await queueWeek(W2, during(W3));
    expect((await open()).map((r) => r.serious)).toEqual([false, false]);
  });

  it("an active double warning (weight 2), or two active regular warnings", async () => {
    await week(U.helper, W2, { tickets: 12 });
    await week(U.helper2, W2, { tickets: 12 });
    await warn(U.helper, "DOUBLE");
    await warn(U.helper2, "SINGLE");
    await warn(U.helper2, "SINGLE");
    await queueWeek(W2, during(W3));
    expect(await one(U.helper)).toMatchObject({ serious: true, reason: "לא עבר מינימום: 12/30 טיקטים · אזהרה פעילה אחת" });
    expect(await one(U.helper2)).toMatchObject({ serious: true, reason: "לא עבר מינימום: 12/30 טיקטים · 2 אזהרות פעילות" });
  });

  it("a warning that expired or was removed does not count, not in the weight and not in the reason", async () => {
    await week(U.helper, W2, { tickets: 12 });
    await week(U.helper2, W2, { tickets: 12 });
    await warn(U.helper, "SINGLE");
    await warn(U.helper, "SINGLE", { expired: true });
    await warn(U.helper2, "DOUBLE", { removed: true });
    await warn(U.helper2, "PRE_REMOVAL", { removed: true });
    await warn(U.helper2, "PRE_REMOVAL", { expired: true });
    await queueWeek(W2, during(W3));
    expect(await one(U.helper)).toMatchObject({ serious: false, reason: "לא עבר מינימום: 12/30 טיקטים · אזהרה פעילה אחת" });
    expect(await one(U.helper2)).toMatchObject({ serious: false, reason: "לא עבר מינימום: 12/30 טיקטים" });
  });

  it('an active "before removal" warning, even if its weight was set to 0', async () => {
    await updateSettings({ warnWeight: { SINGLE: 1, DOUBLE: 2, PRE_REMOVAL: 0 } });
    await week(U.helper, W2, { tickets: 12 });
    await warn(U.helper, "PRE_REMOVAL");
    await queueWeek(W2, during(W3));
    expect(await one(U.helper)).toMatchObject({ serious: true, reason: 'לא עבר מינימום: 12/30 טיקטים · אזהרה פעילה אחת · אזהרת "לפני הסרה"' });
  });
});

describe("each week once, and no one twice", () => {
  it("the same week again adds nothing", async () => {
    await week(U.helper, W2, { tickets: 12 });
    expect(await queueWeek(W2, during(W3))).toMatchObject({ added: 1 });
    expect(await queueWeek(W2, during(W3))).toBeNull();
    expect(await prisma.talkNeed.count()).toBe(1);
  });

  it("someone still waiting is not added again: only upgraded, with the new reason", async () => {
    await week(U.helper, W2, { tickets: 12 });
    await queueWeek(W2, during(W3));
    await updateTalkNeed(mgr, (await one(U.helper)).id, { plan: "לדבר על הטיקטים" });
    await week(U.helper, W3, { tickets: 8 });
    expect(await queueWeek(W3, during(W4))).toMatchObject({ added: 0, updated: 1 });
    expect(await prisma.talkNeed.count()).toBe(1);
    expect(await one(U.helper)).toMatchObject({ serious: true, reason: "לא עבר מינימום: 8/30 טיקטים · שבועיים ברצף", plan: "לדבר על הטיקטים", weekStart: W2 });
  });

  it("a manual entry keeps what the manager wrote, and gets the week's reason after it", async () => {
    await addTalkNeed(mgr, { discordId: U.helper, reason: "דיבר לא יפה בטיקט" });
    await week(U.helper, W2, { tickets: 12 });
    await queueWeek(W2, during(W3));
    expect((await one(U.helper)).reason).toBe("דיבר לא יפה בטיקט · לא עבר מינימום: 12/30 טיקטים");
  });

  it("after a talk took place, failing again opens a new one", async () => {
    await week(U.helper, W2, { tickets: 12 });
    await queueWeek(W2, during(W3));
    await completeTalkNeed(mgr, (await one(U.helper)).id, "הבטיח לשפר", "web");
    await week(U.helper, W3, { tickets: 8 });
    await queueWeek(W3, during(W4));
    expect(await prisma.talkNeed.count()).toBe(2);
    expect((await open()).map((r) => r.discordId)).toEqual([U.helper]);
  });

  it("a week with people to talk to asks the bot for a new board message", async () => {
    await week(U.helper, W2, { tickets: 12 });
    await queueWeek(W2, during(W3));
    const actions = await prisma.pendingAction.findMany({ where: { kind: "talk_board" } });
    expect(actions.map((a) => a.payload)).toEqual([{ repost: true }]);
  });

  it("a week where everyone passed posts nothing", async () => {
    await week(U.helper, W2, { tickets: 30 });
    await queueWeek(W2, during(W3));
    expect(await prisma.pendingAction.count({ where: { kind: "talk_board" } })).toBe(0);
  });
});

describe("the settings", () => {
  it('"serious" after the number of weeks in a row that was set', async () => {
    await updateSettings({ talkNeeds: { enabled: true, seriousWeeks: 3 } });
    await week(U.helper, W1, { tickets: 5 });
    await week(U.helper, W2, { tickets: 12 });
    await week(U.helper2, W2, { tickets: 12 });
    await week(U.helper2, W3, { tickets: 12 });
    await week(U.helper, W3, { tickets: 2 });
    await queueWeek(W3, during(W4));
    expect(await one(U.helper)).toMatchObject({ serious: true, reason: "לא עבר מינימום: 2/30 טיקטים · 3 שבועות ברצף" });
    expect(await one(U.helper2)).toMatchObject({ serious: false, reason: "לא עבר מינימום: 12/30 טיקטים · שבועיים ברצף" });
  });

  it("turned off: nobody is added. Turned on again: from the next reset, not the weeks missed while off", async () => {
    await week(U.helper, W2, { tickets: 1 });
    expect(await runClosedWeek(during(W2))).toBeNull();
    await updateSettings({ talkNeeds: { enabled: false, seriousWeeks: 2 } });
    expect(await runClosedWeek(during(W3))).toBeNull();
    await week(U.helper, W3, { tickets: 1 });
    expect(await runClosedWeek(during(W4))).toBeNull();
    expect(await prisma.talkNeed.count()).toBe(0);
    await updateSettings({ talkNeeds: { enabled: true, seriousWeeks: 2 } });
    expect(await runClosedWeek(during(W4))).toBeNull();
    await week(U.helper, W4, { tickets: 1 });
    expect(await runClosedWeek(new Date(+W4 + 10 * DAY))).toMatchObject({ weekStart: W4, added: 1 });
  });

  it("a reason a manager edited is kept, and the new week's reason comes after it", async () => {
    await week(U.helper, W2, { tickets: 12 });
    await queueWeek(W2, during(W3));
    await updateTalkNeed(mgr, (await one(U.helper)).id, { reason: "לא עבר מינימום, וגם לא ענה בטיקטים" });
    await week(U.helper, W3, { tickets: 8 });
    await queueWeek(W3, during(W4));
    expect((await one(U.helper)).reason).toBe("לא עבר מינימום, וגם לא ענה בטיקטים · לא עבר מינימום: 8/30 טיקטים · שבועיים ברצף");
  });
});

describe("starting from the next reset", () => {
  it("weeks that closed before the first run are not added; the week running then is", async () => {
    await week(U.helper, W1, { tickets: 1 });
    await week(U.helper, W2, { tickets: 1 });
    expect(await runClosedWeek(during(W3))).toBeNull();
    expect(await prisma.talkNeed.count()).toBe(0);
    // W3 רץ כשהמערכת התחילה, ונסגר כשמתחיל W4
    await week(U.helper, W3, { tickets: 4 });
    expect(await runClosedWeek(during(W4))).toMatchObject({ weekStart: W3, added: 1 });
    expect(await runClosedWeek(during(W4))).toBeNull();
    expect((await one(U.helper)).weekStart).toEqual(W3);
  });
});

describe("by hand: add, plan, talk, cancel. Nothing is deleted", () => {
  it("adds a staff member by Discord ID, but not someone outside the staff or someone already waiting", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "צריך לדבר", serious: true });
    expect(t).toMatchObject({ auto: false, weekStart: null, serious: true, status: "OPEN", createdBy: mgr.id });
    await expect(addTalkNeed(mgr, { discordId: U.stranger, reason: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addTalkNeed(mgr, { discordId: U.gone, reason: "x" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addTalkNeed(mgr, { discordId: U.helper, reason: "שוב" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(addTalkNeed(mgr, { discordId: U.helper2, reason: "  " })).rejects.toThrow();
  });

  it("the talk needs what came out of it, and can't be marked twice", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "צריך לדבר" });
    await expect(completeTalkNeed(mgr, t.id, "  ", "web")).rejects.toThrow();
    await completeTalkNeed(mgr, t.id, "הבטיח לשפר", "discord");
    expect(await one(U.helper)).toMatchObject({ status: "DONE", outcome: "הבטיח לשפר", doneBy: mgr.id, doneVia: "discord" });
    await expect(completeTalkNeed(mgr, t.id, "שוב", "web")).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(updateTalkNeed(mgr, t.id, { plan: "x" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(completeTalkNeed(mgr, "nope", "x", "web")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("cancel needs a reason, hides it from the list, and keeps the record", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "בטעות" });
    await expect(cancelTalkNeed(mgr, t.id, "")).rejects.toThrow();
    await cancelTalkNeed(mgr, t.id, "נוסף בטעות");
    expect(await one(U.helper)).toMatchObject({ status: "CANCELLED", cancelWhy: "נוסף בטעות", cancelledBy: mgr.id });
    expect(await prisma.talkNeed.count()).toBe(1);
    expect((await talkNeedList(during(W3))).open).toEqual([]);
    // אפשר להוסיף אותו שוב
    await addTalkNeed(mgr, { discordId: U.helper, reason: "עכשיו באמת" });
  });

  it("every change asks the bot to update the board", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "צריך לדבר" });
    await updateTalkNeed(mgr, t.id, { plan: "x" });
    await completeTalkNeed(mgr, t.id, "y", "web");
    const kinds = await prisma.pendingAction.findMany({ where: { kind: "talk_board" }, orderBy: { createdAt: "asc" } });
    expect(kinds.map((k) => k.payload)).toEqual([{ repost: false }, { repost: false }, { repost: false }]);
  });

  it("is written to the site's log, but not to Discord log channels or the second server", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "צריך לדבר" });
    await completeTalkNeed(mgr, t.id, "y", "web");
    const rows = await prisma.auditLog.findMany({ where: { action: { startsWith: "talkneed." } }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.action)).toEqual(["talkneed.add", "talkneed.done"]);
    for (const r of rows) {
      expect(routeAudit(r, {})).toBeNull();
      expect(routeMirror(r, {})).toBeNull();
      expect(describeAudit(r, null, {}).title).toMatch(/שיחה/);
    }
  });
});

describe("a talk that took place is also recorded as a talk roll call", () => {
  it("subject = the reason, present = whoever marked it, notes = what came out of it; sent to the second server like /talk add", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "לא עבר מינימום: 12/30 טיקטים" });
    const res = await completeTalkNeed(mgr, t.id, "הבטיח לשפר", "web");
    const talks = await prisma.staffTalk.findMany();
    expect(talks).toMatchObject([{ discordId: U.helper, subject: "לא עבר מינימום: 12/30 טיקטים", attendees: [mgr.id], notes: "הבטיח לשפר", by: mgr.id }]);
    expect(res.talkNumber).toBe(talks[0]!.number);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: "talk.add" } });
    expect(routeMirror(row, {})).toBe("talks");
  });

  it("whoever was there from management, when given", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "x" });
    await completeTalkNeed(mgr, t.id, "y", "discord", [U.admin, mgr.id, U.admin]);
    expect((await prisma.staffTalk.findFirstOrThrow()).attendees).toEqual([U.admin, mgr.id]);
    const t2 = await addTalkNeed(mgr, { discordId: U.helper2, reason: "x" });
    await expect(completeTalkNeed(mgr, t2.id, "y", "web", Array.from({ length: 31 }, (_, k) => `2100000000000001${String(k).padStart(2, "0")}`))).rejects.toThrow();
  });

  it("one roll call per talk: marking twice, cancelling, or failing records nothing more", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "x" });
    await completeTalkNeed(mgr, t.id, "y", "web");
    await expect(completeTalkNeed(mgr, t.id, "שוב", "web")).rejects.toMatchObject({ code: "CONFLICT" });
    const c = await addTalkNeed(mgr, { discordId: U.helper2, reason: "בטעות" });
    await cancelTalkNeed(mgr, c.id, "נוסף בטעות");
    const e = await addTalkNeed(mgr, { discordId: U.mod, reason: "x" });
    await expect(completeTalkNeed(mgr, e.id, "  ", "web")).rejects.toThrow();
    expect(await prisma.staffTalk.count()).toBe(1);
  });
});

describe("the list", () => {
  it("serious first, then by rank from the top, and the talks that took place this week at the end", async () => {
    await addTalkNeed(mgr, { discordId: U.helper, reason: "a" });
    await addTalkNeed(mgr, { discordId: U.admin, reason: "b" });
    await addTalkNeed(mgr, { discordId: U.helper2, reason: "c", serious: true });
    await addTalkNeed(mgr, { discordId: U.mod, reason: "d" });
    const done = await addTalkNeed(mgr, { discordId: U.fresh, reason: "e" });
    await completeTalkNeed(mgr, done.id, "דיברנו", "web");
    const list = await talkNeedList(new Date());
    expect(list.open.map((t) => t.discordId)).toEqual([U.helper2, U.admin, U.mod, U.helper]);
    expect(list.open[1]).toMatchObject({ niceName: "n4", rankName: "אדמין" });
    expect(list.done.map((t) => t.discordId)).toEqual([U.fresh]);
  });

  it("a talk from a previous week is not in this week's list, but stays in the member's history", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "a" });
    await completeTalkNeed(mgr, t.id, "דיברנו", "web");
    await prisma.talkNeed.update({ where: { id: t.id }, data: { doneAt: new Date(+W1 + DAY) } });
    expect((await talkNeedList(during(W3))).done).toEqual([]);
    expect((await memberTalkNeeds(U.helper)).map((x) => x.outcome)).toEqual(["דיברנו"]);
  });
});

describe("reminder by private message", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const dms = () => prisma.pendingAction.findMany({ where: { kind: "dm" }, orderBy: { createdAt: "asc" } });

  it("is sent once, to whoever set it, with the reason and the plan", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "איחורים", plan: "לדבר על זמנים" });
    await setTalkReminder(mgr, t.id, new Date(+now + DAY), now);
    expect(await sendDueTalkReminders(now)).toBe(0);
    expect(await sendDueTalkReminders(new Date(+now + DAY + 1000))).toBe(1);
    expect(await sendDueTalkReminders(new Date(+now + 2 * DAY))).toBe(0);
    const [dm] = await dms();
    expect(dm!.payload).toMatchObject({ discordId: mgr.id });
    expect(JSON.stringify(dm!.payload)).toContain("איחורים");
    expect(JSON.stringify(dm!.payload)).toContain("לדבר על זמנים");
    expect((await talkNeedList(now)).open[0]!.remindAt).toBeNull();
  });

  it("is not sent after the talk took place, nor after it was cancelled", async () => {
    const a = await addTalkNeed(mgr, { discordId: U.helper, reason: "x" });
    const b = await addTalkNeed(mgr, { discordId: U.helper2, reason: "y" });
    await setTalkReminder(mgr, a.id, new Date(Date.now() + DAY));
    await setTalkReminder(mgr, b.id, new Date(Date.now() + DAY));
    await completeTalkNeed(mgr, a.id, "דיברנו", "web");
    await cancelTalkNeed(mgr, b.id, "טעות");
    expect(await sendDueTalkReminders(new Date(Date.now() + 2 * DAY))).toBe(0);
    expect(await dms()).toEqual([]);
  });

  it("must be in the future and not too far, can be replaced and cancelled, and is logged", async () => {
    const t = await addTalkNeed(mgr, { discordId: U.helper, reason: "x" });
    await expect(setTalkReminder(mgr, t.id, new Date(+now - DAY), now)).rejects.toThrow("בעתיד");
    await expect(setTalkReminder(mgr, t.id, new Date(+now + 400 * DAY), now)).rejects.toThrow("ימים קדימה");
    await setTalkReminder(mgr, t.id, new Date(+now + DAY), now);
    await setTalkReminder(sys, t.id, new Date(+now + 3 * DAY), now);
    expect(await sendDueTalkReminders(new Date(+now + 2 * DAY))).toBe(0);
    await setTalkReminder(mgr, t.id, null, now);
    expect(await sendDueTalkReminders(new Date(+now + 4 * DAY))).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "talkneed.remind" } })).toBe(3);
  });
});

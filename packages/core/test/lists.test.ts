import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addRankHold, addStaff, eligibleForPromotion, listData, promoStatus, seedRanks, setActivity, setNotSlot, startOfIsraelWeek, type Actor,
} from "../src/index.js";

const boss: Actor = { id: "boss", source: "SYSTEM" };
const DAY = 86_400_000;
const NOW = new Date();
const WEEK = startOfIsraelWeek(NOW);
const weekAgo = (n: number) => new Date(+WEEK - n * 7 * DAY);

const join = async (discordId: string, rankKey: string, daysInRank: number, extra: { joinedDaysAgo?: number } = {}) => {
  const since = new Date(+NOW - daysInRank * DAY - 60_000);
  const joined = new Date(+NOW - (extra.joinedDaysAgo ?? daysInRank) * DAY - 60_000);
  await addStaff(boss, { discordId, niceName: `name-${discordId}`, rankKey, joinedAt: joined, rankSince: since });
  await setActivity(boss, discordId, "ACTIVE");
};

const week = async (discordId: string, weekStart: Date, v: { reports?: number; tickets?: number; onLeave?: boolean; rankKey?: string }) => {
  const m = await prisma.staffMember.findUniqueOrThrow({ where: { discordId }, include: { rank: true } });
  const reports = v.reports ?? 0, tickets = v.tickets ?? 0;
  const pass = reports >= m.rank.minReports && tickets >= m.rank.minTickets;
  await prisma.activityWeek.create({
    data: {
      staffId: m.id, weekStart, rankKey: v.rankKey ?? m.rankKey, status: v.onLeave || pass ? "ACTIVE" : "INACTIVE", pct: v.onLeave ? null : pass ? 100 : 10,
      onLeave: !!v.onLeave, reports, questions: 0, tickets, minReports: m.rank.minReports, minTickets: m.rank.minTickets,
    },
  });
};

async function reset() {
  await prisma.sitWatch.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  // המינימום כמו בשרת: הלפר 30 טיקטים, מודרייטור 60 רפורטים
  await prisma.rankConfig.update({ where: { key: "helper" }, data: { minReports: 0, minTickets: 30 } });
  await prisma.rankConfig.update({ where: { key: "moderator" }, data: { minReports: 60, minTickets: 0 } });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("promotion status with the reason", () => {
  const status = (discordId: string) => promoStatus(discordId, NOW);

  it("eligible: says the next rank", async () => {
    await join("h", "helper", 25);
    expect(await status("h")).toEqual({ ok: true, to: "moderator" });
  });

  it("gives the first reason that blocks the promotion", async () => {
    await join("top", "senior_admin", 400);
    await join("short", "helper", 10);
    await join("ns", "helper", 25);
    await setNotSlot(boss, "ns", true, "בצבא");
    await join("held", "helper", 25);
    await addRankHold(boss, "held", "x", null);
    await join("away", "helper", 25);
    const away = await prisma.staffMember.findUniqueOrThrow({ where: { discordId: "away" } });
    await prisma.leave.create({ data: { staffId: away.id, fromDate: new Date(+NOW - DAY), toDate: new Date(+NOW + DAY), approvedBy: "boss" } });
    await join("lazy", "helper", 25);
    await setActivity(boss, "lazy", "INACTIVE");
    await join("warned", "helper", 25);
    const w = await prisma.staffMember.findUniqueOrThrow({ where: { discordId: "warned" } });
    await prisma.warning.create({ data: { staffId: w.id, reason: "r", issuedBy: "boss" } });

    expect(await status("top")).toEqual({ ok: false, reason: "דרגה עליונה" });
    expect(await status("short")).toEqual({ ok: false, reason: "עוד 11 ימים" });
    expect(await status("ns")).toEqual({ ok: false, reason: "לא סלוט" });
    expect(await status("held")).toEqual({ ok: false, reason: "קידום מעוכב" });
    expect(await status("away")).toEqual({ ok: false, reason: "בהיעדרות" });
    expect(await status("lazy")).toEqual({ ok: false, reason: "פעילות: לא פעיל" });
    expect(await status("warned")).toEqual({ ok: false, reason: "אזהרות פעילות" });
  });

  it("not active in the last weeks", async () => {
    await join("h", "helper", 25);
    await week("h", weekAgo(1), { tickets: 3 });
    await week("h", weekAgo(2), { tickets: 40 });
    expect(await status("h")).toEqual({ ok: false, reason: "לא פעיל ב-2 השבועות האחרונים" });
  });

  it("eligibleForPromotion lists exactly the members whose status is ok", async () => {
    await join("ok1", "helper", 25);
    await join("ok2", "moderator", 31);
    await join("no1", "helper", 3);
    await join("no2", "admin", 46);
    await setNotSlot(boss, "no2", true);
    expect((await eligibleForPromotion(NOW)).map((c) => c.discordId).sort()).toEqual(["ok1", "ok2"]);
  });
});

describe("list builder data", () => {
  it("one row per active member, with dates, flags, warnings and promotion", async () => {
    await join("h", "helper", 25, { joinedDaysAgo: 100 });
    await join("gone", "helper", 25);
    await prisma.staffMember.update({ where: { discordId: "gone" }, data: { status: "REMOVED" } });
    await join("ns", "admin", 50);
    await setNotSlot(boss, "ns", true, "בצבא");
    await addRankHold(boss, "ns", "x", null);
    const ns = await prisma.staffMember.findUniqueOrThrow({ where: { discordId: "ns" } });
    await prisma.warning.create({ data: { staffId: ns.id, reason: "r", issuedBy: "boss" } });
    await prisma.warning.create({ data: { staffId: ns.id, reason: "old", issuedBy: "boss", active: false } });

    const d = await listData("current", NOW);
    expect(d.members.map((m) => m.discordId).sort()).toEqual(["h", "ns"]);
    const h = d.members.find((m) => m.discordId === "h")!;
    expect(h).toMatchObject({ niceName: "name-h", rankKey: "helper", rankName: "הלפר", daysInRank: 25, daysInTeam: 100, notSlot: false, onLeave: false, rankHold: false, activeWarnings: 0, promo: { ok: true, to: "moderator", toName: "מודרייטור" } });
    expect(d.members.find((m) => m.discordId === "ns")).toMatchObject({ notSlot: true, notSlotReason: "בצבא", rankHold: true, activeWarnings: 1, promo: { ok: false, reason: "לא סלוט" } });
    expect(d.ranks.map((r) => r.key)).toEqual(["senior_admin", "admin", "moderator", "helper"]);
  });

  it("this week and last week: the numbers of that week, or nothing when there is no row", async () => {
    await join("h", "helper", 60);
    await join("m", "moderator", 60);
    await week("h", WEEK, { tickets: 12 });
    await week("h", weekAgo(1), { tickets: 43, reports: 2 });

    const cur = await listData("current", NOW);
    expect(+cur.weekStart!).toBe(+WEEK);
    expect(cur.members.find((x) => x.discordId === "h")!.work).toEqual({ reports: 0, tickets: 12, minReports: 0, minTickets: 30, weeks: 1, passedWeeks: 0, onLeave: false });
    expect(cur.members.find((x) => x.discordId === "m")!.work).toBeNull();

    const last = await listData("last", NOW);
    expect(+last.weekStart!).toBe(+weekAgo(1));
    expect(last.members.find((x) => x.discordId === "h")!.work).toEqual({ reports: 2, tickets: 43, minReports: 0, minTickets: 30, weeks: 1, passedWeeks: 1, onLeave: false });
  });

  it("all the time in the rank: closed weeks since the rank, without leave weeks and the running week", async () => {
    await join("h", "helper", 20);
    await week("h", WEEK, { tickets: 99 });
    await week("h", weekAgo(1), { tickets: 40 });
    await week("h", weekAgo(2), { tickets: 10 });
    await week("h", weekAgo(3), { tickets: 5, onLeave: true });
    await week("h", weekAgo(5), { tickets: 70 }); // לפני הדרגה

    const d = await listData("rank", NOW);
    expect(d.weekStart).toBeNull();
    expect(d.members[0]!.work).toEqual({ reports: 0, tickets: 50, minReports: 0, minTickets: 60, weeks: 2, passedWeeks: 1, onLeave: false });
  });

  it("a week in an older rank doesn't count for the current rank", async () => {
    await join("m", "moderator", 20);
    await week("m", weekAgo(1), { reports: 70 });
    await week("m", weekAgo(2), { tickets: 30, rankKey: "helper" });
    const d = await listData("rank", NOW);
    expect(d.members[0]!.work).toMatchObject({ reports: 70, tickets: 0, weeks: 1, passedWeeks: 1 });
  });

  it("sits: watched as a helper and took as a taker, by week or since the rank", async () => {
    await join("h", "helper", 20);
    await join("a", "admin", 100);
    const sit = (weekStart: Date, sits: number, daysAgo: number, hidden = false) => prisma.sitWatch.create({
      data: { takerId: "a", takerRank: "admin", helperId: "h", helperRank: "helper", sits, opinion: "x", weekStart, createdAt: new Date(+NOW - daysAgo * DAY), hiddenAt: hidden ? NOW : null },
    });
    await sit(WEEK, 5, 0);
    await sit(WEEK, 7, 0, true);
    await sit(weekAgo(1), 10, 7);
    await sit(weekAgo(4), 3, 30); // לפני הדרגה של ההלפר

    const cur = await listData("current", NOW);
    expect(cur.members.find((m) => m.discordId === "h")!.sits).toEqual({ watched: 5, took: 0 });
    expect(cur.members.find((m) => m.discordId === "a")!.sits).toEqual({ watched: 0, took: 5 });
    expect((await listData("last", NOW)).members.find((m) => m.discordId === "a")!.sits).toEqual({ watched: 0, took: 10 });
    const rank = await listData("rank", NOW);
    expect(rank.members.find((m) => m.discordId === "h")!.sits).toEqual({ watched: 15, took: 0 });
    expect(rank.members.find((m) => m.discordId === "a")!.sits).toEqual({ watched: 0, took: 18 });
  });
});

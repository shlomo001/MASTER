import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addStaff, evaluateActivity, getActivityPeriod, importBlockedByLiveRead, looksLikeReset, periodLabel, promotionActivityCheck, recordLiveTable,
  seedRanks, updateRank, updateSettings, type Actor, type LeaderboardRow,
} from "../src/index.js";

const sys: Actor = { id: "system", source: "SYSTEM" };
const ID = "100000000000000001";
const OTHER = "100000000000000002";
const THIRD = "100000000000000003";
const row = (discordId: string, reports: number, tickets = 0): LeaderboardRow => ({ discordId, place: 1, reports, questions: 0, tickets });
const all = (r: number) => [row(ID, r), row(OTHER, r), row(THIRD, r)];
const tick = (t: number) => [row(ID, 0, t), row(OTHER, 0, t), row(THIRD, 0, t)];
const person = () => prisma.staffMember.findUniqueOrThrow({ where: { discordId: ID } });

// שבת בלילה בישראל: 7.11.2026 23:30 = 21:30 UTC
const MON = new Date("2026-11-02T10:00:00Z");
const THU = new Date("2026-11-05T10:00:00Z");
const SAT_NIGHT = new Date("2026-11-07T21:30:00Z");
const LATER = new Date("2026-11-07T21:40:00Z");
const NEXT_MON = new Date("2026-11-09T10:00:00Z");

async function reset() {
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.activitySnapshot.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}

beforeEach(async () => {
  await reset();
  await updateRank(sys, "helper", { minReports: 10, minTickets: 0 });
  for (const id of [ID, OTHER, THIRD]) await addStaff(sys, { discordId: id, niceName: id.slice(-1), rankKey: "helper" });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

/** שתי הטבלאות באותה קריאה, כמו בקריאה מהבוט */
const read = async (reports: number, tickets: number, at: Date) => {
  const r = await recordLiveTable(sys, { kind: "REPORTS", rows: all(reports), updatedAt: at, messageId: "r" });
  const t = await recordLiveTable(sys, { kind: "TICKETS", rows: tick(tickets), updatedAt: at, messageId: "t" });
  return { r, t };
};

describe("looksLikeReset", () => {
  it("most people went down: a reset", () => {
    expect(looksLikeReset("REPORTS", all(9), all(1))).toBe(true);
  });
  it("people missing from the new table count as down", () => {
    expect(looksLikeReset("REPORTS", all(9), [row(ID, 1)])).toBe(true);
  });
  it("numbers going up is not a reset", () => {
    expect(looksLikeReset("REPORTS", all(5), all(6))).toBe(false);
  });
  it("one correction is not a reset", () => {
    expect(looksLikeReset("REPORTS", all(5), [row(ID, 4), row(OTHER, 6), row(THIRD, 6)])).toBe(false);
  });
  it("too few people to tell", () => {
    expect(looksLikeReset("REPORTS", [row(ID, 5)], [row(ID, 1)])).toBe(false);
  });
  it("reads tickets for the tickets table", () => {
    expect(looksLikeReset("TICKETS", tick(9), tick(1))).toBe(true);
    expect(looksLikeReset("TICKETS", all(9), all(1))).toBe(false);
  });
});

describe("periodLabel", () => {
  it("Saturday night and Sunday belong to that Sunday, so history stays aligned", () => {
    const sunday = "2026-11-07T22:00:00.000Z";
    expect(periodLabel(SAT_NIGHT, new Date("2026-11-01T00:00:00Z")).toISOString()).toBe(sunday);
    expect(periodLabel(new Date("2026-11-08T08:00:00Z"), new Date("2026-11-01T00:00:00Z")).toISOString()).toBe(sunday);
  });
  it("a reset in the middle of the week keeps its own date", () => {
    const wed = new Date("2026-11-04T12:00:00Z");
    expect(periodLabel(wed, new Date("2026-11-01T00:00:00Z"))).toEqual(wed);
  });
  it("never reuses the running period's label", () => {
    const sunday = new Date("2026-11-07T22:00:00.000Z");
    expect(periodLabel(SAT_NIGHT, sunday)).toEqual(SAT_NIGHT);
  });
});

describe("saving the tables", () => {
  it("an edited message updates the same table, without adding rows", async () => {
    await read(3, 1, MON);
    await read(7, 2, THU);
    expect(await prisma.activitySnapshot.count({ where: { kind: "REPORTS" } })).toBe(1);
    const snap = await prisma.activitySnapshot.findFirst({ where: { kind: "REPORTS" }, include: { entries: true } });
    expect(snap?.sourceUpdatedAt).toEqual(THU);
    expect(snap?.entries.map((e) => e.reports)).toEqual([7, 7, 7]);
  });

  it("the same time on the table writes nothing", async () => {
    await read(3, 1, MON);
    const { r } = await read(99, 1, MON);
    expect(r.changed).toBe(false);
    expect((await prisma.activityEntry.findFirst({ where: { discordId: ID, snapshot: { kind: "REPORTS" } } }))?.reports).toBe(3);
  });

  it("someone who dropped off the table keeps their last number", async () => {
    await recordLiveTable(sys, { kind: "REPORTS", rows: all(3), updatedAt: MON, messageId: "r" });
    await recordLiveTable(sys, { kind: "REPORTS", rows: [row(ID, 4), row(OTHER, 4)], updatedAt: THU, messageId: "r" });
    expect(await prisma.activityEntry.count()).toBe(3);
  });

  it("a new message with the same numbers is the same period", async () => {
    await read(5, 1, MON);
    const before = await getActivityPeriod();
    await recordLiveTable(sys, { kind: "REPORTS", rows: all(6), updatedAt: THU, messageId: "r2" });
    expect(await getActivityPeriod()).toEqual(before);
  });
});

describe("a week runs from reset to reset", () => {
  const evaluate = async () => {
    const p = (await getActivityPeriod())!;
    if (p.pending) return;
    await evaluateActivity(sys, { update: true, keepStatus: true, period: { weekStart: new Date(p.weekStart), start: new Date(p.start) } });
  };

  it("the percent changes on each read, the status does not", async () => {
    const before = await person();
    await read(3, 0, MON);
    await evaluate();
    const after = await person();
    expect(after.activityPct).toBe(30);
    expect(after.activity).toBe(before.activity);
  });

  it("the read does not flood the log", async () => {
    await read(3, 0, MON);
    await evaluate();
    expect(await prisma.auditLog.count({ where: { action: "activity.evaluate" } })).toBe(0);
  });

  it("the status is set from the numbers before the reset, not after", async () => {
    await read(10, 0, THU);
    await evaluate();
    await prisma.staffMember.update({ where: { discordId: ID }, data: { activity: "INACTIVE" } });

    const { r, t } = await read(0, 0, SAT_NIGHT);
    expect(r.reset).toBe(true);
    expect(t.closed).toBe(false); // הטיקטים היו אפס: אין ממה לרדת, והתקופה ממתינה לאיפוס שלהם
    expect((await person()).activity).toBe("INACTIVE");
  });

  it("only one table reset: nothing closes, and the numbers stay frozen", async () => {
    await read(10, 9, THU);
    await evaluate();
    await prisma.staffMember.update({ where: { discordId: ID }, data: { activity: "INACTIVE" } });

    const r = await recordLiveTable(sys, { kind: "REPORTS", rows: all(0), updatedAt: SAT_NIGHT, messageId: "r" });
    expect(r).toMatchObject({ reset: true, closed: false });
    expect((await getActivityPeriod())?.pending?.kind).toBe("REPORTS");
    await evaluate(); // ממתין: לא מחושב
    expect((await person()).activity).toBe("INACTIVE");
    expect((await person()).activityPct).toBe(100);
  });

  it("both reset: the old week closes with its real result, and a new one starts", async () => {
    await read(10, 9, THU);
    await evaluate();
    await prisma.staffMember.update({ where: { discordId: ID }, data: { activity: "INACTIVE" } });
    const oldWeek = (await getActivityPeriod())!.weekStart;

    await recordLiveTable(sys, { kind: "REPORTS", rows: all(0), updatedAt: SAT_NIGHT, messageId: "r" });
    const t = await recordLiveTable(sys, { kind: "TICKETS", rows: tick(0), updatedAt: LATER, messageId: "t" });
    expect(t).toMatchObject({ reset: true, closed: true });
    expect((await person()).activity).toBe("ACTIVE");

    const p = (await getActivityPeriod())!;
    expect(p.pending).toBeNull();
    expect(p.start).toBe(SAT_NIGHT.toISOString());
    expect(p.weekStart).not.toBe(oldWeek);

    await read(2, 1, NEXT_MON);
    await evaluate();
    const weeks = await prisma.activityWeek.findMany({ where: { staff: { discordId: ID } }, orderBy: { weekStart: "asc" } });
    expect(weeks.map((w) => w.reports)).toEqual([10, 2]);
    expect((await person()).activity).toBe("ACTIVE");
    expect((await person()).activityPct).toBe(20);
  });

  it("a new message at the reset: the final numbers come from the old one", async () => {
    await read(4, 9, THU);
    await evaluate();
    await recordLiveTable(sys, {
      kind: "REPORTS", rows: all(0), updatedAt: SAT_NIGHT, messageId: "r2",
      final: { rows: all(10), updatedAt: new Date(+SAT_NIGHT - 60_000), messageId: "r" },
    });
    await recordLiveTable(sys, { kind: "TICKETS", rows: tick(0), updatedAt: LATER, messageId: "t" });
    expect((await person()).activity).toBe("ACTIVE");
    const week = await prisma.activityWeek.findFirstOrThrow({ where: { staff: { discordId: ID } } });
    expect(week.reports).toBe(10);
  });

  it("a promotion check ignores the week that just started", async () => {
    await updateSettings({ activitySource: { enabled: true, dryRun: false, reportsChannelId: "r", ticketsChannelId: "t", reportsAuthorId: "a", ticketsAuthorId: "b" }, promoActiveWeeks: 1 });
    await read(10, 9, THU);
    await evaluate();
    await read(0, 0, SAT_NIGHT);
    await evaluate();
    await read(1, 0, NEXT_MON);
    await evaluate();
    expect((await promotionActivityCheck(ID)).ok).toBe(true);
  });
});

describe("manual import", () => {
  it("blocked only while the automatic read writes", async () => {
    expect(await importBlockedByLiveRead()).toBe(false);
    const base = { reportsChannelId: "r", ticketsChannelId: "t", reportsAuthorId: "a", ticketsAuthorId: "b" };
    await updateSettings({ activitySource: { ...base, enabled: true, dryRun: true } });
    expect(await importBlockedByLiveRead()).toBe(false);
    await updateSettings({ activitySource: { ...base, enabled: true, dryRun: false } });
    expect(await importBlockedByLiveRead()).toBe(true);
  });
});

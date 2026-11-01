import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, closeActivityWeek, evaluateActivity, saveLiveSnapshot, seedRanks, startOfIsraelWeek, updateRank, type Actor } from "../src/index.js";

const sys: Actor = { id: "system", source: "SYSTEM" };
const ID = "100000000000000001";
const row = (reports: number, tickets = 0) => ({ discordId: ID, place: 1, reports, questions: 0, tickets });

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
  await addStaff(sys, { discordId: ID, niceName: "A", rankKey: "helper" });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

const MON = new Date("2026-11-02T10:00:00Z");
const TUE = new Date("2026-11-03T10:00:00Z");
const NEXT_SUN = new Date("2026-11-08T10:00:00Z");

describe("saveLiveSnapshot", () => {
  it("an edited message updates the same table, without adding rows", async () => {
    await saveLiveSnapshot(sys, "REPORTS", [row(3)], MON, "m1");
    const r = await saveLiveSnapshot(sys, "REPORTS", [row(7)], TUE, "m1");
    expect(r.changed).toBe(true);
    expect(await prisma.activitySnapshot.count()).toBe(1);
    const snap = await prisma.activitySnapshot.findFirst({ include: { entries: true } });
    expect(snap?.sourceUpdatedAt).toEqual(TUE);
    expect(snap?.entries.map((e) => e.reports)).toEqual([7]);
  });

  it("the same time on the table writes nothing", async () => {
    await saveLiveSnapshot(sys, "REPORTS", [row(3)], MON, "m1");
    const r = await saveLiveSnapshot(sys, "REPORTS", [row(99)], MON, "m1");
    expect(r.changed).toBe(false);
    expect((await prisma.activityEntry.findFirst())?.reports).toBe(3);
  });

  it("a new week on the same message keeps last week's table", async () => {
    await saveLiveSnapshot(sys, "REPORTS", [row(8)], TUE, "m1");
    await saveLiveSnapshot(sys, "REPORTS", [row(1)], NEXT_SUN, "m1");
    const snaps = await prisma.activitySnapshot.findMany({ include: { entries: true }, orderBy: { sourceUpdatedAt: "asc" } });
    expect(snaps.map((s) => s.entries[0]?.reports)).toEqual([8, 1]);
  });

  it("someone who dropped off the table keeps their last number", async () => {
    await saveLiveSnapshot(sys, "REPORTS", [row(3), { ...row(5), discordId: "200000000000000002" }], MON, "m1");
    await saveLiveSnapshot(sys, "REPORTS", [row(4)], TUE, "m1");
    expect(await prisma.activityEntry.count()).toBe(2);
  });
});

describe("hourly update and week close", () => {
  const both = async (reports: number, at: Date) => {
    await saveLiveSnapshot(sys, "REPORTS", [row(reports)], at, "r");
    await saveLiveSnapshot(sys, "TICKETS", [row(0)], at, "t");
  };

  it("the percent changes every hour, the status does not", async () => {
    await both(3, MON);
    const before = await prisma.staffMember.findUnique({ where: { discordId: ID } });
    await evaluateActivity(sys, { update: true, keepStatus: true });
    const after = await prisma.staffMember.findUnique({ where: { discordId: ID } });
    expect(after?.activityPct).toBe(30);
    expect(after?.activity).toBe(before?.activity);
  });

  it("the hourly update does not flood the log", async () => {
    await both(3, MON);
    await evaluateActivity(sys, { update: true, keepStatus: true });
    expect(await prisma.auditLog.count({ where: { action: "activity.evaluate" } })).toBe(0);
  });

  it("the status is set from the closed week, once", async () => {
    await both(3, TUE);
    await evaluateActivity(sys, { update: true, keepStatus: true });
    await both(10, NEXT_SUN);
    await evaluateActivity(sys, { update: true, keepStatus: true });

    expect(await closeActivityWeek(startOfIsraelWeek(TUE))).toBe(true);
    expect((await prisma.staffMember.findUnique({ where: { discordId: ID } }))?.activity).toBe("INACTIVE");

    await prisma.staffMember.update({ where: { discordId: ID }, data: { activity: "ACTIVE" } });
    expect(await closeActivityWeek(startOfIsraelWeek(TUE))).toBe(false);
    expect((await prisma.staffMember.findUnique({ where: { discordId: ID } }))?.activity).toBe("ACTIVE");
  });

  it("a removed member is left alone", async () => {
    await both(3, TUE);
    await evaluateActivity(sys, { update: true, keepStatus: true });
    await prisma.staffMember.update({ where: { discordId: ID }, data: { status: "REMOVED", activity: "ACTIVE" } });
    await closeActivityWeek(startOfIsraelWeek(TUE));
    expect((await prisma.staffMember.findUnique({ where: { discordId: ID } }))?.activity).toBe("ACTIVE");
  });
});

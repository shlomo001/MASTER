import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { addLeave, addStaff, evaluateActivity, missingMinimum, saveSnapshot, seedRanks, setNotSlot, type Actor } from "../src/index.js";

const boss: Actor = { id: "boss", source: "SYSTEM" };
const at = (d: string) => new Date(d);

async function reset() {
  await prisma.activitySnapshot.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.rankConfig.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

async function team() {
  await addStaff(boss, { discordId: "h1", niceName: "Helper OK", rankKey: "helper" });
  await addStaff(boss, { discordId: "h2", niceName: "Helper Low", rankKey: "helper" });
  await addStaff(boss, { discordId: "m1", niceName: "Mod", rankKey: "moderator" });
  await addStaff(boss, { discordId: "a1", niceName: "Admin Missing", rankKey: "admin" });
}

describe("evaluateActivity", () => {
  it("needs both tables", async () => {
    await team();
    await saveSnapshot(boss, "REPORTS", [{ place: 1, discordId: "m1", reports: 60, questions: 1 }], at("2026-10-13T19:00:00Z"), "msg-r");
    const ev = await evaluateActivity(boss, { update: true });
    expect(ev.error).toMatch(/טיקטים/);
  });

  it("refuses tables from different weeks", async () => {
    await team();
    await saveSnapshot(boss, "REPORTS", [{ place: 1, discordId: "m1", reports: 60 }], at("2026-10-13T19:00:00Z"), "msg-r");
    await saveSnapshot(boss, "TICKETS", [{ place: 1, discordId: "m1", tickets: 25 }], at("2026-10-05T10:00:00Z"), "msg-t");
    const ev = await evaluateActivity(boss, { update: true });
    expect(ev.error).toMatch(/שבועות שונים/);
    expect((await prisma.staffMember.findUnique({ where: { discordId: "m1" } }))?.activityPct).toBeNull();
  });

  it("computes, updates activity, missing members count as 0, excludes not-slot and leave", async () => {
    await team();
    await addStaff(boss, { discordId: "c1", niceName: "CMT", rankKey: "admin" });
    await setNotSlot(boss, "c1", true, "צוות ניהול פשע");
    await addStaff(boss, { discordId: "l1", niceName: "OnLeave", rankKey: "helper" });
    // יום היעדרות אחד בתוך שבוע הטבלאות (6.10-13.10)
    await addLeave(boss, "l1", at("2026-10-10T00:00:00Z"), at("2026-10-10T20:00:00Z"));

    await saveSnapshot(boss, "REPORTS", [
      { place: 1, discordId: "m1", reports: 60, questions: 3 },
      { place: 2, discordId: "x-not-staff", reports: 10, questions: 0 },
    ], at("2026-10-13T19:00:00Z"), "msg-r");
    await saveSnapshot(boss, "TICKETS", [
      { place: 1, discordId: "h1", tickets: 45 },
      { place: 2, discordId: "m1", tickets: 18 },
      { place: 3, discordId: "h2", tickets: 2 },
    ], at("2026-10-13T08:00:00Z"), "msg-t");

    const ev = await evaluateActivity(boss, { update: true });
    expect(ev.error).toBeNull();
    const by = Object.fromEntries(ev.results.map((r) => [r.discordId, r]));
    expect(by.h1).toMatchObject({ pct: 100, status: "ACTIVE", tickets: 45 });
    expect(by.h2).toMatchObject({ pct: 6, status: "INACTIVE" });
    // מודרייטור לא מחויב בטיקטים: 60/60 R = 100%
    expect(by.m1).toMatchObject({ pct: 100, status: "ACTIVE", reports: 60, questions: 3, tickets: 18 });
    expect(by.a1).toMatchObject({ pct: 0, status: "INACTIVE", reports: 0, tickets: 0 });
    expect(by.c1).toBeUndefined();
    expect(by.l1).toMatchObject({ onLeave: true, status: "ACTIVE" });
    expect(ev.skipped.map((s) => s.discordId)).toEqual(["c1"]);
    // ממוין מהנמוך לגבוה
    expect(ev.results.map((r) => r.pct)).toEqual([...ev.results.map((r) => r.pct)].sort((a, b) => a - b));

    const m1 = await prisma.staffMember.findUnique({ where: { discordId: "m1" } });
    expect(m1).toMatchObject({ activity: "ACTIVE", activityPct: 100 });
    expect(await prisma.staffMember.findUnique({ where: { discordId: "l1" } })).toMatchObject({ activity: "ACTIVE", activityPct: null });

    const missing = await missingMinimum(boss);
    expect(missing.results.map((r) => r.discordId).sort()).toEqual(["a1", "h2"]);
  });

  it("leave outside the table week does not count", async () => {
    await addStaff(boss, { discordId: "before", niceName: "B", rankKey: "helper" });
    await addStaff(boss, { discordId: "after", niceName: "A", rankKey: "helper" });
    await addLeave(boss, "before", at("2026-10-01T00:00:00Z"), at("2026-10-05T00:00:00Z"));
    await addLeave(boss, "after", at("2026-10-20T00:00:00Z"), at("2026-10-25T00:00:00Z"));
    await saveSnapshot(boss, "REPORTS", [{ place: 1, discordId: "x", reports: 1 }], at("2026-10-13T19:00:00Z"), "r");
    await saveSnapshot(boss, "TICKETS", [{ place: 1, discordId: "x", tickets: 1 }], at("2026-10-13T08:00:00Z"), "t");
    const ev = await evaluateActivity(boss, { update: false });
    for (const r of ev.results) { expect(r.onLeave).toBeFalsy(); expect(r.status).toBe("INACTIVE"); }
    expect(ev.results).toHaveLength(2);
  });

  it("rank without minimums is skipped, not counted as active", async () => {
    await prisma.rankConfig.update({ where: { key: "helper" }, data: { minReports: 0, minTickets: 0 } });
    await addStaff(boss, { discordId: "h1", niceName: "H", rankKey: "helper" });
    await saveSnapshot(boss, "REPORTS", [{ place: 1, discordId: "x", reports: 1 }], at("2026-10-13T19:00:00Z"), "r");
    await saveSnapshot(boss, "TICKETS", [{ place: 1, discordId: "x", tickets: 1 }], at("2026-10-13T08:00:00Z"), "t");
    const ev = await evaluateActivity(boss, { update: true });
    expect(ev.results).toHaveLength(0);
    expect(ev.skipped[0]?.why).toMatch(/מינימום/);
  });

  it("same message saved once", async () => {
    const a = await saveSnapshot(boss, "TICKETS", [{ place: 1, discordId: "h1", tickets: 1 }], at("2026-10-13T08:00:00Z"), "dup");
    const b = await saveSnapshot(boss, "TICKETS", [{ place: 1, discordId: "h1", tickets: 1 }], at("2026-10-13T08:00:00Z"), "dup");
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    expect(await prisma.activitySnapshot.count()).toBe(1);
  });
});

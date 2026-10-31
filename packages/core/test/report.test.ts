import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { addLeave, addRankHold, addStaff, buildWeeklyReport, evaluateActivity, saveSnapshot, seedRanks, type Actor } from "../src/index.js";

/** הדוח השבועי: לדיסקורד הטקסט כמו תמיד, ולאתר נתונים מובנים לכל שדה (key, count, items). */
const boss: Actor = { id: "system", source: "SYSTEM" };
const DAY = 86_400_000;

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

describe("weekly report", () => {
  it("adds structured data for the website and keeps the Discord text as before", async () => {
    const now = new Date();
    await addStaff(boss, { discordId: "h1", niceName: "Helper OK", rankKey: "helper" });
    await addStaff(boss, { discordId: "h2", niceName: "Helper Low", rankKey: "helper" });
    await addStaff(boss, { discordId: "a1", niceName: "Admin Zero", rankKey: "admin" });
    await addStaff(boss, { discordId: "l1", niceName: "On Leave", rankKey: "helper" });
    const leaveEnd = new Date(+now + 3 * DAY);
    await addLeave(boss, "l1", new Date(+now - 2 * DAY), leaveEnd);
    const holdEnd = new Date(+now + 5 * DAY);
    await addRankHold(boss, "h1", "בדיקה", holdEnd);
    await saveSnapshot(boss, "REPORTS", [{ place: 1, discordId: "x", reports: 1 }], new Date(+now - DAY), "msg-r");
    await saveSnapshot(boss, "TICKETS", [
      { place: 1, discordId: "h1", tickets: 45 },
      { place: 2, discordId: "h2", tickets: 2 },
    ], new Date(+now - DAY), "msg-t");
    await evaluateActivity(boss, { update: true });

    const n = await buildWeeklyReport(now);
    const f = Object.fromEntries(n.fields!.map((x) => [x.key, x]));
    expect(n.fields!.map((x) => x.key)).toEqual(["inactive", "below", "joined", "expired", "leave", "promo", "holds", "blacklist"]);

    // לדיסקורד: אותו טקסט כמו קודם
    expect(f.inactive!.value).toBe("<@a1>, <@h2>");
    expect(f.below!.value).toBe("<@a1> 0%, <@h2> 6%");
    expect(f.below!.name).toBe("📉 לא עברו את המינימום (2)");

    // לאתר: מי, כמה, ואחוז לכל מי שיש לו השבוע (בהיעדרות: בלי אחוז)
    expect(f.inactive).toMatchObject({ count: 2, items: [{ id: "a1", pct: 0 }, { id: "h2", pct: 6 }] });
    expect(f.below).toMatchObject({ count: 2, items: [{ id: "a1", pct: 0 }, { id: "h2", pct: 6 }] });
    expect(f.joined!.count).toBe(4);
    expect(f.joined!.items!.find((i: { id: string }) => i.id === "h1")).toEqual({ id: "h1", pct: 100 });
    expect(f.leave!.items).toEqual([{ id: "l1", until: leaveEnd.toISOString() }]);
    expect(f.holds!.items).toEqual([{ id: "h1", pct: 100, until: holdEnd.toISOString() }]);
    expect(f.expired).toMatchObject({ count: 0, items: [] });
    expect(f.blacklist).toMatchObject({ count: 0 });
    expect(f.blacklist!.items).toBeUndefined();
  });

  it("without valid activity tables: the message stays, no items for below", async () => {
    await addStaff(boss, { discordId: "h1", niceName: "H", rankKey: "helper" });
    const n = await buildWeeklyReport();
    const below = n.fields!.find((x) => x.key === "below")!;
    expect(below.value).toMatch(/חסרה טבלת/);
    expect(below.items).toBeUndefined();
    expect(n.fields!.find((x) => x.key === "joined")!.items).toEqual([{ id: "h1" }]);
  });
});

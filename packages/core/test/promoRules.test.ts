import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, DEFAULT_RANKS, eligibleForPromotion, rankTimeline, seedRanks, setActivity, type Actor } from "../src/index.js";

/**
 * נוהל הקידומים של ההנהלה: הלפר 3 שבועות, מודרייטור חודש, אדמין חודש וחצי.
 * קידום לאדמין ראשי רק באישור הנהלת קהילה ומעלה, וקידום מוקדם רק באישור חריג. הבוט מציג, לא חוסם.
 */
const boss: Actor = { id: "boss", source: "DISCORD" };
const DAY = 86_400_000;
const join = async (discordId: string, rankKey: string, daysInRank: number) => {
  const since = new Date(Date.now() - daysInRank * DAY - 60_000);
  await addStaff(boss, { discordId, niceName: discordId, rankKey, joinedAt: since, rankSince: since });
  await setActivity(boss, discordId, "ACTIVE");
};

async function reset() {
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("promotion rules", () => {
  it("minimum days: helper 21, moderator 30, admin 45 (also for a fresh install)", async () => {
    const days = Object.fromEntries((await prisma.rankConfig.findMany()).map((r) => [r.key, r.minDaysForPromo]));
    expect(days).toMatchObject({ helper: 21, moderator: 30, admin: 45 });
    expect(DEFAULT_RANKS.find((r) => r.key === "helper")?.minDaysForPromo).toBe(21);
    expect(DEFAULT_RANKS.find((r) => r.key === "admin")?.minDaysForPromo).toBe(45);
  });

  it("eligible only after the minimum; going up to senior admin carries the approval note", async () => {
    await join("h20", "helper", 20);
    await join("h21", "helper", 21);
    await join("a45", "admin", 45);
    const list = await eligibleForPromotion();
    expect(list.map((c) => c.discordId).sort()).toEqual(["a45", "h21"]);
    expect(list.find((c) => c.discordId === "a45")?.note).toBe("דורש אישור של הנהלת קהילה ומעלה");
    expect(list.find((c) => c.discordId === "h21")?.note).toBeNull();
  });

  it("rank tracking shows the notes without turning them into blockers", async () => {
    await join("a10", "admin", 10);
    const early = (await rankTimeline("a10")).promo;
    expect(early).toMatchObject({ minDays: 45, daysLeft: 35, note: "דורש אישור של הנהלת קהילה ומעלה", blockers: [] });
    expect(early.earlyNote).toContain("אישור חריג");

    await join("a50", "admin", 50);
    const ready = (await rankTimeline("a50")).promo;
    expect(ready).toMatchObject({ daysLeft: 0, earlyNote: null, blockers: [] });
  });
});

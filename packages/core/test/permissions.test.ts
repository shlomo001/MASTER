import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, assertCanActOn, removeStaff, seedRanks, type Actor } from "../src/index.js";

/**
 * הכלל "אין פעולה על דרגה שווה או גבוהה" חל רק על מי שבצוות עכשיו.
 * מנהל שפעם קיבל (בטעות) רול דרגה והוסר, לא נשאר מוגבל לפי הדרגה הישנה.
 */
const sys: Actor = { id: "system", source: "SYSTEM" };
const MANAGER = "100000000000000090";
const HELPER = "100000000000000091";

async function reset() {
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  await addStaff(sys, { discordId: HELPER, niceName: "Helper", rankKey: "helper" });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("same-or-higher rank rule", () => {
  it("an active staff member can't act on an equal rank", async () => {
    await addStaff(sys, { discordId: MANAGER, niceName: "M", rankKey: "helper" });
    await expect(assertCanActOn({ id: MANAGER, source: "DISCORD" }, HELPER)).rejects.toThrow("דרגה שווה או גבוהה");
  });

  it("a manager who was removed from staff is not limited by the old rank", async () => {
    await addStaff(sys, { discordId: MANAGER, niceName: "M", rankKey: "helper" });
    await removeStaff(sys, MANAGER);
    await expect(assertCanActOn({ id: MANAGER, source: "DISCORD" }, HELPER)).resolves.toBeUndefined();
  });

  it("a manager who was never staff is not limited", async () => {
    await expect(assertCanActOn({ id: MANAGER, source: "WEB" }, HELPER)).resolves.toBeUndefined();
  });
});

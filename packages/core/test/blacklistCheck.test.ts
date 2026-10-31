import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, addToBlacklist, blacklistCheck, liftBlacklist, seedRanks, type Actor } from "../src/index.js";

const boss: Actor = { id: "boss", source: "SYSTEM" };
const DAY = 86_400_000;
const ID = "100000000000000001";

async function reset() {
  await prisma.blacklist.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("blacklistCheck", () => {
  it("never blocked", async () => {
    const r = await blacklistCheck(ID);
    expect(r).toMatchObject({ discordId: ID, active: null, history: [], staff: null, name: null });
  });

  it("blocked now: active entry with days left and saved name", async () => {
    await addToBlacklist(boss, ID, "רמאות", new Date(Date.now() + 10 * DAY), { name: "Cheater" });
    const r = await blacklistCheck(ID);
    expect(r.name).toBe("Cheater");
    expect(r.active).toMatchObject({ reason: "רמאות", by: "boss", daysLeft: 10, locked: false });
    expect(r.history).toHaveLength(1);
    expect(r.history[0]!.status).toBe("active");
  });

  it("forever block has no days left", async () => {
    await addToBlacklist(boss, ID, "x", null);
    expect((await blacklistCheck(ID)).active).toMatchObject({ expiresAt: null, daysLeft: null });
  });

  it("lifted and expired entries are history, not active", async () => {
    // חסימה ישנה שפגה
    await prisma.blacklist.create({ data: { discordId: ID, reason: "ישנה", by: "boss", createdAt: new Date(Date.now() - 60 * DAY), expiresAt: new Date(Date.now() - 30 * DAY) } });
    // חסימה שהורדה מוקדם
    await addToBlacklist(boss, ID, "שנייה", new Date(Date.now() + 30 * DAY));
    await liftBlacklist(boss, ID, "טעות");
    const r = await blacklistCheck(ID);
    expect(r.active).toBeNull();
    expect(r.history.map((h) => h.status)).toEqual(["lifted", "expired"]);
    expect(r.history[0]).toMatchObject({ reason: "שנייה", liftedBy: "boss", liftWhy: "טעות" });
  });

  it("staff member: staff details and name from staff", async () => {
    await addStaff(boss, { discordId: ID, niceName: "Kobi", rankKey: "admin" });
    const r = await blacklistCheck(ID);
    expect(r.staff).toMatchObject({ niceName: "Kobi", rankKey: "admin", status: "ACTIVE" });
    expect(r.name).toBe("Kobi");
  });
});

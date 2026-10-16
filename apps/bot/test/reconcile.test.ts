import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Guild } from "discord.js";
import { prisma } from "@ng/db";
import { addRankHold, addStaff, seedRanks, type Actor } from "@ng/core";
import { reconcileRank } from "../src/reconcile.js";

/**
 * סנכרון ידני: אם הדרגה שונתה בדיסקורד (למשל הורידו לו את הרול הגבוה והשאירו את הנמוך),
 * המסד מתעדכן לפי דיסקורד, במקום שהסנכרון יחזיר את הרול הישן.
 */
const sys: Actor = { id: "system", source: "SYSTEM" };
const ID = "100000000000000085";
const ROLE = { admin: "900000000000000021", moderator: "900000000000000022" };
let held: string[] = [];
const guild = {
  members: { fetch: async () => ({ id: ID, roles: { cache: new Map(held.map((r) => [r, {}])) } }) },
} as unknown as Guild;

async function reset() {
  for (const t of ["auditLog", "notificationLog", "rankHold", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  delete process.env.DRY_RUN;
  await prisma.rankConfig.update({ where: { key: "admin" }, data: { roleId: ROLE.admin } });
  await prisma.rankConfig.update({ where: { key: "moderator" }, data: { roleId: ROLE.moderator } });
  await addStaff(sys, { discordId: ID, niceName: "R", rankKey: "admin" });
});
afterAll(async () => {
  await prisma.rankConfig.updateMany({ data: { roleId: null } });
  await reset();
  await prisma.$disconnect();
});

const rankNow = async () => (await prisma.staffMember.findUnique({ where: { discordId: ID } }))?.rankKey;

describe("manual sync follows the rank in Discord", () => {
  it("higher role removed, lower role kept: the database is demoted", async () => {
    held = [ROLE.moderator];
    const note = await reconcileRank(guild, ID);
    expect(await rankNow()).toBe("moderator");
    expect(note).toContain("מודרייטור");
    expect(await prisma.rankHistory.count({ where: { toRank: "moderator" } })).toBe(1);
  });

  it("the role that matches the database is still there: nothing changes", async () => {
    held = [ROLE.admin, ROLE.moderator];
    expect(await reconcileRank(guild, ID)).toBeNull();
    expect(await rankNow()).toBe("admin");
  });

  it("no rank role at all: nothing changes here (not a removal from staff)", async () => {
    held = [];
    expect(await reconcileRank(guild, ID)).toBeNull();
    expect(await rankNow()).toBe("admin");
  });

  it("dry run: only says what would change", async () => {
    process.env.DRY_RUN = "true";
    held = [ROLE.moderator];
    expect(await reconcileRank(guild, ID)).toContain("[dry-run]");
    expect(await rankNow()).toBe("admin");
  });

  it("promotion found in Discord while the promotion is on hold: not applied, reported", async () => {
    await prisma.staffMember.update({ where: { discordId: ID }, data: { rankKey: "moderator" } });
    await addRankHold({ id: "boss", source: "DISCORD" }, ID, "x", null);
    held = [ROLE.admin];
    expect(await reconcileRank(guild, ID)).toContain("מעוכב");
    expect(await rankNow()).toBe("moderator");
  });
});

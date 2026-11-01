import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { addToBlacklist, liftBlacklist, seedRanks, type Actor } from "@ng/core";
import { routeHolds } from "../src/holds.js";

const boss: Actor = { id: "boss", source: "SYSTEM" };
const ID = "100000000000000011";
const GONE = "100000000000000099";

/** אינטראקציה מדומה של /blacklist check עם user_id */
function check(userId: string) {
  return {
    options: {
      getUser: () => null,
      getString: (n: string) => (n === "user_id" ? userId : null),
    },
    client: { users: { fetch: vi.fn(async (u: string) => (u === GONE ? Promise.reject(new Error("Unknown User")) : { id: u, username: "kobi", globalName: "Kobi" })) } },
  } as never;
}
const run = async (userId: string) => String(await routeHolds("blacklist.check", check(userId), boss, {} as never, {} as never));

async function reset() {
  await prisma.blacklist.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("/blacklist check", () => {
  it("not blocked", async () => {
    const t = await run(ID);
    expect(t).toContain("לא ברשימה השחורה");
    expect(t).not.toContain("חסימות קודמות");
  });

  it("blocked: number, reason, who blocked", async () => {
    const e = await addToBlacklist(boss, ID, "רמאות", null);
    const t = await run(ID);
    expect(t).toContain("**ברשימה השחורה**");
    expect(t).toContain(`#${e.number}`);
    expect(t).toContain("רמאות");
    expect(t).toContain("<@boss>");
  });

  it("past blocks are listed with how they ended", async () => {
    await addToBlacklist(boss, ID, "ישנה", null);
    await liftBlacklist(boss, ID, "טעות");
    const t = await run(ID);
    expect(t).toContain("לא ברשימה השחורה");
    expect(t).toContain("חסימות קודמות (1)");
    expect(t).toContain("הורד על ידי <@boss>: טעות");
  });

  it("unknown Discord user with no records: a clear warning", async () => {
    expect(await run(GONE)).toContain("אין בדיסקורד משתמש");
  });

  it("deleted account that was blocked: still shows the block", async () => {
    await addToBlacklist(boss, GONE, "ספאם", null, { name: "Spammer" });
    const t = await run(GONE);
    expect(t).toContain("Spammer");
    expect(t).toContain("**ברשימה השחורה**");
    expect(t).toContain("המשתמש לא נמצא בדיסקורד כרגע");
  });

  it("accepts a pasted mention", async () => {
    expect(await run(`<@${ID}>`)).toContain("לא ברשימה השחורה");
  });
});

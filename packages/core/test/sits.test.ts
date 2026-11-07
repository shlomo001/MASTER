import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addSitWatch, addStaff, currentSitWeek, describeAudit, getSettings, hideSitWatch, listSitWatches, memberSitHistory, routeAudit, routeMirror,
  saveActivityPeriod, seedRanks, setRank, sitWeek, sitWeeks, startOfIsraelWeek, syncMgmtMembers, updateSettings, type Actor,
} from "../src/index.js";

const sys: Actor = { id: "system", source: "SYSTEM" };
const U = {
  senior: "200000000000000001", admin: "200000000000000002", mod: "200000000000000003",
  helper: "200000000000000004", helper2: "200000000000000005", gone: "200000000000000006",
  mgmt: "200000000000000007", owner: "200000000000000008", stranger: "200000000000000009",
};
const as = (id: string): Actor => ({ id, source: "DISCORD" });
const watch = { helper: U.helper, sits: 12, opinion: "שאל שאלות טובות" };
const NOW = new Date("2026-11-11T12:00:00Z"); // רביעי

async function reset() {
  await prisma.sitWatch.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.mgmtMember.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}

beforeEach(async () => {
  await reset();
  for (const [id, rankKey] of [[U.senior, "senior_admin"], [U.admin, "admin"], [U.mod, "moderator"], [U.helper, "helper"], [U.helper2, "helper"], [U.gone, "helper"]] as const) {
    await addStaff(sys, { discordId: id, niceName: id.slice(-1), rankKey });
  }
  await prisma.staffMember.update({ where: { discordId: U.gone }, data: { status: "REMOVED" } });
  await syncMgmtMembers([{ discordId: U.mgmt, name: "mgmt", role: { id: "900000000000000099", name: "מנהל קהילה", position: 20 } }]);
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("who records a sit watch", () => {
  it("an admin, a senior admin, a management member and the owner can", async () => {
    await addSitWatch(as(U.admin), watch, { now: NOW });
    await addSitWatch(as(U.senior), watch, { now: NOW });
    await addSitWatch(as(U.mgmt), watch, { now: NOW });
    await addSitWatch(as(U.owner), watch, { owner: true, now: NOW });
    const rows = await prisma.sitWatch.findMany({ orderBy: { number: "asc" } });
    expect(rows.map((r) => [r.takerId, r.takerRank])).toEqual([
      [U.admin, "admin"], [U.senior, "senior_admin"], [U.mgmt, "mgmt"], [U.owner, "mgmt"],
    ]);
  });

  it("a helper, a moderator or someone outside the staff cannot", async () => {
    for (const who of [U.helper2, U.mod, U.stranger]) {
      await expect(addSitWatch(as(who), watch, { now: NOW })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(await prisma.sitWatch.count()).toBe(0);
  });
});

describe("who is taken", () => {
  it("only an active helper, found by ID or mention", async () => {
    const w = await addSitWatch(as(U.admin), { ...watch, helper: `<@${U.helper2}>` }, { now: NOW });
    expect(w).toMatchObject({ helperId: U.helper2, helperRank: "helper" });
  });

  it("not a moderator, a removed helper, someone outside the staff, or yourself", async () => {
    for (const helper of [U.mod, U.gone, U.stranger, U.admin, "דני"]) {
      await expect(addSitWatch(as(U.admin), { ...watch, helper }, { now: NOW })).rejects.toThrow();
    }
    expect(await prisma.sitWatch.count()).toBe(0);
  });
});

describe("the form", () => {
  it("sits must be a whole number from 1 to 100, and the opinion is required", async () => {
    for (const sits of [0, -1, 101, 2.5, Number.NaN]) {
      await expect(addSitWatch(as(U.admin), { ...watch, sits }, { now: NOW })).rejects.toThrow();
    }
    await expect(addSitWatch(as(U.admin), { ...watch, opinion: "   " }, { now: NOW })).rejects.toThrow();
    await expect(addSitWatch(as(U.admin), { ...watch, opinion: "א".repeat(1001) }, { now: NOW })).rejects.toThrow();
    expect(await prisma.sitWatch.count()).toBe(0);
  });

  it("the log line has the count but never the opinion", async () => {
    const w = await addSitWatch(as(U.admin), watch, { now: NOW });
    const row = await prisma.auditLog.findFirst({ where: { action: "sit.add" } });
    expect(row).toMatchObject({ actor: U.admin, target: U.helper });
    expect(JSON.stringify(row!.payload)).not.toContain("שאל שאלות");
    expect(describeAudit(row!, null, {})).toEqual({ title: `👀 צפייה בסיט #${w.number}`, fields: [{ name: "כמות סיטים", value: "12", inline: true }] });
  });

  it("goes to no log channel and not to the second server", () => {
    expect(routeAudit({ action: "sit.add", payload: {} }, {})).toBeNull();
    expect(routeAudit({ action: "sit.hide", payload: {} }, {})).toBeNull();
    expect(routeMirror({ action: "sit.add", payload: {} }, {})).toBeNull();
  });
});

describe("the week", () => {
  it("is the running reset-to-reset period when the tables are read live", async () => {
    await updateSettings({ activitySource: { ...(await getSettings()).activitySource, enabled: true, dryRun: false } });
    const weekStart = new Date("2026-11-08T22:00:00Z");
    await saveActivityPeriod({ start: "2026-11-08T21:30:00Z", weekStart: weekStart.toISOString(), pending: null });
    expect(await currentSitWeek(NOW)).toEqual(weekStart);
    expect((await addSitWatch(as(U.admin), watch, { now: NOW })).weekStart).toEqual(weekStart);
  });

  it("is the week from Sunday when the tables are not read live", async () => {
    await saveActivityPeriod({ start: "2026-01-01T00:00:00Z", weekStart: "2026-01-01T00:00:00Z", pending: null });
    expect(await currentSitWeek(NOW)).toEqual(startOfIsraelWeek(NOW));
  });

  it("keeps the rank of that day after a promotion", async () => {
    await addSitWatch(as(U.admin), watch, { now: NOW });
    await setRank(sys, U.helper, "moderator", undefined, { reason: "x", notes: "x", confirmInactive: true });
    await setRank(sys, U.admin, "senior_admin", undefined, { reason: "x", notes: "x", confirmInactive: true });
    expect(await prisma.sitWatch.findFirst()).toMatchObject({ helperRank: "helper", takerRank: "admin" });
  });
});

describe("the weekly summary", () => {
  it("counts sits per helper and per taker, by rank, with zeros for who did nothing", async () => {
    await addSitWatch(as(U.admin), { ...watch, sits: 10 }, { now: NOW });
    await addSitWatch(as(U.admin), { ...watch, helper: U.helper2, sits: 5 }, { now: NOW });
    await addSitWatch(as(U.mgmt), { ...watch, sits: 3 }, { now: NOW });
    const s = await sitWeek(startOfIsraelWeek(NOW));
    expect(s.helpers).toEqual([
      { discordId: U.helper, sits: 13, watches: 2 },
      { discordId: U.helper2, sits: 5, watches: 1 },
    ]);
    expect(s.takers).toEqual([
      { rankKey: "senior_admin", rows: [{ discordId: U.senior, sits: 0, watches: 0, helpers: 0 }] },
      { rankKey: "admin", rows: [{ discordId: U.admin, sits: 15, watches: 2, helpers: 2 }] },
      { rankKey: "mgmt", rows: [{ discordId: U.mgmt, sits: 3, watches: 1, helpers: 1 }] },
    ]);
  });

  it("a helper with no watches shows 0, and a removed one does not show", async () => {
    const s = await sitWeek(startOfIsraelWeek(NOW));
    expect(s.helpers).toEqual([
      { discordId: U.helper, sits: 0, watches: 0 },
      { discordId: U.helper2, sits: 0, watches: 0 },
    ]);
  });

  it("someone promoted since stays under the rank of that week, and not twice", async () => {
    await addSitWatch(as(U.admin), watch, { now: NOW });
    await setRank(sys, U.admin, "senior_admin", undefined, { reason: "x", notes: "x", confirmInactive: true });
    const s = await sitWeek(startOfIsraelWeek(NOW));
    expect(s.takers.find((g) => g.rankKey === "admin")!.rows).toEqual([{ discordId: U.admin, sits: 12, watches: 1, helpers: 1 }]);
    expect(s.takers.find((g) => g.rankKey === "senior_admin")!.rows.map((r) => r.discordId)).toEqual([U.senior]);
  });

  it("a hidden record is not counted or listed, and the row stays in the database", async () => {
    const w = await addSitWatch(as(U.admin), watch, { now: NOW });
    await hideSitWatch(as(U.mgmt), w.id);
    await hideSitWatch(as(U.mgmt), w.id);
    expect((await sitWeek(startOfIsraelWeek(NOW))).helpers[0]).toMatchObject({ sits: 0 });
    expect(await listSitWatches({ weekStart: startOfIsraelWeek(NOW) })).toEqual([]);
    expect(await prisma.sitWatch.findFirst()).toMatchObject({ hiddenBy: U.mgmt });
    expect(await prisma.auditLog.count({ where: { action: "sit.hide" } })).toBe(1);
  });

  it("hiding an unknown record is NOT_FOUND", async () => {
    await expect(hideSitWatch(as(U.mgmt), "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("weeks and history", () => {
  const LAST_WEEK = new Date(+NOW - 7 * 86_400_000);

  it("lists the weeks with records, newest first, always with the current one", async () => {
    await addSitWatch(as(U.admin), watch, { now: LAST_WEEK });
    expect(await sitWeeks(NOW)).toEqual([startOfIsraelWeek(NOW), startOfIsraelWeek(LAST_WEEK)]);
  });

  it("a member's weeks: how many they watched and how many they took", async () => {
    await addSitWatch(as(U.admin), { ...watch, sits: 4 }, { now: LAST_WEEK });
    await addSitWatch(as(U.admin), { ...watch, sits: 6 }, { now: NOW });
    expect(await memberSitHistory(U.helper)).toEqual([
      { weekStart: startOfIsraelWeek(LAST_WEEK), watched: 4, took: 0 },
      { weekStart: startOfIsraelWeek(NOW), watched: 6, took: 0 },
    ]);
    expect((await memberSitHistory(U.admin)).map((w) => w.took)).toEqual([4, 6]);
  });

  it("records can be listed by helper, newest first", async () => {
    await addSitWatch(as(U.admin), { ...watch, opinion: "ישן" }, { now: LAST_WEEK });
    await addSitWatch(as(U.admin), { ...watch, opinion: "חדש" }, { now: NOW });
    await addSitWatch(as(U.admin), { ...watch, helper: U.helper2 }, { now: NOW });
    expect((await listSitWatches({ helperId: U.helper })).map((w) => w.opinion)).toEqual(["חדש", "ישן"]);
  });
});

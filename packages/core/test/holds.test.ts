import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import {
  activeBlacklist, addRankHold, addStaff, addToBlacklist, eligibleForPromotion, endOfIsraelDay, expireBlacklist,
  expireRankHolds, liftBlacklist, liftRankHold, listBlacklist, listRankHolds, rankTimeline, resolveExpiry,
  noticeText, seedRanks, setActivity, setBlacklistLock, setRank, setRankHoldLock, type Actor, type DiscordGateway, type Notice,
} from "../src/index.js";

const boss: Actor = { id: "boss", source: "DISCORD" };
const DAY = 86_400_000;
const gw = (): DiscordGateway & { dms: string[] } => {
  const dms: string[] = [];
  return {
    dms,
    syncMember: vi.fn(async () => ({ notes: [] })),
    dm: vi.fn(async (_id: string, t: string | Notice) => { dms.push(noticeText(t)); return true; }),
    alert: vi.fn(async () => {}),
    report: vi.fn(async () => {}),
  };
};

async function reset() {
  await prisma.blacklist.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("resolveExpiry", () => {
  const now = new Date("2026-10-14T10:00:00Z");
  it("fixed durations", () => {
    expect(resolveExpiry({ duration: "week" }, now)).toEqual(new Date(+now + 7 * DAY));
    expect(resolveExpiry({ duration: "2weeks" }, now)).toEqual(new Date(+now + 14 * DAY));
    expect(resolveExpiry({ duration: "month" }, now)).toEqual(new Date(+now + 30 * DAY));
    expect(resolveExpiry({ duration: "3months" }, now)).toEqual(new Date(+now + 90 * DAY));
  });
  it("forever = null", () => expect(resolveExpiry({ duration: "forever" }, now)).toBeNull());
  it("custom days or until a date (end of that day in Israel)", () => {
    expect(resolveExpiry({ duration: "custom", days: 10 }, now)).toEqual(new Date(+now + 10 * DAY));
    const until = new Date("2026-11-01T12:00:00Z");
    expect(resolveExpiry({ duration: "custom", until }, now)).toEqual(endOfIsraelDay(until));
    // days / until גוברים גם בלי לבחור custom
    expect(resolveExpiry({ duration: "week", days: 3 }, now)).toEqual(new Date(+now + 3 * DAY));
  });
  it("custom without days or date, or a past date, is an error", () => {
    expect(() => resolveExpiry({ duration: "custom" }, now)).toThrow(/days|until/);
    expect(() => resolveExpiry({ duration: "custom", until: new Date("2026-10-01T12:00:00Z") }, now)).toThrow(/עבר/);
  });
});

describe("blacklist", () => {
  it("blocks joining the staff until lifted, keeps the record", async () => {
    await addToBlacklist(boss, "x", "התנהגות", resolveExpiry({ duration: "week" }));
    await expect(addStaff(boss, { discordId: "x", niceName: "X", rankKey: "helper" })).rejects.toThrow(/רשימה השחורה/);
    await liftBlacklist(boss, "x", "טעות");
    await expect(addStaff(boss, { discordId: "x", niceName: "X", rankKey: "helper" })).resolves.toBeTruthy();
    const row = await prisma.blacklist.findFirst({ where: { discordId: "x" } });
    expect(row).toMatchObject({ liftedBy: "boss", liftWhy: "טעות" });
    const actions = (await prisma.auditLog.findMany({ where: { target: "x" } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(["blacklist.add", "blacklist.lift"]));
  });

  it("blacklisting a staff member is recorded while still in staff, with the rank", async () => {
    await addStaff(boss, { discordId: "s1", niceName: "S", rankKey: "moderator" });
    const e = await addToBlacklist(boss, "s1", "בגידה", null);
    expect(e.staffRank).toBe("moderator");
    // עדיין בצוות ברגע החסימה. ההסרה וההעפה באות אחריה (בבוט)
    expect((await prisma.staffMember.findUnique({ where: { discordId: "s1" } }))?.status).toBe("ACTIVE");
    const log = await prisma.auditLog.findFirst({ where: { action: "blacklist.add", target: "s1" } });
    expect(log?.payload).toMatchObject({ rank: "moderator" });
    expect((await listBlacklist())[0]).toMatchObject({ discordId: "s1", staffRank: "moderator" });
  });

  it("someone outside the server is blocked by Discord ID and shown by the name saved at block time", async () => {
    const id = "123456789012345678";
    await addToBlacklist(boss, id, "ספאם", null, { name: "spammer99" });
    expect((await listBlacklist())[0]).toMatchObject({ discordId: id, name: "spammer99" });
    // גם בלי שם: מוצג לפי ה-ID
    await addToBlacklist(boss, "223456789012345678", "r", null);
    expect((await listBlacklist()).find((r) => r.discordId === "223456789012345678")?.name).toBeNull();
    // חבר צוות: השם מהמערכת גובר
    await addStaff(boss, { discordId: "s2", niceName: "Staffy", rankKey: "helper" });
    await addToBlacklist(boss, "s2", "r", null, { name: "discord-name" });
    expect((await listBlacklist()).find((r) => r.discordId === "s2")?.name).toBe("Staffy");
  });

  it("forever can be lifted too", async () => {
    await addToBlacklist(boss, "x", "r", null);
    expect(await activeBlacklist("x")).toMatchObject({ expiresAt: null });
    await liftBlacklist(boss, "x");
    expect(await activeBlacklist("x")).toBeNull();
  });

  it("one active entry per person; lifting when not blacklisted is an error", async () => {
    await addToBlacklist(boss, "x", "r", null);
    await expect(addToBlacklist(boss, "x", "r2", null)).rejects.toThrow(/כבר/);
    await expect(liftBlacklist(boss, "y")).rejects.toThrow(/לא ברשימה/);
  });

  it("expired entry stops blocking; expiry is logged once", async () => {
    await prisma.blacklist.create({ data: { discordId: "x", reason: "r", by: "boss", expiresAt: new Date(Date.now() - 1000) } });
    expect(await activeBlacklist("x")).toBeNull();
    expect(await expireBlacklist()).toBe(1);
    expect(await expireBlacklist()).toBe(0);
    await expect(addStaff(boss, { discordId: "x", niceName: "X", rankKey: "helper" })).resolves.toBeTruthy();
  });

  it("list shows only active entries, soonest end first, forever last", async () => {
    await addToBlacklist(boss, "a", "r", null);
    await addToBlacklist(boss, "b", "r", new Date(Date.now() + 2 * DAY));
    await addToBlacklist(boss, "c", "r", new Date(Date.now() + DAY));
    await addToBlacklist(boss, "d", "r", null);
    await liftBlacklist(boss, "d");
    const rows = await listBlacklist();
    expect(rows.map((e) => e.discordId)).toEqual(["c", "b", "a"]);
    // טבלה עם זמנים: מתי, עד מתי, כמה נשאר, מי ולמה
    expect(rows[0]).toMatchObject({ reason: "r", by: "boss", daysLeft: 1 });
    expect(rows[0]!.createdAt).toBeInstanceOf(Date);
    expect(rows[2]).toMatchObject({ expiresAt: null, daysLeft: null });
  });
});

describe("rank hold", () => {
  async function eligibleMod() {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "moderator", activity: "ACTIVE", rankSince: new Date(Date.now() - 40 * DAY) });
  }

  it("held member is not eligible and can't be promoted; demotion allowed; lift restores", async () => {
    const g = gw();
    await eligibleMod();
    expect(await eligibleForPromotion()).toHaveLength(1);

    await addRankHold(boss, "u1", "חוסר בגרות", resolveExpiry({ duration: "2weeks" }), g);
    expect(g.dms.at(-1)).toMatch(/מעוכב/);
    expect(g.dms.at(-1)).toMatch(/חוסר בגרות/);
    expect(await eligibleForPromotion()).toHaveLength(0);
    await expect(setRank(boss, "u1", "admin")).rejects.toThrow(/מעוכב/);
    await expect(setRank(boss, "u1", "helper")).resolves.toBeTruthy();

    await liftRankHold(boss, "u1", "השתפר", g);
    expect(g.dms.at(-1)).toMatch(/הוסר/);
    await expect(setRank(boss, "u1", "admin")).resolves.toBeTruthy();
  });

  it("same-or-higher rank rule applies to adding and lifting", async () => {
    await addStaff(boss, { discordId: "mod", niceName: "M", rankKey: "moderator" });
    await addStaff(boss, { discordId: "adm", niceName: "A", rankKey: "admin" });
    const mod: Actor = { id: "mod", source: "DISCORD" };
    await expect(addRankHold(mod, "adm", "x", null)).rejects.toThrow(/הרשאה/);
    await addRankHold(boss, "adm", "x", null);
    await expect(liftRankHold(mod, "adm")).rejects.toThrow(/הרשאה/);
  });

  it("one active hold; lifting without a hold is an error", async () => {
    await eligibleMod();
    await addRankHold(boss, "u1", "x", null);
    await expect(addRankHold(boss, "u1", "y", null)).rejects.toThrow(/כבר/);
    await liftRankHold(boss, "u1");
    await expect(liftRankHold(boss, "u1")).rejects.toThrow(/אין/);
  });

  it("expired hold: logged and DM once, eligible again", async () => {
    const g = gw();
    await eligibleMod();
    const m = await prisma.staffMember.findUniqueOrThrow({ where: { discordId: "u1" } });
    await prisma.rankHold.create({ data: { staffId: m.id, reason: "r", by: "boss", expiresAt: new Date(Date.now() - 1000) } });
    expect(await expireRankHolds(g)).toBe(1);
    expect(await expireRankHolds(g)).toBe(0);
    expect(g.dms.filter((d) => d.includes("הסתיים"))).toHaveLength(1);
    expect(await eligibleForPromotion()).toHaveLength(1);
  });

  it("table of held members: remaining time, forever last", async () => {
    await addStaff(boss, { discordId: "a", niceName: "A", rankKey: "helper" });
    await addStaff(boss, { discordId: "b", niceName: "B", rankKey: "helper" });
    await addRankHold(boss, "a", "r", null);
    await addRankHold(boss, "b", "r", new Date(Date.now() + 3 * DAY));
    const rows = await listRankHolds();
    expect(rows.map((r) => r.discordId)).toEqual(["b", "a"]);
    expect(rows[0]).toMatchObject({ niceName: "B", rankName: "הלפר", daysLeft: 3 });
    expect(rows[1]).toMatchObject({ expiresAt: null, daysLeft: null });
  });
});

describe("rank timeline", () => {
  it("time in each rank and what blocks the next promotion", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper", joinedAt: new Date(Date.now() - 100 * DAY), rankSince: new Date(Date.now() - 100 * DAY), activity: "ACTIVE" });
    await setRank(boss, "u1", "moderator", undefined, { at: new Date(Date.now() - 40 * DAY) });
    await setActivity(boss, "u1", "ACTIVE");

    const t = await rankTimeline("u1");
    expect(t.segments.map((s) => [s.rankName, s.days, s.current])).toEqual([["הלפר", 60, false], ["מודרייטור", 40, true]]);
    expect(t.promo).toMatchObject({ nextRankName: "אדמין", minDays: 30, daysLeft: 0, blockers: [] });

    await addRankHold(boss, "u1", "בדיקה", null);
    expect((await rankTimeline("u1")).promo.blockers.join(" ")).toMatch(/מעוכב/);
  });
});

describe("lock on a blacklist entry or a rank hold", () => {
  // רולים בדיסקורד לפי גובה: מפקח מעל עוזר
  const POS: Record<string, number> = { SUPERVISOR: 20, HELPER_ROLE: 10 };
  const level = (top: string | null, owner = false) => ({
    owner, topRoleId: top, atLeast: (roleId: string) => (top ? POS[top]! : 0) >= (POS[roleId] ?? 0),
  });
  const supervisor = level("SUPERVISOR");
  const helper = level("HELPER_ROLE");
  const mod: Actor = { id: "mod", source: "WEB" };

  it("not locked: anyone allowed to remove it can", async () => {
    await addToBlacklist(boss, "u1", "x", null);
    await liftBlacklist(mod, "u1", undefined, helper);
    expect(await activeBlacklist("u1")).toBeNull();
  });

  it("locked by a supervisor: someone below can't remove or unlock; the same rank or above can", async () => {
    await addToBlacklist(boss, "u1", "x", null, { lock: supervisor });
    await expect(liftBlacklist(mod, "u1", undefined, helper)).rejects.toThrow("נעולה");
    await expect(setBlacklistLock(mod, "u1", false, helper)).rejects.toThrow("נעולה");
    await expect(liftBlacklist(mod, "u1")).rejects.toThrow("נעולה"); // בלי לדעת מה הדרגה שלו: לא
    expect((await listBlacklist())[0]).toMatchObject({ locked: true, lockedBy: "boss", lockedRoleId: "SUPERVISOR" });
    await setBlacklistLock(mod, "u1", false, supervisor);
    expect((await listBlacklist())[0]).toMatchObject({ locked: false });
    await liftBlacklist(mod, "u1", undefined, helper);
    expect(await activeBlacklist("u1")).toBeNull();
  });

  it("locked by someone lower: a higher rank can remove it; the owner always can", async () => {
    await addToBlacklist(boss, "u1", "x", null);
    await setBlacklistLock(mod, "u1", true, helper);
    await addToBlacklist(boss, "u2", "x", null, { lock: supervisor });
    await liftBlacklist(boss, "u1", undefined, supervisor);
    await liftBlacklist(boss, "u2", undefined, level(null, true));
    expect(await prisma.auditLog.count({ where: { action: { in: ["blacklist.lock"] } } })).toBe(1);
  });

  it("rank hold: same rules, and expiry still ends a locked hold", async () => {
    await addStaff(boss, { discordId: "s1", niceName: "S", rankKey: "helper" });
    await addRankHold(boss, "s1", "x", new Date(Date.now() + DAY), undefined, { lock: supervisor });
    await expect(liftRankHold(mod, "s1", undefined, undefined, helper)).rejects.toThrow("נעול");
    await expect(setRankHoldLock(mod, "s1", false, helper)).rejects.toThrow("נעול");
    expect((await listRankHolds())[0]).toMatchObject({ locked: true });
    await liftRankHold(mod, "s1", undefined, undefined, supervisor);
    expect(await listRankHolds()).toEqual([]);
  });
});

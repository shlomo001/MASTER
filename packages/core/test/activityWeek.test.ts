import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  activityWeekList, addLeave, addStaff, checkActivityStreaks, evaluateActivity, NgError, promotionActivityCheck, savedWeekActivity, saveSnapshot, seedRanks,
  setNotSlot, setRank, startOfIsraelWeek, updateSettings, weekHistory, type Actor,
} from "../src/index.js";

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

let msg = 0;
/** מעביר טבלת רפורטים וטבלת טיקטים מאותו רגע ומחשב */
async function forward(when: string, reports: Record<string, number>, tickets: Record<string, number> = {}) {
  const rows = (o: Record<string, number>, k: "reports" | "tickets") =>
    Object.entries(o).map(([discordId, v], i) => ({ place: i + 1, discordId, [k]: v }));
  const r = rows(reports, "reports"), t = rows(tickets, "tickets");
  await saveSnapshot(boss, "REPORTS", r.length ? r : [{ place: 1, discordId: "nobody", reports: 0 }], at(when), `r${++msg}`);
  await saveSnapshot(boss, "TICKETS", t.length ? t : [{ place: 1, discordId: "nobody", tickets: 0 }], at(when), `t${++msg}`);
  return evaluateActivity(boss, { update: true });
}

describe("startOfIsraelWeek", () => {
  it("Sunday 00:00 Israel time", () => {
    // ראשון 18.10.2026 00:00 בישראל = שבת 17.10 21:00 UTC (שעון קיץ)
    expect(startOfIsraelWeek(at("2026-10-20T12:00:00Z")).toISOString()).toBe("2026-10-17T21:00:00.000Z");
    // שבת 23:30 בישראל עדיין באותו שבוע
    expect(startOfIsraelWeek(at("2026-10-24T20:30:00Z")).toISOString()).toBe("2026-10-17T21:00:00.000Z");
    // ראשון 25.10 01:30 בישראל = שבוע חדש. המעבר לשעון חורף רק ב-02:00, אז 00:00 עדיין UTC+3
    expect(startOfIsraelWeek(at("2026-10-24T22:30:00Z")).toISOString()).toBe("2026-10-24T21:00:00.000Z");
    // שבוע אחרי, כבר בשעון חורף (UTC+2): ראשון 1.11 00:00 = 31.10 22:00 UTC
    expect(startOfIsraelWeek(at("2026-11-03T12:00:00Z")).toISOString()).toBe("2026-10-31T22:00:00.000Z");
  });
});

describe("weekly history", () => {
  it("one row per week, the last table of the week wins", async () => {
    await addStaff(boss, { discordId: "m", niceName: "Mod", rankKey: "moderator" });
    await forward("2026-10-13T10:00:00Z", { m: 20 });
    await forward("2026-10-16T10:00:00Z", { m: 65 });
    await forward("2026-10-20T10:00:00Z", { m: 10 });
    const h = await weekHistory("m");
    expect(h).toHaveLength(2);
    expect(h[0]).toMatchObject({ status: "ACTIVE", pct: 100, reports: 65, minReports: 60, rankKey: "moderator" });
    expect(h[1]).toMatchObject({ status: "INACTIVE", reports: 10 });
  });

  it("leave counts as active; not-slot is not recorded", async () => {
    await addStaff(boss, { discordId: "h", niceName: "H", rankKey: "helper" });
    await addStaff(boss, { discordId: "c", niceName: "CMT", rankKey: "admin" });
    await setNotSlot(boss, "c", true, "צוות ניהול פשע");
    await addLeave(boss, "h", at("2026-10-12T00:00:00Z"), at("2026-10-12T20:00:00Z"));
    await forward("2026-10-13T10:00:00Z", {});
    expect(await weekHistory("h")).toEqual([expect.objectContaining({ status: "ACTIVE", onLeave: true, pct: null })]);
    expect(await weekHistory("c")).toEqual([]);
  });
});

describe("saved week in the activity page", () => {
  it("lists weeks newest first and rebuilds a past week from history", async () => {
    await addStaff(boss, { discordId: "m", niceName: "Mod", rankKey: "moderator" });
    await addStaff(boss, { discordId: "h", niceName: "H", rankKey: "helper" });
    await addLeave(boss, "h", at("2026-10-12T00:00:00Z"), at("2026-10-12T20:00:00Z"));
    await forward("2026-10-13T10:00:00Z", { m: 30 });
    await forward("2026-10-20T10:00:00Z", { m: 65, h: 5 });
    const weeks = await activityWeekList();
    expect(weeks.map((w) => w.toISOString())).toEqual([
      startOfIsraelWeek(at("2026-10-20T10:00:00Z")).toISOString(),
      startOfIsraelWeek(at("2026-10-13T10:00:00Z")).toISOString(),
    ]);
    // הדרגה השתנתה מאז: השבוע הישן נשאר עם הדרגה והמינימום של אז
    await prisma.staffMember.update({ where: { discordId: "m" }, data: { rankKey: "admin" } });
    const old = await savedWeekActivity(weeks[1]!);
    expect(old.error).toBeNull();
    const mod = old.results.find((r) => r.discordId === "m")!;
    expect(mod).toMatchObject({ reports: 30, pct: 50, status: "INACTIVE" });
    expect(mod.parts).toEqual([expect.objectContaining({ label: "R", value: 30, min: 60, pct: 50 })]);
    expect(old.results.find((r) => r.discordId === "h")).toMatchObject({ onLeave: true, pct: 100, status: "ACTIVE" });
    expect((await savedWeekActivity(at("2020-01-05T00:00:00Z"))).error).not.toBeNull();
  });
});

describe("streak alert", () => {
  it("below minimum in every one of the last N closed weeks", async () => {
    await addStaff(boss, { discordId: "low", niceName: "Low", rankKey: "moderator" });
    await addStaff(boss, { discordId: "once", niceName: "Once", rankKey: "moderator" });
    await addStaff(boss, { discordId: "ok", niceName: "Ok", rankKey: "moderator" });
    await forward("2026-10-08T10:00:00Z", { low: 10, once: 70, ok: 70 });
    await forward("2026-10-15T10:00:00Z", { low: 20, once: 5, ok: 70 });
    const closed = startOfIsraelWeek(at("2026-10-15T10:00:00Z"));
    const list = await checkActivityStreaks(closed, 2);
    expect(list.map((m) => m.discordId)).toEqual(["low"]);
    expect(list[0]!.weeks.map((w) => w.pct)).toEqual([16, 33]);
    expect((await checkActivityStreaks(closed, 1)).map((m) => m.discordId).sort()).toEqual(["low", "once"]);
  });
});

describe("promotion of someone who was not active", () => {
  it("needs explicit confirmation, then records the override", async () => {
    await addStaff(boss, { discordId: "p", niceName: "Pat", rankKey: "moderator" });
    await forward("2026-10-08T10:00:00Z", { p: 70 });
    await forward("2026-10-15T10:00:00Z", { p: 10 });
    const check = await promotionActivityCheck("p");
    expect(check.ok).toBe(false);
    await expect(setRank(boss, "p", "admin")).rejects.toMatchObject({ code: "NEEDS_CONFIRM" });
    expect((await prisma.staffMember.findUnique({ where: { discordId: "p" } }))?.rankKey).toBe("moderator");

    const r = await setRank(boss, "p", "admin", undefined, { confirmInactive: true });
    expect(r.member.rankKey).toBe("admin");
    const log = await prisma.auditLog.findFirst({ where: { action: "staff.setrank", target: "p" } });
    expect((log?.payload as { inactiveOverride?: unknown }).inactiveOverride).toBeTruthy();
  });

  it("active in the last weeks, demotion, or setting 0: no confirmation", async () => {
    await addStaff(boss, { discordId: "a", niceName: "A", rankKey: "moderator" });
    await addStaff(boss, { discordId: "d", niceName: "D", rankKey: "admin" });
    await forward("2026-10-08T10:00:00Z", { a: 70, d: 0 });
    await forward("2026-10-15T10:00:00Z", { a: 70, d: 0 });
    await expect(setRank(boss, "a", "admin")).resolves.toBeTruthy();
    await expect(setRank(boss, "d", "moderator")).resolves.toBeTruthy();
    await updateSettings({ promoActiveWeeks: 0 });
    await expect(setRank(boss, "d", "admin")).resolves.toBeTruthy();
  });

  it("no history yet: falls back to the current activity", async () => {
    await addStaff(boss, { discordId: "n", niceName: "New", rankKey: "helper", activity: "ACTIVE" });
    await addStaff(boss, { discordId: "i", niceName: "Idle", rankKey: "helper" });
    expect((await promotionActivityCheck("n")).ok).toBe(true);
    const err = await setRank(boss, "i", "moderator").catch((e) => e);
    expect(err).toBeInstanceOf(NgError);
    expect(err.code).toBe("NEEDS_CONFIRM");
  });
});

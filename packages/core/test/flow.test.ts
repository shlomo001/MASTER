import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import {
  addStaff, expireWarnings, giveWarning, removeWarning, seedRanks, setRank, warningSummary,
  eligibleForPromotion, updateSettings, setActivity, addLeave, removeStaff, remindExpiring, syncLeaveStatuses,
  endLeave, leaveRange, requestLeave, decideLeaveRequest, setNiceName, setNotSlot, addNote,
  noticeText, type Actor, type DiscordGateway, type Notice,
} from "../src/index.js";

const boss: Actor = { id: "boss", source: "SYSTEM" };
const gw = (): DiscordGateway & { alerts: string[]; dms: string[] } => {
  const alerts: string[] = [];
  const dms: string[] = [];
  return {
    alerts, dms,
    syncMember: vi.fn(async () => ({ notes: [] })),
    dm: vi.fn(async (_id: string, t: string | Notice) => { dms.push(noticeText(t)); return true; }),
    alert: vi.fn(async (t: string | Notice) => { alerts.push(noticeText(t)); }),
    report: vi.fn(async () => {}),
  };
};

async function reset() {
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}

beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("staff + warnings flow", () => {
  it("adds staff, records history, syncs", async () => {
    const g = gw();
    const { member } = await addStaff(boss, { discordId: "u1", niceName: "Ariel", rankKey: "admin" }, g);
    expect(member.rankKey).toBe("admin");
    expect(g.syncMember).toHaveBeenCalledWith("u1");
    expect(await prisma.rankHistory.count({ where: { staffId: member.id } })).toBe(1);
  });

  it("uses explicit join/rank dates for member and history", async () => {
    const joined = new Date("2026-05-01T12:00:00Z");
    const since = new Date("2026-08-13T12:00:00Z");
    const { member } = await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "admin", joinedAt: joined, rankSince: since, personalChannelId: "c1", activity: "ACTIVE" });
    expect(member.joinedAt).toEqual(joined);
    expect(member.rankSince).toEqual(since);
    expect(member.personalChannelId).toBe("c1");
    const h = await prisma.rankHistory.findFirst({ where: { staffId: member.id } });
    expect(h?.changedAt).toEqual(since);

    const at = new Date("2026-09-01T12:00:00Z");
    await setRank(boss, "u1", "senior_admin", undefined, { at });
    const after = await prisma.staffMember.findUnique({ where: { discordId: "u1" } });
    expect(after?.rankSince).toEqual(at);
  });

  it("rejects duplicates", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await expect(addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" })).rejects.toThrow();
  });

  it("warning gets default expiry, DM and expires automatically", async () => {
    const g = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    const { warning } = await giveWarning(boss, { discordId: "u1", reason: "איחור" }, g);
    expect(warning.expiresAt).not.toBeNull();
    expect(g.dms[0]).toContain("איחור");
    expect((await warningSummary("u1")).score).toBe(1);

    const later = new Date(Date.now() + 40 * 86_400_000);
    const expired = await expireWarnings(g, later);
    expect(expired).toHaveLength(1);
    expect((await warningSummary("u1", later)).score).toBe(0);
  });

  it("warnings get short increasing numbers", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    const a = (await giveWarning(boss, { discordId: "u1", reason: "a" })).warning;
    const b = (await giveWarning(boss, { discordId: "u1", reason: "b" })).warning;
    expect(b.number).toBeGreaterThan(a.number);
  });

  it("explicit expiry date is respected", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    const d = new Date("2030-01-01");
    const { warning } = await giveWarning(boss, { discordId: "u1", reason: "x", expiresAt: d });
    expect(warning.expiresAt).toEqual(d);
  });

  it("double + pre-removal reach threshold and alert management only", async () => {
    const g = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await giveWarning(boss, { discordId: "u1", type: "DOUBLE", reason: "a" }, g);
    expect(g.alerts).toHaveLength(0);
    await giveWarning(boss, { discordId: "u1", type: "SINGLE", reason: "b" }, g);
    expect(g.alerts).toHaveLength(1);
    expect((await prisma.staffMember.findUnique({ where: { discordId: "u1" } }))?.status).toBe("ACTIVE");
  });

  it("removeWarning deactivates", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    const { warning } = await giveWarning(boss, { discordId: "u1", reason: "a" });
    await removeWarning(boss, warning.id, "טעות");
    expect((await warningSummary("u1")).score).toBe(0);
    await expect(removeWarning(boss, warning.id)).rejects.toThrow();
  });

  it("expiry reminder is sent once", async () => {
    const g = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await giveWarning(boss, { discordId: "u1", reason: "a", expiresAt: new Date(Date.now() + 86_400_000) });
    expect(await remindExpiring(g)).toBe(1);
    expect(await remindExpiring(g)).toBe(0);
  });

  it("blocks acting on same or higher rank", async () => {
    await addStaff(boss, { discordId: "mod", niceName: "M", rankKey: "moderator" });
    await addStaff(boss, { discordId: "adm", niceName: "A", rankKey: "admin" });
    const mod: Actor = { id: "mod", source: "DISCORD" };
    await expect(giveWarning(mod, { discordId: "adm", reason: "x" })).rejects.toThrow(/הרשאה/);
    await addStaff(boss, { discordId: "h", niceName: "H", rankKey: "helper" });
    await expect(giveWarning(mod, { discordId: "h", reason: "x" })).resolves.toBeTruthy();
  });

  it("name / activity / notslot / note are also blocked on same or higher rank", async () => {
    await addStaff(boss, { discordId: "mod", niceName: "M", rankKey: "moderator" });
    await addStaff(boss, { discordId: "adm", niceName: "A", rankKey: "admin" });
    const mod: Actor = { id: "mod", source: "DISCORD" };
    await expect(setNiceName(mod, "adm", "X")).rejects.toThrow(/הרשאה/);
    await expect(setActivity(mod, "adm", "INACTIVE")).rejects.toThrow(/הרשאה/);
    await expect(setNotSlot(mod, "adm", true)).rejects.toThrow(/הרשאה/);
    await expect(addNote(mod, "adm", "x")).rejects.toThrow(/הרשאה/);
    await addStaff(boss, { discordId: "h", niceName: "H", rankKey: "helper" });
    await expect(setNiceName(mod, "h", "X")).resolves.toBeTruthy();
  });

  it("setRank logs history and syncs", async () => {
    const g = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper", activity: "ACTIVE" });
    const r = await setRank(boss, "u1", "moderator", g);
    expect(r.member.rankKey).toBe("moderator");
    expect(g.syncMember).toHaveBeenCalled();
    await expect(setRank(boss, "u1", "moderator")).rejects.toThrow();
  });

  it("promotion eligibility: needs days, active, no warnings, not notSlot, not on leave", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper", activity: "ACTIVE" });
    await prisma.staffMember.update({ where: { discordId: "u1" }, data: { rankSince: new Date(Date.now() - 21 * 86_400_000 - 60_000) } }); // הלפר: 21 יום לפי נוהל הקידומים
    expect(await eligibleForPromotion()).toHaveLength(1);

    await giveWarning(boss, { discordId: "u1", reason: "x" });
    expect(await eligibleForPromotion()).toHaveLength(0);
    await prisma.warning.deleteMany();

    await addLeave(boss, "u1", new Date(Date.now() - 1000), new Date(Date.now() + 86_400_000));
    expect(await eligibleForPromotion()).toHaveLength(0);
    await prisma.leave.deleteMany();

    await prisma.staffMember.update({ where: { discordId: "u1" }, data: { notSlot: true } });
    expect(await eligibleForPromotion()).toHaveLength(0);
  });

  it("leave that reached its end date is logged once", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await addLeave(boss, "u1", new Date(Date.now() - 3 * 86_400_000), new Date(Date.now() - 60_000));
    expect((await syncLeaveStatuses()).finished).toBe(0); // כבר נרשם בתוך addLeave
    expect(await prisma.auditLog.count({ where: { action: "leave.expire", target: "u1" } })).toBe(1);
  });

  it("leave start/end: status, DM once, back to ACTIVE", async () => {
    const g = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await addLeave(boss, "u1", new Date(Date.now() - 1000), new Date(Date.now() + 2 * 86_400_000), "x", g);
    expect((await prisma.staffMember.findUnique({ where: { discordId: "u1" } }))?.status).toBe("ON_LEAVE");
    expect(g.dms.filter((d) => d.includes("התחילה"))).toHaveLength(1);
    await syncLeaveStatuses(g);
    expect(g.dms.filter((d) => d.includes("התחילה"))).toHaveLength(1);

    const later = new Date(Date.now() + 3 * 86_400_000);
    const res = await syncLeaveStatuses(g, later);
    expect(res.finished).toBe(1);
    expect((await prisma.staffMember.findUnique({ where: { discordId: "u1" } }))?.status).toBe("ACTIVE");
    expect(g.dms.some((d) => d.includes("הסתיימה"))).toBe(true);
  });

  it("endLeave returns to ACTIVE immediately", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await addLeave(boss, "u1", new Date(Date.now() - 1000), new Date(Date.now() + 86_400_000));
    await endLeave(boss, "u1");
    expect((await prisma.staffMember.findUnique({ where: { discordId: "u1" } }))?.status).toBe("ACTIVE");
  });

  it("leave requests: approve creates the leave with the requested dates, deny does not", async () => {
    const g = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    const range = leaveRange(new Date(Date.now() + 86_400_000), new Date(Date.now() + 3 * 86_400_000));
    expect(range.days).toBe(3);
    const req = await requestLeave({ id: "u1", source: "DISCORD" }, "u1", range, "מילואים");
    await expect(requestLeave({ id: "u1", source: "DISCORD" }, "u1", range, "שוב")).rejects.toThrow(/ממתינה/);
    await expect(decideLeaveRequest({ id: "u1", source: "DISCORD" }, req.id, true)).rejects.toThrow(/של עצמך/);
    await decideLeaveRequest(boss, req.id, true, undefined, g);
    const leaves = await prisma.leave.findMany();
    expect(leaves).toHaveLength(1);
    expect(leaves[0]!.fromDate).toEqual(range.from);
    expect(leaves[0]!.toDate).toEqual(range.to);
    expect(g.dms.some((d) => d.includes("אושרה"))).toBe(true);
    await expect(decideLeaveRequest(boss, req.id, false)).rejects.toThrow(/כבר/);

    const req2 = await requestLeave({ id: "u1", source: "DISCORD" }, "u1", leaveRange(new Date(Date.now() + 10 * 86_400_000), new Date(Date.now() + 11 * 86_400_000)), "x");
    await decideLeaveRequest(boss, req2.id, false, "לא בתקופה הזו", g);
    expect(await prisma.leave.count()).toBe(1);
    expect(g.dms.some((d) => d.includes("נדחתה") && d.includes("לא בתקופה הזו"))).toBe(true);
  });

  it("two managers approving at the same time create only one leave", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    const range = leaveRange(new Date(Date.now() + 86_400_000), new Date(Date.now() + 3 * 86_400_000));
    const req = await requestLeave({ id: "u1", source: "DISCORD" }, "u1", range, "x");
    const results = await Promise.allSettled([
      decideLeaveRequest(boss, req.id, true),
      decideLeaveRequest({ id: "boss2", source: "DISCORD" }, req.id, true),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.leave.count()).toBe(1);
  });

  it("concurrent leave status syncs don't fail and DM once", async () => {
    const g = gw();
    const { member } = await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await prisma.leave.create({
      data: { staffId: member.id, fromDate: new Date(Date.now() - 1000), toDate: new Date(Date.now() + 86_400_000), approvedBy: "boss" },
    });
    const results = await Promise.all([syncLeaveStatuses(g), syncLeaveStatuses(g), syncLeaveStatuses(g)]);
    expect(results.reduce((n, r) => n + r.started, 0)).toBe(1);
    expect(g.dms.filter((d) => d.includes("התחילה"))).toHaveLength(1);
  });

  it("concurrent expiry reminders don't fail and alert once", async () => {
    const g = gw();
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await giveWarning(boss, { discordId: "u1", reason: "a", expiresAt: new Date(Date.now() + 86_400_000) });
    const sent = await Promise.all([remindExpiring(g), remindExpiring(g), remindExpiring(g)]);
    expect(sent.reduce((a, b) => a + b, 0)).toBe(1);
  });

  it("only staff can request; range validation", async () => {
    const r = leaveRange(new Date(), new Date(Date.now() + 86_400_000));
    await expect(requestLeave({ id: "x", source: "DISCORD" }, "x", r, "y")).rejects.toThrow(/רק חבר צוות/);
    expect(() => leaveRange(new Date(Date.now() + 86_400_000), new Date())).toThrow(/לפני/);
    expect(() => leaveRange(new Date(Date.now() - 5 * 86_400_000), new Date())).toThrow(/בדיעבד/);
    expect(() => leaveRange(new Date(), new Date(Date.now() + 70 * 86_400_000))).toThrow(/ארוכה/);
  });

  it("settings override defaults", async () => {
    await updateSettings({ warnExpiryDays: { SINGLE: 5, DOUBLE: 60, PRE_REMOVAL: null } });
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    const { warning } = await giveWarning(boss, { discordId: "u1", reason: "x" });
    const days = Math.round((+warning.expiresAt! - Date.now()) / 86_400_000);
    expect(days).toBe(5);
  });

  it("removeStaff keeps history; re-adding works", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await setActivity(boss, "u1", "ACTIVE");
    await removeStaff(boss, "u1");
    expect((await prisma.staffMember.findUnique({ where: { discordId: "u1" } }))?.status).toBe("REMOVED");
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    expect(await prisma.rankHistory.count()).toBe(2);
  });
});

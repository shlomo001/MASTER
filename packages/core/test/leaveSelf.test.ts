import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addLeave, addStaff, cancelLeaveRequest, decideLeaveRequest, leaveRange, myLeaves, requestLeave, seedRanks, type Actor,
} from "../src/index.js";

const boss: Actor = { id: "boss", source: "DISCORD" };
const me: Actor = { id: "u1", source: "DISCORD" };
const DAY = 86_400_000;
const range = (fromDays: number, toDays: number) => leaveRange(new Date(Date.now() + fromDays * DAY), new Date(Date.now() + toDays * DAY));

async function reset() {
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  await addStaff(boss, { discordId: "u1", niceName: "Me", rankKey: "helper" });
  await addStaff(boss, { discordId: "u2", niceName: "Other", rankKey: "helper" });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("my leaves (button: ההיעדרויות שלי)", () => {
  it("returns only my pending requests and my current/upcoming leaves", async () => {
    await requestLeave(me, "u1", range(1, 2), "שלי");
    await requestLeave({ id: "u2", source: "DISCORD" }, "u2", range(1, 2), "של אחר");
    await addLeave(boss, "u1", new Date(Date.now() + 5 * DAY), new Date(Date.now() + 6 * DAY));
    await addLeave(boss, "u1", new Date(Date.now() - 10 * DAY), new Date(Date.now() - 8 * DAY)); // עבר
    await addLeave(boss, "u2", new Date(Date.now() + 5 * DAY), new Date(Date.now() + 6 * DAY));

    const mine = await myLeaves("u1");
    expect(mine.pending.map((r) => r.reason)).toEqual(["שלי"]);
    expect(mine.leaves).toHaveLength(1);
    // אין שום פרט של חבר צוות אחר
    expect(JSON.stringify(mine)).not.toContain("של אחר");
  });

  it("only staff", async () => {
    await expect(myLeaves("stranger")).rejects.toThrow(/רק חבר צוות/);
  });
});

describe("cancel my request (button: ביטול)", () => {
  it("cancels my own pending request and logs it", async () => {
    const req = await requestLeave(me, "u1", range(1, 2), "x");
    const res = await cancelLeaveRequest(me, req.id);
    expect(res.status).toBe("CANCELLED");
    expect(await prisma.auditLog.count({ where: { action: "leave.cancel", target: "u1" } })).toBe(1);
    // אחרי ביטול אפשר לבקש שוב לאותם תאריכים
    await expect(requestLeave(me, "u1", range(1, 2), "שוב")).resolves.toBeTruthy();
  });

  it("can't cancel someone else's request", async () => {
    const other = await requestLeave({ id: "u2", source: "DISCORD" }, "u2", range(1, 2), "x");
    await expect(cancelLeaveRequest(me, other.id)).rejects.toThrow(/רק בקשה שלך/);
  });

  it("can't cancel after a decision, and management can't decide a cancelled one", async () => {
    const a = await requestLeave(me, "u1", range(1, 2), "x");
    await decideLeaveRequest(boss, a.id, true);
    await expect(cancelLeaveRequest(me, a.id)).rejects.toThrow(/אושרה/);

    const b = await requestLeave(me, "u1", range(10, 11), "y");
    await cancelLeaveRequest(me, b.id);
    await expect(decideLeaveRequest(boss, b.id, true)).rejects.toThrow(/בוטלה/);
    expect(await prisma.leave.count({ where: { staff: { discordId: "u1" } } })).toBe(1);
  });
});

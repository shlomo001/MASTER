import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addLeave, addStaff, addToBlacklist, createSession, decideLeaveRequest, deleteUserSessions, endLeave, enqueue, getSession, getSettings, leaveRange, liftBlacklist,
  removeStaff, requestLeave, seedRanks, SESSION_IDLE_MS, updateSettings, type Actor,
} from "../src/index.js";

/** תיקוני אבטחה ואמינות: מה שאסור שיקרה, וטרנזקציות שמחזירות הכול אחורה. */
const sys: Actor = { id: "system", source: "SYSTEM" };
const web = (id: string): Actor => ({ id, source: "WEB" });
const DAY = 86_400_000;
const USER = { discordId: "u1", name: "x", avatar: null };

async function reset() {
  for (const t of ["pendingAction", "webSession", "auditLog", "notificationLog", "blacklist", "staffMember", "rankConfig", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("sessions", () => {
  it("an idle session ends even before it expires", async () => {
    const token = await createSession(USER);
    expect(await getSession(token)).toMatchObject({ discordId: "u1" });
    await prisma.webSession.updateMany({ data: { lastSeenAt: new Date(Date.now() - SESSION_IDLE_MS - 1000) } });
    expect(await getSession(token)).toBeNull();
    expect(await prisma.webSession.count()).toBe(0);
  });

  it("logout everywhere closes only that person's sessions", async () => {
    const [a, b] = [await createSession(USER), await createSession(USER)];
    const other = await createSession({ ...USER, discordId: "u2" });
    expect(await deleteUserSessions("u1")).toBe(2);
    expect(await getSession(a)).toBeNull();
    expect(await getSession(b)).toBeNull();
    expect(await getSession(other)).not.toBeNull();
  });

  it("removal from the staff closes their sessions", async () => {
    await addStaff(sys, { discordId: "u1", niceName: "x", rankKey: "helper" });
    const token = await createSession(USER);
    await removeStaff(sys, "u1");
    expect(await getSession(token)).toBeNull();
  });
});

describe("no self-service", () => {
  const soon = new Date(Date.now() + DAY);
  const later = new Date(Date.now() + 2 * DAY);

  it("cannot register leave for yourself (it counts as active); the owner and the system can", async () => {
    await addStaff(sys, { discordId: "u1", niceName: "x", rankKey: "helper" });
    await expect(addLeave(web("u1"), "u1", soon, later)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await prisma.leave.count()).toBe(0);
    await addLeave(web("u1"), "u1", soon, later, undefined, undefined, { owner: true });
    await addLeave(sys, "u1", soon, later);
    await addLeave(web("boss"), "u1", soon, later);
    expect(await prisma.leave.count()).toBe(3);
  });

  it("absences only on a lower rank: add, end and decide on an equal or higher rank are refused", async () => {
    await addStaff(sys, { discordId: "mod", niceName: "m", rankKey: "moderator" });
    await addStaff(sys, { discordId: "mod2", niceName: "m2", rankKey: "moderator" });
    await addStaff(sys, { discordId: "adm", niceName: "a", rankKey: "admin" });
    await addStaff(sys, { discordId: "hlp", niceName: "h", rankKey: "helper" });
    const forbidden = { code: "FORBIDDEN" };
    const now = new Date(Date.now() - 1000);

    await expect(addLeave(web("mod"), "adm", soon, later)).rejects.toMatchObject(forbidden);
    await expect(addLeave(web("mod"), "mod2", soon, later)).rejects.toMatchObject(forbidden);
    expect(await prisma.leave.count()).toBe(0);
    await addLeave(web("mod"), "hlp", soon, later);
    // הבעלים פטור, גם כשהוא בצוות בדרגה נמוכה
    await addLeave(web("mod"), "adm", soon, later, undefined, undefined, { owner: true });
    expect(await prisma.leave.count()).toBe(2);

    await addLeave(sys, "adm", now, later);
    await addLeave(sys, "mod", now, later);
    await expect(endLeave(web("mod"), "adm")).rejects.toMatchObject(forbidden);
    expect(await endLeave(web("mod"), "mod")).toBe(1); // לסיים את ההיעדרות של עצמך מותר
    expect(await endLeave(web("adm"), "mod")).toBe(0);

    const req = await requestLeave(web("adm"), "adm", leaveRange(new Date(Date.now() + 3 * DAY), new Date(Date.now() + 4 * DAY)), "מילואים");
    await expect(decideLeaveRequest(web("mod"), req.id, true)).rejects.toMatchObject(forbidden);
    await expect(decideLeaveRequest(web("mod"), req.id, false, "לא")).rejects.toMatchObject(forbidden);
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe("PENDING");
    await decideLeaveRequest(web("boss"), req.id, true); // מנהל שאינו בצוות
  });

  it("cannot lift your own blacklist entry; the owner can", async () => {
    await addToBlacklist(sys, "u1", "סיבה", null);
    await expect(liftBlacklist(web("u1"), "u1")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await liftBlacklist(web("u1"), "u1", undefined, { owner: true, topRoleId: null, atLeast: () => true });
    expect((await prisma.blacklist.findFirst())?.liftedBy).toBe("u1");
  });
});

describe("all or nothing", () => {
  it("a failed removal step undoes the removal", async () => {
    await addStaff(sys, { discordId: "u1", niceName: "x", rankKey: "helper" });
    await expect(removeStaff(sys, "u1", async () => { throw new Error("queue down"); })).rejects.toThrow("queue down");
    expect((await prisma.staffMember.findUnique({ where: { discordId: "u1" } }))?.status).toBe("ACTIVE");
    expect(await prisma.auditLog.count({ where: { action: "staff.remove" } })).toBe(0);
  });

  it("removal and its queued action are saved together", async () => {
    await addStaff(sys, { discordId: "u1", niceName: "x", rankKey: "helper" });
    await removeStaff(sys, "u1", (tx) => enqueue("expel_member", { discordId: "u1" }, tx));
    expect(await prisma.pendingAction.count({ where: { kind: "expel_member" } })).toBe(1);
  });

  it("two managers approving together: one succeeds, and exactly one leave is created", async () => {
    await addStaff(sys, { discordId: "u1", niceName: "x", rankKey: "helper" });
    const req = await requestLeave(web("u1"), "u1", leaveRange(new Date(Date.now() + DAY), new Date(Date.now() + 2 * DAY)), "מבחנים");
    const results = await Promise.allSettled([
      decideLeaveRequest(web("m1"), req.id, true), decideLeaveRequest(web("m2"), req.id, true),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.leave.count()).toBe(1);
  });

  it("two settings saves in parallel do not overwrite each other", async () => {
    await Promise.all([
      updateSettings({ alertWeightThreshold: 7 }),
      updateSettings({ expiryReminderDays: 9 }),
      updateSettings({ promoActiveWeeks: 3 }),
    ]);
    expect(await getSettings()).toMatchObject({ alertWeightThreshold: 7, expiryReminderDays: 9, promoActiveWeeks: 3 });
  });
});

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addNote, addRankHold, addStaff, claimPending, giveWarning, leaveRange, listStaff, markFailed, markDone, myProfile,
  queueGateway, requestLeave, resolveWebRole, seedRanks, setRank, staffProfile, type Actor,
} from "../src/index.js";

const boss: Actor = { id: "boss", source: "SYSTEM" };
const DAY = 86_400_000;

async function reset() {
  await prisma.pendingAction.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("queue gateway: website actions are executed by the bot", () => {
  it("records each Discord action for the bot, keeping structured messages as they are", async () => {
    const gw = queueGateway();
    await gw.syncMember("u1");
    expect(await gw.dm("u1", { tone: "warning", title: "⚠️ נרשמה לך אזהרה" })).toBe(true);
    await gw.alert({ tone: "danger", title: "🚨" });
    const rows = await prisma.pendingAction.findMany({ orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.kind)).toEqual(["sync_member", "dm", "alert"]);
    expect(rows[1]!.payload).toEqual({ discordId: "u1", message: { tone: "warning", title: "⚠️ נרשמה לך אזהרה" } });
  });

  it("a core action from the website lands in the queue (warning → DM)", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "A", rankKey: "helper" });
    await giveWarning({ ...boss, source: "WEB" }, { discordId: "u1", reason: "בדיקה" }, queueGateway());
    const dm = await prisma.pendingAction.findFirst({ where: { kind: "dm" } });
    expect(dm?.payload).toMatchObject({ discordId: "u1", message: { tone: "warning" } });
    expect(await prisma.auditLog.findFirst({ where: { action: "warn.give" } })).toMatchObject({ source: "WEB" });
  });

  it("claim: oldest first, skips done and given-up items; retry counting", async () => {
    const gw = queueGateway();
    await gw.alert("א");
    await gw.alert("ב");
    const items = await claimPending(10, 3);
    expect(items.map((i) => (i.payload as { message: string }).message)).toEqual(["א", "ב"]);
    const failedId = items[1]!.id;
    await markDone(items[0]!.id);
    for (let k = 0; k < 3; k++) await markFailed(failedId, "boom");
    expect(await claimPending(10, 3)).toHaveLength(0);
    expect(await prisma.pendingAction.findUnique({ where: { id: failedId } })).toMatchObject({ attempts: 3, lastError: "boom", done: false });
  });
});

describe("website role", () => {
  it("manager by the bot's management role; staff by an active record; otherwise none", () => {
    expect(resolveWebRole(["x", "MGR"], "MGR", null)).toBe("manager");
    expect(resolveWebRole(["x"], "MGR", "ACTIVE")).toBe("staff");
    expect(resolveWebRole(["x"], "MGR", "ON_LEAVE")).toBe("staff");
    expect(resolveWebRole(["x"], "MGR", "REMOVED")).toBe("none");
    expect(resolveWebRole(["x"], "MGR", null)).toBe("none");
    // לא בשרת בכלל: אין גישה, גם אם יש רשומה
    expect(resolveWebRole(null, "MGR", "ACTIVE")).toBe("none");
    // בלי רול ניהול מוגדר אף אחד לא מנהל
    expect(resolveWebRole(["MGR"], null, null)).toBe("none");
  });
});

describe("staff member's own page: only their data, nobody else's", () => {
  async function setup() {
    await addStaff(boss, { discordId: "u1", niceName: "Me", rankKey: "helper", activity: "ACTIVE" });
    // מזהה ייחודי: מזהים אקראיים (cuid) בפרופיל עלולים להכיל במקרה מחרוזת קצרה כמו "u2"
    await addStaff(boss, { discordId: "other-person-7731", niceName: "Other", rankKey: "helper" });
    await giveWarning(boss, { discordId: "u1", reason: "איחור" });
    await giveWarning(boss, { discordId: "other-person-7731", reason: "של מישהו אחר" });
    await addNote(boss, "u1", "הערה פנימית של ההנהלה");
    await setRank(boss, "u1", "moderator");
    await addRankHold(boss, "u1", "צריך להשתפר", new Date(Date.now() + 7 * DAY));
    await requestLeave({ id: "u1", source: "WEB" }, "u1", leaveRange(new Date(Date.now() + DAY), new Date(Date.now() + 2 * DAY)), "מבחנים");
  }

  it("shows rank, timeline, warnings, hold and absences", async () => {
    await setup();
    const p = await myProfile("u1");
    expect(p).toMatchObject({ discordId: "u1", niceName: "Me", rankName: "מודרייטור" });
    expect(p.warnings.map((w) => w.reason)).toEqual(["איחור"]);
    expect(p.hold).toMatchObject({ reason: "צריך להשתפר" });
    expect(p.timeline.segments.map((s) => s.rankName)).toEqual(["הלפר", "מודרייטור"]);
    expect(p.absences.pending.map((r) => r.reason)).toEqual(["מבחנים"]);
    // מודרייטור נמדד לפי רפורטים בלבד, הלפר לפי טיקטים בלבד
    expect(p.minimums).toEqual({ reports: 60, tickets: 0 });
    expect((await myProfile("other-person-7731")).minimums).toEqual({ reports: 0, tickets: 30 });
  });

  it("contains no other person's id, no management notes, no who-did-what", async () => {
    await setup();
    const json = JSON.stringify(await myProfile("u1"));
    for (const secret of ["\"boss\"", "other-person-7731", "Other", "של מישהו אחר", "הערה פנימית של ההנהלה"]) expect(json).not.toContain(secret);
  });

  it("not staff → error", async () => {
    await expect(myProfile("stranger")).rejects.toThrow(/רק חבר צוות/);
  });
});

describe("management views", () => {
  it("staff list with flags, and a full profile incl. notes and who did what", async () => {
    await addStaff(boss, { discordId: "u1", niceName: "Me", rankKey: "helper" });
    await addStaff(boss, { discordId: "a1", niceName: "Admin", rankKey: "admin" });
    await addRankHold(boss, "u1", "x", null);
    await addNote(boss, "u1", "הערה");
    const list = await listStaff({});
    expect(list.map((m) => m.niceName)).toEqual(["Admin", "Me"]); // מהבכיר לזוטר
    expect(list.find((m) => m.discordId === "u1")).toMatchObject({ rankName: "הלפר", held: true, onLeave: false });
    expect((await listStaff({ rankKey: "admin" })).map((m) => m.discordId)).toEqual(["a1"]);

    const p = await staffProfile("u1");
    expect(p.notes.map((n) => n.text)).toEqual(["הערה"]);
    expect(p.hold).toMatchObject({ by: "boss" });
  });
});

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addStaff, addTalk, addToBlacklist, addTraining, giveMgmtWarning, giveWarning, hideTalk, hideTraining, isMgmtMember, listTalks, listTrainings,
  removeStaff, routeAudit, routeMirror, seedRanks, setRank, type Actor,
} from "../src/index.js";

const boss: Actor = { id: "boss", source: "SYSTEM" };
const ID = "100000000000000001";

const lastAudit = (action: string) => prisma.auditLog.findFirst({ where: { action }, orderBy: { createdAt: "desc" } });
const payload = (row: { payload: unknown } | null) => row?.payload as Record<string, unknown>;

async function reset() {
  await prisma.auditLog.deleteMany();
  await prisma.notificationLog.deleteMany();
  await prisma.staffTalk.deleteMany();
  await prisma.training.deleteMany();
  await prisma.blacklist.deleteMany();
  await prisma.mgmtMember.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}

beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("new form fields", () => {
  it("a warning keeps the detail, notes and the rank at that moment", async () => {
    await addStaff(boss, { discordId: ID, niceName: "A", rankKey: "helper" });
    const { warning } = await giveWarning(boss, { discordId: ID, reason: "סיבה", detail: "הסבר", notes: "xxx" });
    expect(warning.detail).toBe("הסבר");
    expect(warning.notes).toBe("xxx");
    expect(payload(await lastAudit("warn.give"))).toMatchObject({ rank: "helper", detail: "הסבר", notes: "xxx" });
  });

  it("a rank change keeps the reason and notes", async () => {
    await addStaff(boss, { discordId: ID, niceName: "A", rankKey: "admin" });
    await setRank(boss, ID, "helper", undefined, { reason: "טעויות", notes: "xxx" });
    const h = await prisma.rankHistory.findFirst({ where: { toRank: "helper" } });
    expect(h).toMatchObject({ reason: "טעויות", notes: "xxx" });
    expect(payload(await lastAudit("staff.setrank"))).toMatchObject({ reason: "טעויות", notes: "xxx" });
  });

  it("a removal records the new role, reason and notes", async () => {
    await addStaff(boss, { discordId: ID, niceName: "A", rankKey: "admin" });
    await removeStaff(boss, ID, undefined, { newRole: "שחקן", reason: "עפה", notes: "xxx" });
    expect(payload(await lastAudit("staff.remove"))).toMatchObject({ rank: "admin", newRole: "שחקן", reason: "עפה", notes: "xxx" });
  });

  it("a blacklist entry keeps the notes and who approved", async () => {
    const e = await addToBlacklist(boss, ID, "ציטר", null, { notes: "xxx", approvedBy: "200000000000000002" });
    expect(e).toMatchObject({ notes: "xxx", approvedBy: "200000000000000002" });
    expect(payload(await lastAudit("blacklist.add"))).toMatchObject({ notes: "xxx", approvedBy: "200000000000000002" });
  });

  it("a management warning can end with free text instead of a date", async () => {
    await prisma.mgmtMember.create({ data: { discordId: ID, name: "M", topRoleName: "מנהל שרת" } });
    const w = await giveMgmtWarning(boss, ID, { reason: "ניצול", expiresAt: null, expiryText: "החלטה של ההנהלה" });
    expect(w.expiryText).toBe("החלטה של ההנהלה");
    expect(payload(await lastAudit("mgmt.warn.give"))).toMatchObject({ role: "מנהל שרת", expiryText: "החלטה של ההנהלה" });
  });
});

describe("talks and trainings", () => {
  it("a talk is stored and logged", async () => {
    const t = await addTalk(boss, { discordId: ID, subject: "חוסר פעילות", attendees: ["200000000000000002"], notes: "xxx" });
    expect(t.number).toBeGreaterThan(0);
    expect(await listTalks()).toHaveLength(1);
    const row = await lastAudit("talk.add");
    expect(row?.target).toBe(ID);
    expect(payload(row)).toMatchObject({ subject: "חוסר פעילות", attendees: ["200000000000000002"], notes: "xxx" });
  });

  it("a training is stored and logged under the trainer", async () => {
    await addTraining(boss, { trainerId: ID, trainees: ["200000000000000002", "300000000000000003"], subject: "הדרכה לצוות", notes: "XXX" });
    expect(await listTrainings()).toHaveLength(1);
    const row = await lastAudit("training.add");
    expect(row?.target).toBe(ID);
    expect(payload(row)).toMatchObject({ trainees: ["200000000000000002", "300000000000000003"], subject: "הדרכה לצוות" });
  });

  it("needs someone who attended and someone trained", async () => {
    await expect(addTalk(boss, { discordId: ID, subject: "x", attendees: [], notes: "x" })).rejects.toThrow();
    await expect(addTraining(boss, { trainerId: ID, trainees: [], subject: "x", notes: "x" })).rejects.toThrow();
  });

  it("hiding a talk keeps the record but takes it off the list", async () => {
    const t = await addTalk(boss, { discordId: ID, subject: "x", attendees: ["200000000000000002"], notes: "x" });
    await hideTalk(boss, t.id);
    expect(await listTalks()).toHaveLength(0);
    expect(await prisma.staffTalk.findUnique({ where: { id: t.id } })).toMatchObject({ hiddenBy: "boss" });
    expect((await lastAudit("talk.hide"))?.target).toBe(ID);
  });

  it("hiding a training keeps the record but takes it off the list", async () => {
    const t = await addTraining(boss, { trainerId: ID, trainees: ["200000000000000002"], subject: "x", notes: "x" });
    await hideTraining(boss, t.id);
    expect(await listTrainings()).toHaveLength(0);
    expect(await prisma.training.count()).toBe(1);
  });

  it("hiding what does not exist fails, and hiding twice changes nothing", async () => {
    await expect(hideTalk(boss, "nope")).rejects.toThrow();
    const t = await addTalk(boss, { discordId: ID, subject: "x", attendees: ["200000000000000002"], notes: "x" });
    await hideTalk(boss, t.id);
    await hideTalk({ id: "other", source: "WEB" }, t.id);
    expect((await prisma.staffTalk.findUnique({ where: { id: t.id } }))?.hiddenBy).toBe("boss");
    expect(await prisma.auditLog.count({ where: { action: "talk.hide" } })).toBe(1);
  });

  it("hiding sends nothing anywhere", () => {
    expect(routeAudit({ action: "talk.hide" }, {})).toBeNull();
    expect(routeAudit({ action: "training.hide" }, {})).toBeNull();
    expect(routeMirror({ action: "talk.hide" }, {})).toBeNull();
    expect(routeMirror({ action: "training.hide" }, {})).toBeNull();
  });

  it("notes never go to the main server's log channels", () => {
    expect(routeAudit({ action: "talk.add" }, {})).toBeNull();
    expect(routeAudit({ action: "training.add" }, {})).toBeNull();
  });

  it("only an active management member counts as management", async () => {
    expect(await isMgmtMember(ID)).toBe(false);
    await prisma.mgmtMember.create({ data: { discordId: ID, name: "M" } });
    expect(await isMgmtMember(ID)).toBe(true);
    await prisma.mgmtMember.update({ where: { discordId: ID }, data: { status: "REMOVED" } });
    expect(await isMgmtMember(ID)).toBe(false);
  });
});

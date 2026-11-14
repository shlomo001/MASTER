import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, addTalkNeed, lookupMember, seedRanks, syncMgmtMembers, waitingSummary, type Actor } from "../src/index.js";

/** בדיקת ID: כרטיס אחד על אדם. "מה מחכה לך": מה דורש טיפול בשבוע הקרוב */
const sys: Actor = { id: "system", source: "SYSTEM" };
const mgr: Actor = { id: "220000000000000099", source: "WEB" };
const U = {
  helper: "220000000000000001", admin: "220000000000000002", gone: "220000000000000003",
  stranger: "220000000000000004", mgmt: "220000000000000005",
};
const DAY = 86_400_000;
const NOW = new Date("2026-11-14T12:00:00Z");
const inDays = (n: number) => new Date(+NOW + n * DAY);
const sid = async (discordId: string) => (await prisma.staffMember.findUniqueOrThrow({ where: { discordId } })).id;

async function reset() {
  for (const t of ["talkNeed", "sitWatch", "staffTalk", "training", "blacklist", "rankHold", "leave", "warning", "mgmtWarning", "mgmtMember", "auditLog", "pendingAction", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany: () => Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}

beforeEach(async () => {
  await reset();
  await addStaff(sys, { discordId: U.helper, niceName: "דני", rankKey: "helper" });
  await addStaff(sys, { discordId: U.admin, niceName: "אלמוג", rankKey: "admin" });
  await addStaff(sys, { discordId: U.gone, niceName: "יוסי", rankKey: "helper" });
  await prisma.staffMember.update({ where: { discordId: U.gone }, data: { status: "REMOVED" } });
  await prisma.auditLog.create({ data: { actor: U.admin, source: "WEB", action: "staff.remove", target: U.gone, payload: { rank: "helper", reason: "לא פעיל" }, createdAt: inDays(-3) } });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("ID lookup", () => {
  it("an active staff member: rank, active warnings only, leave, hold, sits and talk", async () => {
    const id = await sid(U.helper);
    await prisma.warning.createMany({ data: [
      { staffId: id, type: "DOUBLE", reason: "פעילה", issuedBy: sys.id, expiresAt: inDays(5) },
      { staffId: id, type: "SINGLE", reason: "פגה", issuedBy: sys.id, expiresAt: inDays(-1) },
      { staffId: id, type: "SINGLE", reason: "הוסרה", issuedBy: sys.id, active: false },
    ] });
    await prisma.leave.create({ data: { staffId: id, fromDate: inDays(-1), toDate: inDays(2), approvedBy: sys.id } });
    await prisma.rankHold.create({ data: { staffId: id, reason: "התנהגות", by: sys.id, expiresAt: inDays(10) } });
    await prisma.sitWatch.createMany({ data: [
      { takerId: U.admin, takerRank: "admin", helperId: U.helper, helperRank: "helper", sits: 5, opinion: "x", weekStart: NOW },
      { takerId: U.admin, takerRank: "admin", helperId: U.helper, helperRank: "helper", sits: 7, opinion: "x", weekStart: NOW },
      { takerId: U.admin, takerRank: "admin", helperId: U.helper, helperRank: "helper", sits: 50, opinion: "x", weekStart: NOW, hiddenAt: NOW },
    ] });
    await addTalkNeed(mgr, { discordId: U.helper, reason: "צריך לדבר", serious: true });

    const r = await lookupMember(U.helper, { records: false, mgmt: false }, NOW);
    expect(r.state).toBe("staff");
    expect(r.staff).toMatchObject({ niceName: "דני", rankName: "הלפר" });
    expect(r.warnings.map((w) => w.reason)).toEqual(["פעילה"]);
    expect(r.leave).toMatchObject({ current: true });
    expect(r.rankHold).toMatchObject({ reason: "התנהגות" });
    expect(r.sits).toEqual({ watched: 12, took: 0 });
    expect(r.talkNeed).toMatchObject({ serious: true, reason: "צריך לדבר" });
    expect(r.blacklist.active).toBeNull();
    expect(r.records).toBeNull();
    expect(r.mgmt).toBeNull();
  });

  it("someone who was removed: when, by whom and why", async () => {
    const r = await lookupMember(U.gone, { records: false, mgmt: false }, NOW);
    expect(r.state).toBe("removed");
    expect(r.removals).toEqual([{ at: inDays(-3), by: U.admin, rank: "helper", reason: "לא פעיל" }]);
  });

  it("someone who was never on the staff, and is blacklisted", async () => {
    await prisma.blacklist.create({ data: { discordId: U.stranger, reason: "רמאות", by: sys.id, expiresAt: null } });
    const r = await lookupMember(U.stranger, { records: false, mgmt: false }, NOW);
    expect(r.state).toBe("never");
    expect(r.staff).toBeNull();
    expect(r.blacklist.active).toMatchObject({ reason: "רמאות" });
  });

  it("roll call records and management data only for those already allowed to see them", async () => {
    await prisma.staffTalk.create({ data: { discordId: U.helper, subject: "x", attendees: [U.admin], notes: "x", by: U.admin } });
    await prisma.training.create({ data: { trainerId: U.admin, trainees: [U.helper], subject: "x", notes: "x", by: U.admin } });
    await syncMgmtMembers([{ discordId: U.mgmt, name: "mgmt", role: { id: "900000000000000099", name: "מנהל קהילה", position: 20 } }]);
    const shut = await lookupMember(U.helper, { records: false, mgmt: false }, NOW);
    expect([shut.records, shut.mgmt]).toEqual([null, null]);
    const open = await lookupMember(U.helper, { records: true, mgmt: true }, NOW);
    expect(open.records).toEqual({ talks: 1, trainings: 1 });
    expect((await lookupMember(U.mgmt, { records: false, mgmt: false }, NOW)).mgmt).toBeNull();
    expect((await lookupMember(U.mgmt, { records: false, mgmt: true }, NOW)).mgmt).toMatchObject({ role: "מנהל קהילה", status: "ACTIVE", activeWarnings: 0 });
  });
});

describe("what's waiting", () => {
  it("talks (and how many are serious), holds and warnings ending in the next 7 days, and how many can be promoted", async () => {
    const id = await sid(U.helper);
    await addTalkNeed(mgr, { discordId: U.helper, reason: "a", serious: true });
    await addTalkNeed(mgr, { discordId: U.admin, reason: "b" });
    await prisma.rankHold.createMany({ data: [
      { staffId: id, reason: "בקרוב", by: sys.id, expiresAt: inDays(3) },
      { staffId: id, reason: "רחוק", by: sys.id, expiresAt: inDays(30) },
      { staffId: id, reason: "הוסר", by: sys.id, expiresAt: inDays(2), liftedAt: NOW },
    ] });
    await prisma.warning.createMany({ data: [
      { staffId: id, type: "SINGLE", reason: "יורדת", issuedBy: sys.id, expiresAt: inDays(6) },
      { staffId: id, type: "SINGLE", reason: "רחוקה", issuedBy: sys.id, expiresAt: inDays(20) },
      { staffId: id, type: "SINGLE", reason: "הוסרה", issuedBy: sys.id, expiresAt: inDays(1), active: false },
    ] });
    const w = await waitingSummary(NOW);
    expect(w.talks).toEqual({ open: 2, serious: 1 });
    expect(w.holdsEnding.map((h) => h.reason)).toEqual(["בקרוב"]);
    expect(w.warningsExpiring.map((x) => x.reason)).toEqual(["יורדת"]);
    expect(w.holdsEnding[0]).toMatchObject({ discordId: U.helper, niceName: "דני" });
    expect(typeof w.promoEligible).toBe("number");
  });
});

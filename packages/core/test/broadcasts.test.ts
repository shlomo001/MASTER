import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addStaff, broadcastDetail, broadcastNotice, cancelBroadcast, createBroadcast, dispatchDueBroadcasts, listBroadcasts, resolveBroadcast,
  seedRanks, sendBroadcastNow, BROADCAST_MAX_LATE_MS, type Actor, type BroadcastAudience,
} from "../src/index.js";

const sys: Actor = { id: "system", source: "SYSTEM" };
const ID = { boss: "100000000000000001", sa: "100000000000000002", admin: "100000000000000003", helper: "100000000000000004", away: "100000000000000005", m1: "100000000000000006", m2: "100000000000000007", gone: "100000000000000008", stranger: "100000000000000009" };
const boss: Actor = { id: ID.boss, source: "WEB" };
const aud = (a: Partial<BroadcastAudience>): BroadcastAudience => ({ allStaff: false, ranks: [], mgmt: false, ids: "", skipOnLeave: false, ...a });
const input = (a: Partial<BroadcastAudience>, sendAt: Date | null = null) => ({ title: "", text: "שלום {שם}", showSender: true, audience: aud(a), exclude: [], sendAt });
const can = { canMgmt: true };
const queued = async () => (await prisma.pendingAction.findMany({ where: { kind: "broadcast_dm" } })).length;

async function reset() {
  for (const t of ["broadcast", "pendingAction", "auditLog", "mgmtMember", "leave", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  await addStaff(sys, { discordId: ID.sa, niceName: "SA", rankKey: "senior_admin" });
  await addStaff(sys, { discordId: ID.admin, niceName: "Admin", rankKey: "admin" });
  await addStaff(sys, { discordId: ID.helper, niceName: "Helper", rankKey: "helper" });
  await addStaff(sys, { discordId: ID.away, niceName: "Away", rankKey: "helper" });
  await prisma.staffMember.update({ where: { discordId: ID.away }, data: { status: "ON_LEAVE" } });
  await addStaff(sys, { discordId: ID.gone, niceName: "Gone", rankKey: "helper" });
  await prisma.staffMember.update({ where: { discordId: ID.gone }, data: { status: "REMOVED" } });
  await prisma.mgmtMember.create({ data: { discordId: ID.m1, name: "M1", topRoleName: "מנהל קהילה", topRolePosition: 20 } });
  await prisma.mgmtMember.create({ data: { discordId: ID.m2, name: "M2", topRolePosition: 10 } });
  await prisma.mgmtMember.create({ data: { discordId: ID.boss, name: "Boss", topRolePosition: 30 } });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

const ids = (people: { discordId: string; skip: string | null }[]) => people.filter((p) => !p.skip).map((p) => p.discordId);

describe("broadcasts: who gets it", () => {
  it("by one or several ranks, all staff, management, everyone, pasted IDs", async () => {
    expect(ids(await resolveBroadcast(boss, aud({ ranks: ["helper"] }), can))).toEqual([ID.away, ID.helper]);
    expect(ids(await resolveBroadcast(boss, aud({ ranks: ["helper", "senior_admin"] }), can))).toEqual([ID.sa, ID.away, ID.helper]);
    expect(ids(await resolveBroadcast(boss, aud({ allStaff: true }), can))).toEqual([ID.sa, ID.admin, ID.away, ID.helper]);
    // הנהלה: לפי גובה הרול. את עצמך לא
    const mgmt = await resolveBroadcast(boss, aud({ mgmt: true }), can);
    expect(ids(mgmt)).toEqual([ID.m1, ID.m2]);
    expect(mgmt.find((p) => p.discordId === ID.boss)?.skip).toBe("זה אתה");
    expect(ids(await resolveBroadcast(boss, aud({ allStaff: true, mgmt: true }), can))).toHaveLength(6);
    // מודבקים: בכל פורמט. מי שלא בצוות ולא בהנהלה, או שהוסר, לא מקבל
    const pasted = await resolveBroadcast(boss, aud({ ids: `1. ${ID.admin}\n<@${ID.m2}> ${ID.stranger} ${ID.gone} ${ID.admin}` }), can);
    expect(pasted.map((p) => [p.discordId, p.skip])).toEqual([
      [ID.admin, null], [ID.m2, null], [ID.stranger, "לא בצוות ולא בהנהלה"], [ID.gone, "לא בצוות ולא בהנהלה"],
    ]);
  });

  it("skip on leave; no management without the permission; the same rank rule as a direct message", async () => {
    expect(ids(await resolveBroadcast(boss, aud({ ranks: ["helper"], skipOnLeave: true }), can))).toEqual([ID.helper]);
    const noMgmt = await resolveBroadcast(boss, aud({ mgmt: true, ids: ID.m1 }), { canMgmt: false });
    expect(noMgmt.every((p) => p.skip)).toBe(true);
    expect(noMgmt.find((p) => p.discordId === ID.m1)?.skip).toBe("אין לך הרשאה לשלוח להנהלה");
    // אדמין שולח: רק למי שמתחתיו
    const admin: Actor = { id: ID.admin, source: "WEB" };
    const r = await resolveBroadcast(admin, aud({ allStaff: true }), can);
    expect(ids(r)).toEqual([ID.away, ID.helper]);
    expect(r.find((p) => p.discordId === ID.sa)?.skip).toBe("דרגה שווה או גבוהה משלך");
  });
});

describe("broadcasts: send now", () => {
  it("one queue job per recipient, one log, removed by hand not sent, the name goes in the text", async () => {
    const r = await createBroadcast(boss, { ...input({ ranks: ["helper"], mgmt: true }), exclude: [ID.away] }, can);
    expect(r).toMatchObject({ status: "SENT", queued: 3 });
    expect(await queued()).toBe(3);
    const d = await broadcastDetail(r.id);
    expect(d.recipients.map((x) => x.discordId).sort()).toEqual([ID.helper, ID.m1, ID.m2].sort());
    expect(d.audience).toBe("דרגות: הלפר · הנהלה · 1 הוסרו ידנית");
    const log = await prisma.auditLog.findMany({ where: { action: { startsWith: "staff.message" } } });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: "staff.message.broadcast", actor: ID.boss });
    // שמות ההנהלה לא נכנסים ללוג, רק מספר
    expect(log[0]!.payload).toMatchObject({ mgmt: 2, to: [{ id: ID.helper, name: "Helper" }] });
    const n = broadcastNotice(d, "Helper");
    expect(n).toMatchObject({ title: "📨 הודעה מההנהלה", description: "שלום Helper", fields: [{ name: "נשלח על ידי", value: `<@${ID.boss}>` }] });
    expect(broadcastNotice({ ...d, showSender: false }, "x").fields).toEqual([]);
  });

  it("refuses an empty message, nobody to send to, and a time in the past", async () => {
    await expect(createBroadcast(boss, { ...input({ allStaff: true }), text: "  " }, can)).rejects.toThrow("ריקה");
    await expect(createBroadcast(boss, input({ ids: ID.stranger }), can)).rejects.toThrow("אין למי לשלוח");
    await expect(createBroadcast(boss, input({ mgmt: true }), { canMgmt: false })).rejects.toThrow("אין למי לשלוח");
    await expect(createBroadcast(boss, input({ allStaff: true }, new Date(Date.now() - 60_000)), can)).rejects.toThrow("עבר");
    await expect(createBroadcast(boss, input({ allStaff: true }, new Date(Date.now() + 100 * 86_400_000)), can)).rejects.toThrow("90");
    expect(await prisma.broadcast.count()).toBe(0);
  });
});

describe("broadcasts: scheduled", () => {
  const t0 = new Date("2026-12-24T10:00:00Z");
  const at = new Date(+t0 + 3_600_000);

  it("waits for the time, goes out once (safe to run twice), and skips who left meanwhile", async () => {
    const r = await createBroadcast(boss, input({ ranks: ["admin", "helper"] }, at), can, t0);
    expect(r.status).toBe("SCHEDULED");
    expect(await queued()).toBe(0);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: "staff.message.schedule" } })).payload).toMatchObject({ sendAt: at.toISOString() });
    expect(await dispatchDueBroadcasts(new Date(+at - 1000))).toEqual({ sent: [], expired: [] });
    expect((await listBroadcasts())[0]).toMatchObject({ status: "SCHEDULED", counts: { PENDING: 3 } });

    await prisma.staffMember.update({ where: { discordId: ID.admin }, data: { status: "REMOVED" } });
    const now = new Date(+at + 30_000);
    const [a, b] = await Promise.all([dispatchDueBroadcasts(now), dispatchDueBroadcasts(now)]);
    expect([...a.sent, ...b.sent]).toEqual([r.number]);
    expect(await queued()).toBe(2);
    const d = await broadcastDetail(r.id);
    expect(d).toMatchObject({ status: "SENT", sentAt: now });
    expect(d.recipients.find((x) => x.discordId === ID.admin)).toMatchObject({ status: "SKIPPED", error: "כבר לא בצוות" });
    expect(await dispatchDueBroadcasts(new Date(+now + 60_000))).toEqual({ sent: [], expired: [] });
    expect(await queued()).toBe(2);
  });

  it("too late (bot was down): cancelled, not sent, and reported", async () => {
    const r = await createBroadcast(boss, input({ allStaff: true }, at), can, t0);
    const res = await dispatchDueBroadcasts(new Date(+at + BROADCAST_MAX_LATE_MS + 60_000));
    expect(res.sent).toEqual([]);
    expect(res.expired).toMatchObject([{ number: r.number, by: ID.boss }]);
    expect(await queued()).toBe(0);
    expect(await broadcastDetail(r.id)).toMatchObject({ status: "CANCELLED", cancelledBy: "system" });
  });

  it("cancel before the time; send now; neither works twice", async () => {
    const r1 = await createBroadcast(boss, input({ allStaff: true }, at), can, t0);
    await cancelBroadcast(boss, r1.id, t0);
    await expect(cancelBroadcast(boss, r1.id, t0)).rejects.toThrow("כבר נשלחה");
    expect(await dispatchDueBroadcasts(new Date(+at + 1000))).toEqual({ sent: [], expired: [] });
    expect((await broadcastDetail(r1.id)).recipients.every((x) => x.status === "SKIPPED")).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "staff.message.cancel", actor: ID.boss } })).toBe(1);

    const r2 = await createBroadcast(boss, input({ ranks: ["helper"] }, at), can, t0);
    await sendBroadcastNow(boss, r2.id, t0);
    expect(await queued()).toBe(2);
    await expect(sendBroadcastNow(boss, r2.id, t0)).rejects.toThrow("כבר נשלחה");
    await expect(cancelBroadcast(boss, r2.id, t0)).rejects.toThrow("כבר נשלחה");
  });
});

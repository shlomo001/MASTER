import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, seedRanks, setRank, updateSettings, type Actor, type RoleLevel } from "../src/index.js";

/** עקיפת דרגות: אפשר לתת רק דרגה שנמוכה מהמבצע, ואי אפשר לצרף את עצמך. הבעלים והמערכת פטורים. */
const sys: Actor = { id: "system", source: "SYSTEM" };
const web = (id: string): Actor => ({ id, source: "WEB" });
const R = { helper: "role-helper", mod: "role-mod", admin: "role-admin", senior: "role-senior" };
const POS: Record<string, number> = { [R.helper]: 2, [R.mod]: 3, [R.admin]: 4, [R.senior]: 5, "role-mgr": 8 };
/** גובה לפי הרול הכי גבוה, כמו שהבוט וה-API מחשבים */
const levelOf = (topRoleId: string, owner = false): RoleLevel => ({
  owner, topRoleId, atLeast: (roleId) => POS[topRoleId]! >= POS[roleId]!,
});

async function reset() {
  await prisma.auditLog.deleteMany();
  await prisma.staffMember.deleteMany();
  await prisma.rankConfig.deleteMany();
  await prisma.setting.deleteMany();
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  await prisma.rankConfig.update({ where: { key: "helper" }, data: { roleId: R.helper } });
  await prisma.rankConfig.update({ where: { key: "moderator" }, data: { roleId: R.mod } });
  await prisma.rankConfig.update({ where: { key: "admin" }, data: { roleId: R.admin } });
  await prisma.rankConfig.update({ where: { key: "senior_admin" }, data: { roleId: R.senior } });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

const add = (id: string, rankKey: string) => addStaff(sys, { discordId: id, niceName: id, rankKey, activity: "ACTIVE" });

describe("granting a rank", () => {
  it("a manager outside the staff cannot add themselves at the top rank", async () => {
    await expect(addStaff(web("mgr"), { discordId: "mgr", niceName: "m", rankKey: "senior_admin" }, undefined, { level: levelOf("role-mgr") }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await prisma.staffMember.count({ where: { discordId: "mgr" } })).toBe(0);
  });

  it("a manager outside the staff can add others only below their own role", async () => {
    const level = levelOf(R.admin);
    await addStaff(web("mgr"), { discordId: "low", niceName: "l", rankKey: "moderator" }, undefined, { level });
    expect(await prisma.staffMember.count({ where: { discordId: "low" } })).toBe(1);
    for (const rankKey of ["admin", "senior_admin"]) {
      await expect(addStaff(web("mgr"), { discordId: `x-${rankKey}`, niceName: "x", rankKey }, undefined, { level }))
        .rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("a mid-rank member cannot promote someone to their rank or above", async () => {
    await add("mid", "admin");
    await add("low", "helper");
    const level = levelOf(R.admin);
    for (const rankKey of ["admin", "senior_admin"]) {
      await expect(setRank(web("mid"), "low", rankKey, undefined, { level, confirmInactive: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    const r = await setRank(web("mid"), "low", "moderator", undefined, { level, confirmInactive: true });
    expect(r.rank.key).toBe("moderator");
  });

  it("without knowing the actor's role: only by their staff rank, and an outsider is refused", async () => {
    await add("mid", "admin");
    await add("low", "helper");
    await expect(setRank(web("mid"), "low", "admin", undefined, { confirmInactive: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await setRank(web("mid"), "low", "moderator", undefined, { confirmInactive: true })).rank.key).toBe("moderator");
    await expect(setRank(web("outsider"), "low", "helper", undefined, { confirmInactive: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(addStaff(web("outsider"), { discordId: "new", niceName: "n", rankKey: "helper" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("the owner and the system are exempt", async () => {
    await addStaff(web("own"), { discordId: "own", niceName: "o", rankKey: "senior_admin" }, undefined, { level: levelOf("role-mgr", true) });
    await add("low", "helper");
    expect((await setRank(sys, "low", "senior_admin", undefined, { confirmInactive: true })).rank.key).toBe("senior_admin");
  });

  it("follows the rank-blocking setting", async () => {
    await updateSettings({ blockSameOrHigherRank: false });
    await add("low", "helper");
    expect((await setRank(web("anyone"), "low", "senior_admin", undefined, { confirmInactive: true })).rank.key).toBe("senior_admin");
  });
});

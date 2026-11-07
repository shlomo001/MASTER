import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GuildMember } from "discord.js";
import { prisma } from "@ng/db";
import { updateSettings } from "@ng/core";
import { can, canManage, commandPerm } from "../src/access.js";
import { setOverrides } from "../src/env.js";

/** מי משתמש בפקודות ובכפתורים: לפי מטריצת ההרשאות. בלי הגדרה: רול הניהול. הבעלים: הכול. */
const member = (id: string, roles: string[]) => ({ id, roles: { cache: new Map(roles.map((r) => [r, {}])) } }) as unknown as GuildMember;
const SUP = "777000000000000001";

beforeEach(async () => { await prisma.setting.deleteMany(); });
afterEach(() => { delete process.env.OWNER_IDS; setOverrides({ managerRoleId: null }); });
afterAll(async () => { await prisma.setting.deleteMany(); await prisma.$disconnect(); });

describe("who can manage", () => {
  it("the management role (default matrix)", async () => {
    setOverrides({ managerRoleId: "MGR" });
    expect(await canManage(member("1", ["MGR"]))).toBe(true);
    expect(await canManage(member("2", ["OTHER"]))).toBe(false);
  });

  it("the owner, even before a management role exists", async () => {
    process.env.OWNER_IDS = "1379211585104511044, 42";
    expect(await canManage(member("1379211585104511044", []))).toBe(true);
    expect(await canManage(member("42", []))).toBe(true);
    expect(await canManage(member("7", []))).toBe(false);
    expect(await canManage(null)).toBe(false);
  });

  it("per action, from the matrix", async () => {
    setOverrides({ managerRoleId: "MGR" });
    await updateSettings({ permissions: { view: ["MGR", SUP], warnings: [SUP] } });
    expect(await can(member("3", [SUP]), "warnings")).toBe(true);
    expect(await can(member("3", [SUP]), "blacklist")).toBe(false);
    expect(await can(member("1", ["MGR"]), "warnings")).toBe(false);
    expect(await can(member("1", ["MGR"]), "blacklist")).toBe(true);
  });
});

describe("what each command needs", () => {
  it.each([
    ["staff", "list", "view"], ["staff", "add", "staff.add"], ["staff", "setrank", "staff.rank"], ["staff", "note", "staff.edit"],
    ["staff", "remove", "staff.remove"], ["warn", "give", "warnings"], ["warn", "list", "view"], ["leave", "add", "absences"],
    ["leave", "request", null], ["leave", "requests", "view"], ["blacklist", "add", "blacklist"], ["blacklist", "remove", "blacklist"],
    ["blacklist", "lock", "blacklist.lock"], ["blacklist", "unlock", "blacklist.lock"],
    ["blacklist", "list", ["blacklist", "blacklist.lock"]], ["blacklist", "check", "view"],
    ["rankhold", "add", "rankhold"], ["rankhold", "remove", "rankhold"], ["rankhold", "lock", "rankhold.lock"], ["rankhold", "unlock", "rankhold.lock"],
    ["rankhold", "list", "view"], ["config", "show", "view"], ["config", "rank", "settings"], ["activity", "import", "activity"],
    ["activity", "status", "view"], ["promo", "eligible", "view"], ["sync", null, "maintenance"], ["status", null, "system"],
    ["report", null, "view"], ["help", null, "view"], ["sits", "panel", "maintenance"],
  ])("/%s %s → %s", (cmd, sub, perm) => expect(commandPerm(cmd as string, sub as string | null)).toEqual(perm));

  it("a list of keys means any one of them", async () => {
    setOverrides({ managerRoleId: "MGR" });
    await updateSettings({ permissions: { blacklist: [], "blacklist.lock": [SUP] } });
    expect(await can(member("3", [SUP]), ["blacklist", "blacklist.lock"])).toBe(true);
    expect(await can(member("1", ["MGR"]), ["blacklist", "blacklist.lock"])).toBe(false);
  });
});

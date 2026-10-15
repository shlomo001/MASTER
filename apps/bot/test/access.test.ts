import { afterEach, describe, expect, it } from "vitest";
import type { GuildMember } from "discord.js";
import { canManage } from "../src/access.js";
import { setOverrides } from "../src/env.js";

/** מי משתמש בפקודות ההנהלה: מי שיש לו את רול הניהול של הבוט, וגם הבעלים (OWNER_IDS), גם לפני שהרול נוצר. */
const member = (id: string, roles: string[]) => ({ id, roles: { cache: new Map(roles.map((r) => [r, {}])) } }) as unknown as GuildMember;

afterEach(() => { delete process.env.OWNER_IDS; setOverrides({ managerRoleId: null }); });

describe("who can manage", () => {
  it("the management role", () => {
    setOverrides({ managerRoleId: "MGR" });
    expect(canManage(member("1", ["MGR"]))).toBe(true);
    expect(canManage(member("2", ["OTHER"]))).toBe(false);
  });

  it("the owner, even before a management role exists", () => {
    process.env.OWNER_IDS = "1379211585104511044, 42";
    expect(canManage(member("1379211585104511044", []))).toBe(true);
    expect(canManage(member("42", []))).toBe(true);
    expect(canManage(member("7", []))).toBe(false);
    expect(canManage(null)).toBe(false);
  });
});

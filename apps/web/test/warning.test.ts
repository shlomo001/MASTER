import { describe, expect, it } from "vitest";
import { EMPTY_WARNING, findStaff, warningBody } from "../src/lib/warning";

const staff = [
  { discordId: "1418260268437471402", niceName: "דני" },
  { discordId: "1418260268437471403", niceName: "יוסי" },
];

describe("findStaff", () => {
  it("finds the staff member by a pasted ID, a mention or a profile link", () => {
    expect(findStaff(staff, "1418260268437471403")?.niceName).toBe("יוסי");
    expect(findStaff(staff, " <@1418260268437471402> ")?.niceName).toBe("דני");
    expect(findStaff(staff, "https://discord.com/users/1418260268437471403")?.niceName).toBe("יוסי");
  });

  it("is null for someone not in the staff list, a partial ID or while the list loads", () => {
    expect(findStaff(staff, "1418260268437471499")).toBeNull();
    expect(findStaff(staff, "14182602")).toBeNull();
    expect(findStaff(undefined, "1418260268437471402")).toBeNull();
  });
});

describe("warningBody", () => {
  const base = { ...EMPTY_WARNING, reason: "איחור", detail: "הסבר", notes: "xxx" };

  it("sends the same fields as the staff profile form", () => {
    expect(warningBody(base)).toEqual({ reason: "איחור", detail: "הסבר", notes: "xxx", type: "SINGLE" });
  });

  it("maps each expiry choice", () => {
    expect(warningBody({ ...base, expiry: "days", days: 14 })).toMatchObject({ days: 14 });
    expect(warningBody({ ...base, expiry: "until", until: "2026-12-01" })).toMatchObject({ until: "2026-12-01" });
    expect(warningBody({ ...base, expiry: "never" })).toMatchObject({ days: 0 });
    expect(warningBody({ ...base, expiry: "default", days: 14 })).not.toHaveProperty("days");
  });
});

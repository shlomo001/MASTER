import { describe, expect, it } from "vitest";
import { searchMembers } from "../src/lib/memberSearch";

const members = [
  { discordId: "123456789012345678", niceName: "דני", rankName: "הלפר" },
  { discordId: "223456789012345678", niceName: "Danny", rankName: "אדמין" },
  { discordId: "323456789012345678", niceName: "אורי", rankName: "מודרייטור" },
];

describe("finding a staff member to add", () => {
  it("empty: everyone", () => {
    expect(searchMembers(members, "  ").list).toHaveLength(3);
  });

  it("by part of the name, any case", () => {
    expect(searchMembers(members, "dan").list.map((m) => m.niceName)).toEqual(["Danny"]);
    expect(searchMembers(members, "דנ").list.map((m) => m.niceName)).toEqual(["דני"]);
  });

  it("a full Discord ID, a mention or a profile link picks the member right away", () => {
    for (const q of ["323456789012345678", "<@323456789012345678>", "https://discord.com/users/323456789012345678"]) {
      expect(searchMembers(members, q)).toEqual({ list: [members[2]], pick: "323456789012345678" });
    }
  });

  it("an ID that isn't on the staff: nobody, and nothing picked", () => {
    expect(searchMembers(members, "999999999999999999")).toEqual({ list: [], pick: null });
  });

  it("part of an ID narrows the list", () => {
    expect(searchMembers(members, "22345").list.map((m) => m.niceName)).toEqual(["Danny"]);
  });
});

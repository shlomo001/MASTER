import { describe, expect, it } from "vitest";
import { searchMembers } from "../src/lib/memberSearch";

const members = [
  { discordId: "160000000000000001", niceName: "דני", rankName: "הלפר" },
  { discordId: "160000000000000002", niceName: "Danny", rankName: "אדמין" },
  { discordId: "160000000000000003", niceName: "אורי", rankName: "מודרייטור" },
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
    for (const q of ["160000000000000003", "<@160000000000000003>", "https://discord.com/users/160000000000000003"]) {
      expect(searchMembers(members, q)).toEqual({ list: [members[2]], pick: "160000000000000003" });
    }
  });

  it("an ID that isn't on the staff: nobody, and nothing picked", () => {
    expect(searchMembers(members, "999999999999999999")).toEqual({ list: [], pick: null });
  });

  it("part of an ID narrows the list", () => {
    expect(searchMembers(members, "0000002").list.map((m) => m.niceName)).toEqual(["Danny"]);
  });
});

import { describe, expect, it } from "vitest";
import { searchAll, type PaletteSources } from "../src/lib/palette";

const src: PaletteSources = {
  pages: [
    { to: "/admin/warnings", label: "אזהרות", icon: "⚠️" },
    { to: "/records", label: "התפקדויות", icon: "📋" },
    { to: "/commands", label: "פקודות", icon: "📖" },
  ],
  staff: [
    { discordId: "160000000000000001", niceName: "Ariel", rankName: "אדמין" },
    { discordId: "160000000000000002", niceName: "Gabriel", rankName: "הלפר" },
  ],
  commands: [{ id: "c1", cmd: "/jail {id} {time}", description: "כליאת שחקן", group: "ענישה" }],
};

describe("global search", () => {
  it("empty query shows pages only", () => {
    expect(searchAll(src, "").map((h) => h.kind)).toEqual(["page", "page", "page"]);
  });

  it("finds pages, staff and commands, word starts first", () => {
    expect(searchAll(src, "אזהר")[0]).toMatchObject({ kind: "page", to: "/admin/warnings" });
    expect(searchAll(src, "riel").filter((h) => h.kind === "staff").map((h) => h.title)).toEqual(["Ariel", "Gabriel"]);
    expect(searchAll(src, "gab").filter((h) => h.kind === "staff").map((h) => h.title)).toEqual(["Gabriel"]);
    expect(searchAll(src, "jail")).toEqual([expect.objectContaining({ kind: "command", to: "/commands?q=jail" })]);
    expect(searchAll(src, "כליאת")[0]?.kind).toBe("command");
  });

  it("a Discord ID or mention finds exactly that person", () => {
    const hits = searchAll(src, "<@160000000000000002>");
    expect(hits).toEqual([expect.objectContaining({ kind: "staff", to: "/admin/staff/160000000000000002" })]);
  });

  it("nothing matches", () => {
    expect(searchAll(src, "zzz")).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { blockMissing, blockText, idsIn, mentions, MISSING, talkText, teleportMissing, teleportText, trainingText } from "../src/lib/records";

const A = "123456789012345678", B = "876543210987654321";

describe("record texts for Discord", () => {
  it("finds IDs in mentions, links and plain numbers, without duplicates", () => {
    expect(idsIn(`<@${A}> ${B} <@!${A}>`)).toEqual([A, B]);
    expect(idsIn("12345")).toEqual([]);
  });

  it("turns IDs into mentions and keeps plain names", () => {
    expect(mentions(`${A}, ${B}`)).toBe(`<@${A}> <@${B}>`);
    expect(mentions(" Moshe_Cohen ")).toBe("Moshe_Cohen");
    expect(mentions("  ")).toBe(MISSING);
  });

  it("block: full text and what is still missing", () => {
    const f = { by: A, player: B, kind: "נשקים" as const, reason: "ירי ברספאון" };
    expect(blockText(f)).toBe(
      `**התפקדות חסימה**\nתיוג ההנהלה שביצעה: <@${A}>\nתיוג השחקן: <@${B}>\nסוג החסימה: נשקים\nסיבה מפורטת: ירי ברספאון`,
    );
    expect(blockMissing(f)).toEqual([]);
    expect(blockMissing({ by: "", player: "", kind: "", reason: "" })).toHaveLength(4);
    expect(blockText({ by: "", player: "", kind: "", reason: "" })).toContain(`סוג החסימה: ${MISSING}`);
  });

  it("talk and training", () => {
    expect(talkText({ discordId: A, subject: "איחורים", attendees: B, notes: "xxx" })).toContain(`נכחו: <@${B}>`);
    expect(trainingText({ trainerId: "", trainees: `${A} ${B}`, subject: "הדרכה", notes: "xxx" }, B)).toContain(`העביר: <@${B}>`);
    expect(trainingText({ trainerId: A, trainees: B, subject: "הדרכה", notes: "xxx" }, B)).toContain(`העביר: <@${A}>`);
  });
});

describe("teleport record", () => {
  const base = { by: A, reason: "באג", justified: "החזר אחרי באג", items: [{ name: "radio", qty: "2" }], where: "בשרת" as const, to: B };

  it("one item inline, several items as a list", () => {
    expect(teleportText(base)).toContain("מה שוגר: radio x2");
    const many = teleportText({ ...base, items: [{ name: "radio", qty: "2" }, { name: "money", qty: "" }, { name: " ", qty: "5" }] });
    expect(many).toContain("מה שוגר:\n- radio x2\n- money\nאיפה בוצע: בשרת");
    expect(teleportMissing(base)).toEqual([]);
  });

  it("missing fields", () => {
    const empty = { by: "", reason: "", justified: "", items: [{ name: "", qty: "" }], where: "" as const, to: "" };
    expect(teleportMissing(empty)).toHaveLength(6);
    expect(teleportText(empty)).toContain(`מה שוגר: ${MISSING}`);
  });
});

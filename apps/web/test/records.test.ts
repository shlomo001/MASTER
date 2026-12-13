import { describe, expect, it } from "vitest";
import { blockMissing, blockText, idsIn, mentions, MISSING, talkText, teleportItems, teleportMissing, teleportText, trainingText } from "../src/lib/records";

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
  const base = { by: A, reason: "באג", detail: "החזר אחרי באג", items: [{ name: "radio", qty: "2" }], to: B, where: "בשרת" };

  it("the channel format, one item inline and several as a list", () => {
    expect(teleportText(base)).toBe(
      `שם ההנהלה ששיגר: <@${A}>\nסיבה: באג\nסיבה מפורטת: החזר אחרי באג\nמה שוגר: radio x2\nלמי שוגר: <@${B}>\nאיפה בוצע ההחזר: בשרת`,
    );
    const many = { ...base, items: [{ name: "radio", qty: "2" }, { name: "money", qty: "" }, { name: " ", qty: "5" }] };
    expect(teleportText(many)).toContain("מה שוגר:\n- radio x2\n- money\nלמי שוגר");
    expect(teleportItems(many)).toBe("radio x2\nmoney");
    expect(teleportMissing(base)).toEqual([]);
  });

  it("missing fields are listed", () => {
    const empty = { by: "", reason: "", detail: "", items: [{ name: "", qty: "" }], to: "", where: "" };
    expect(teleportMissing(empty)).toHaveLength(6);
    expect(teleportText(empty)).toContain(`מה שוגר: ${MISSING}`);
  });
});

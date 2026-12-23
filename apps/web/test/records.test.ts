import { describe, expect, it } from "vitest";
import { announceMissing, blockMissing, blockText, emptyAnnounce, emptyEventRecord, eventAnnounceText, eventRecordMissing, eventRecordText, idsIn, mentions, MISSING, talkSummaryText, talkText, teleportItems, teleportMissing, teleportText, trainingText } from "../src/lib/records";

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

describe("events", () => {
  it("announcement follows the template", () => {
    const t = eventAnnounceText({ ...emptyAnnounce(), time: "20:00", name: "סומו" });
    expect(t.split("\n")[0]).toBe(":nglogo: !!! שחקנים יקרים צהרים טובים");
    expect(t).toContain("━━━ היום בשעה 20:00 יתקיים איוונט סומו ━━━");
    expect(t).toContain("מקום ראשון - 75 אלף 🥇\nמקום שני - 50 אלף 🥈\nמקום שלישי - 25 אלף 🥉\nחוקי האיוונט | 📑\n\n* שוטרים");
    expect(t.endsWith("|| @everyone ||")).toBe(true);
    expect(announceMissing({ ...emptyAnnounce(), time: "20:00", name: "סומו" })).toEqual([]);
  });

  it("announcement without prizes, rules or everyone", () => {
    const t = eventAnnounceText({ ...emptyAnnounce(), prizes: ["", "", ""], rules: "  ", everyone: false });
    expect(t).not.toContain("פרסים");
    expect(t).not.toContain("חוקי");
    expect(t).not.toContain("everyone");
    expect(announceMissing(emptyAnnounce())).toEqual(["שעה", "שם האיוונט"]);
  });

  it("event record in the channel format", () => {
    const f = { ...emptyEventRecord(`${A} ${B}`), name: "סומו", start: "20:00", end: "21:00", notice: "איוונט ספונטני", prize: "150 אלף" };
    const t = eventRecordText(f);
    expect(t.split("\n")[0]).toBe(`תיוג חברי ההנהלה שנכחו באיוונט: <@${A}> <@${B}>`);
    expect(t).toContain("האם ניתנה התראה מראש בדיסקורד על האיוונט / איוונט ספונטני למי בשרת: איוונט ספונטני");
    expect(t).toContain(`תיוג חברי הצוות שנכחו באיוונט: ${MISSING}`);
    expect(t).toContain("סכום הפרס שניתן למנצחים (סכום כולל): 150 אלף");
    expect(eventRecordMissing(f)).toEqual(["חברי הצוות שנכחו", "הסבר", "מה שוגר"]);
  });
});

describe("personal talk summary", () => {
  it("follows the management format, and says when there are no management notes", () => {
    const text = talkSummaryText("דני", { raised: "הכול טוב", mgmtNotes: "", summary: "ממשיך כרגיל" });
    expect(text).toBe([
      "### סיכום שיחה אישית ומשמעת | דני", "", "**דברים שעלו בשיחה:**", "הכול טוב", "", "**הערות הנהלה:**", "אין", "", "**סיכום:**", "ממשיך כרגיל",
    ].join("\n"));
  });

  it("marks what is still missing", () => {
    expect(talkSummaryText("", { raised: " ", mgmtNotes: "x", summary: "" })).toContain(`| ${MISSING}`);
  });
});

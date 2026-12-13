import { describe, expect, it } from "vitest";
import { parseUserIds, renderMirror, routeMirror } from "../src/mirror.js";

const levels = { helper: 1, moderator: 2, admin: 3 };
const ranks = { helper: "הלפר", moderator: "מוד", admin: "אדמין" };
const route = (action: string, payload?: object) => routeMirror({ action, payload }, levels);
const render = (action: string, payload: object, target = "111111111111111111", createdAt = new Date("2026-11-01T10:00:00Z")) =>
  renderMirror({ action, target, payload, createdAt }, levels, ranks, "999999999999999999")!;

describe("routeMirror", () => {
  it("each kind goes to its own channel", () => {
    expect(route("warn.give")).toBe("warnings");
    expect(route("mgmt.warn.give")).toBe("mgmtWarnings");
    expect(route("blacklist.add")).toBe("blacklist");
    expect(route("talk.add")).toBe("talks");
    expect(route("training.add")).toBe("trainings");
    expect(route("teleport.add")).toBe("teleports");
    expect(route("event.add")).toBe("events");
  });

  it("a rank change splits by level", () => {
    expect(route("staff.setrank", { from: "helper", to: "admin", reason: "x" })).toBe("promote");
    expect(route("staff.setrank", { from: "admin", to: "moderator", reason: "x" })).toBe("demote");
  });

  it("a change with no form behind it stays out, on purpose", () => {
    expect(route("staff.setrank", { from: "helper", to: "admin" })).toBeNull();
    expect(route("staff.setrank", { from: "admin", to: "helper" })).toBeNull();
    expect(route("staff.remove", { rank: "admin" })).toBeNull();
  });

  it("removal from staff is sent as a demotion", () => {
    expect(route("staff.remove", { rank: "admin", newRole: "שחקן", reason: "x" })).toBe("demote");
  });

  it("everything else stays out", () => {
    for (const a of ["rankhold.add", "warn.remove", "warn.expire", "mgmt.warn.remove", "mgmt.warn.expire", "blacklist.lift", "blacklist.expire", "staff.add", "channel.archive", "auth.login", "leave.add"]) {
      expect(route(a)).toBeNull();
    }
  });
});

describe("renderMirror", () => {
  it("warning, in the owner's exact format", () => {
    const m = render("warn.give", { rank: "helper", reason: "חוסר פעילות", detail: "לא פעיל", notes: "xxx", expiresAt: "2026-12-01T10:00:00Z" });
    expect(m.content).toBe([
      "תיוג החבר צוות: <@111111111111111111>",
      "תפקיד נוכחי: הלפר",
      "סיבת האזהרה: חוסר פעילות",
      "הסבר מפורט: לא פעיל",
      "תאריך קבלת האזהרה: 01.11.26",
      "תאריך תום האזהרה: 01.12.26",
      "הערות: xxx",
    ].join("\n"));
    expect(m.users).toEqual(["111111111111111111"]);
    expect(m.roles).toEqual([]);
  });

  it("warning with no expiry says so", () => {
    expect(render("warn.give", { reason: "x", expiresAt: null }).content).toContain("תאריך תום האזהרה: ללא תפוגה");
  });

  it("blacklist tags the member, the approver and the management role", () => {
    const m = render("blacklist.add", { reason: "ציטר", expiresAt: null, notes: "xxx", approvedBy: "222222222222222222" });
    expect(m.content).toBe([
      "חבר הצוות: <@111111111111111111>",
      "סיבת הבלאקליסט: ציטר",
      "משך הבלאקליסט: תמידי",
      "הערות: xxx",
      "אישור: <@222222222222222222>",
      "<@&999999999999999999>",
    ].join("\n"));
    expect(m.users).toEqual(["111111111111111111", "222222222222222222"]);
    expect(m.roles).toEqual(["999999999999999999"]);
  });

  it("blacklist with an end date shows the date", () => {
    expect(render("blacklist.add", { reason: "x", expiresAt: "2026-12-01T10:00:00Z" }).content).toContain("משך הבלאקליסט: עד 01.12.26");
  });

  it("demotion inside the staff", () => {
    expect(render("staff.setrank", { from: "admin", to: "moderator", reason: "ים טעויות", notes: "xxx" }).content).toBe([
      "תיוג חבר הצוות : <@111111111111111111>",
      "תפקיד נוכחי : אדמין",
      "תפקיד חדש : מוד",
      "סיבת ההורדה : ים טעויות",
      "הערות : xxx",
    ].join("\n"));
  });

  it("removal from staff is a demotion to the chosen role", () => {
    expect(render("staff.remove", { rank: "moderator", newRole: "אזרח", reason: "עפה", notes: "xxx" }).content).toBe([
      "תיוג חבר הצוות : <@111111111111111111>",
      "תפקיד נוכחי : מוד",
      "תפקיד חדש : אזרח",
      "סיבת ההורדה : עפה",
      "הערות : xxx",
    ].join("\n"));
  });

  it("promotion", () => {
    expect(render("staff.setrank", { from: "helper", to: "moderator", reason: "העלאה בדרגה", notes: "XXX" }).content).toBe([
      "תיוג החבר צוות: <@111111111111111111>",
      "תפקיד קודם: הלפר",
      "תפקיד חדש: מוד",
      "סיבת הקידום: העלאה בדרגה",
      "הערות: XXX",
    ].join("\n"));
  });

  it("management warning, with a long date format and free text end", () => {
    const m = render("mgmt.warn.give", { role: "מנהל שרת", reason: "ניצול גישות", expiryText: "החלטה של ההנהלה", expiresAt: null }, "111111111111111111", new Date("2026-10-18T10:00:00Z"));
    expect(m.content).toBe([
      "תיוג חבר ההנהלה: <@111111111111111111>",
      "תפקיד נוכחי: מנהל שרת",
      "סיבת האזהרה: ניצול גישות",
      "תאריך קבלת האזהרה: 18/10/2026",
      "תאריך תום האזהרה: החלטה של ההנהלה",
    ].join("\n"));
  });

  it("management warning with a date", () => {
    expect(render("mgmt.warn.give", { role: "x", reason: "y", expiresAt: "2026-12-01T10:00:00Z" }).content).toContain("תאריך תום האזהרה: 01/12/2026");
  });

  it("teleport: the channel format, tags who teleported and to whom", () => {
    const m = render("teleport.add", { by: "222222222222222222", reason: "באג", detail: "נעלם לו רכב", items: "radio x2\nmoney x5000", to: "<@111111111111111111>", where: "בשרת" });
    expect(m.content).toBe([
      "שם ההנהלה ששיגר: <@222222222222222222>",
      "סיבה: באג",
      "סיבה מפורטת: נעלם לו רכב",
      "מה שוגר: radio x2\nmoney x5000",
      "למי שוגר: <@111111111111111111>",
      "איפה בוצע ההחזר: בשרת",
    ].join("\n"));
    expect(m.users).toEqual(["222222222222222222", "111111111111111111"]);
  });

  it("teleport with empty fields and a name instead of an ID", () => {
    const m = renderMirror({ action: "teleport.add", target: null, payload: { by: "222222222222222222", reason: "", detail: "", items: "radio", to: "Moshe_Cohen", where: "" }, createdAt: new Date() }, levels, ranks, null)!;
    expect(m.content).toContain("סיבה: לא צוין");
    expect(m.content).toContain("למי שוגר: Moshe_Cohen");
    expect(m.users).toEqual(["222222222222222222"]);
  });

  it("event record: the channel format, tags the management who attended", () => {
    const m = render("event.add", { attendees: ["222222222222222222", "333333333333333333"], staff: ["444444444444444444"], name: "סומו", summary: "", teleported: "רכבים", start: "20:00", end: "21:00", notice: "איוונט ספונטני", prize: "150 אלף" }, null as unknown as string);
    expect(m.content.split("\n")).toEqual([
      "תיוג חברי ההנהלה שנכחו באיוונט: <@222222222222222222> <@333333333333333333>",
      "תיוג חברי הצוות שנכחו באיוונט: <@444444444444444444>",
      "שם האיוונט: סומו",
      "הסבר האיוונט בקצרה: לא צוין",
      "מה שוגר למטרת האיוונט: רכבים",
      "באיזה שעה התחיל האיוונט: 20:00",
      "באיזה שעה הסתיים האיוונט: 21:00",
      "האם ניתנה התראה מראש בדיסקורד על האיוונט / איוונט ספונטני למי בשרת: איוונט ספונטני",
      "סכום הפרס שניתן למנצחים (סכום כולל): 150 אלף",
    ]);
    expect(m.users).toEqual(["222222222222222222", "333333333333333333", "444444444444444444"]);
  });

  it("talk tags the member and everyone who attended", () => {
    const m = render("talk.add", { subject: "חוסר פעילות", attendees: ["222222222222222222", "333333333333333333"], notes: "xxx" });
    expect(m.content).toBe([
      "תיוג החבר צוות: <@111111111111111111>",
      "נושא השיחה: חוסר פעילות",
      "חברי ההנהלה שנכחו בשיחה: <@222222222222222222> <@333333333333333333>",
      "הערות: xxx",
    ].join("\n"));
    expect(m.users).toEqual(["111111111111111111", "222222222222222222", "333333333333333333"]);
  });

  it("training tags the trainer and all the trainees", () => {
    const m = render("training.add", { trainees: ["222222222222222222", "333333333333333333"], subject: "הדרכה לצוות", notes: "XXX" });
    expect(m.content).toBe([
      "תיוג חבר הנהלה: <@111111111111111111>",
      "תיוג הנבחנים: <@222222222222222222> <@333333333333333333>",
      "נושא: הדרכה לצוות",
      "הערות: XXX",
    ].join("\n"));
    expect(m.users).toEqual(["111111111111111111", "222222222222222222", "333333333333333333"]);
  });

  it("free text cannot tag anyone else", () => {
    const m = render("warn.give", { reason: "@everyone <@&555555555555555555> <@666666666666666666>", expiresAt: null });
    expect(m.users).toEqual(["111111111111111111"]);
    expect(m.roles).toEqual([]);
  });

  it("stays within Discord's message limit", () => {
    const m = render("warn.give", { reason: "א".repeat(1500), detail: "ב".repeat(1500), notes: "ג".repeat(1500), expiresAt: null });
    expect(m.content.length).toBeLessThanOrEqual(2000);
  });
});

describe("parseUserIds", () => {
  it("reads mentions and plain ids, each person once", () => {
    expect(parseUserIds("<@222222222222222222> 333333333333333333,<@!444444444444444444> <@222222222222222222>"))
      .toEqual(["222222222222222222", "333333333333333333", "444444444444444444"]);
  });

  it("ignores text that is not an id", () => {
    expect(parseUserIds("מאור 123")).toEqual([]);
  });
});

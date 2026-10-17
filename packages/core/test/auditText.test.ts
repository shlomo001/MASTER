import { describe, expect, it } from "vitest";
import { describeAudit, toCsv } from "../src/index.js";

const ranks = { helper: "הלפר", mod: "מודרייטור" };

describe("action wording (Discord log and the website's action log)", () => {
  it("promotion and demotion with rank names", () => {
    expect(describeAudit({ action: "staff.setrank", payload: { from: "helper", to: "mod" } }, "promote", ranks))
      .toEqual({ title: "⬆️ העלאה בדרגה", fields: [{ name: "דרגה", value: "הלפר ← מודרייטור", inline: true }] });
    expect(describeAudit({ action: "staff.setrank", payload: { from: "mod", to: "helper" } }, "demote", ranks).title).toBe("⬇️ הורדה בדרגה");
  });

  it("warning: number, type, reason and expiry", () => {
    const d = describeAudit({ action: "warn.give", payload: { number: 7, type: "SINGLE", reason: "איחור", expiresAt: null } }, "warnings", ranks);
    expect(d.title).toBe("⚠️ אזהרה #7 ניתנה");
    expect(d.fields.map((f) => f.name)).toEqual(["סוג", "סיבה", "תרד"]);
    expect(d.fields[2]!.value).toBe("ללא תפוגה");
  });

  it("a direct message from the website shows its text", () => {
    const d = describeAudit({ action: "staff.message", payload: { text: "שלום, תעדכן אותנו" } }, "maintenance", ranks);
    expect(d.title).toBe("📨 הודעה פרטית מהאתר");
    expect(d.fields).toEqual([{ name: "ההודעה", value: "שלום, תעדכן אותנו" }]);
  });

  it("permission and settings changes are readable, not a dump of IDs", () => {
    const perms = describeAudit({ action: "config.permissions", payload: { view: ["1", "2"], log: ["1"], export: [] } }, "maintenance", ranks);
    expect(perms.title).toBe("🔐 ההרשאות עודכנו");
    expect(perms.fields).toEqual([{ name: "פעולות בטבלה", value: "3" }]);
    const settings = describeAudit({ action: "config.settings", payload: { exceptionsChannelId: "1", weeklyReport: { day: 0 } } }, "maintenance", ranks);
    expect(settings.title).toBe("⚙️ ההגדרות עודכנו");
    expect(settings.fields[0]!.value).toBe("exceptionsChannelId, weeklyReport");
  });

  it("unknown actions still show their details", () => {
    const d = describeAudit({ action: "cmd.sync", payload: { count: 3 } }, "maintenance", ranks);
    expect(d.title).toBe("⚙️ /sync");
    expect(d.fields[0]!.value).toBe("count: 3");
  });
});

describe("export file for Excel", () => {
  it("starts with a BOM so Excel reads Hebrew, quotes what needs quoting", () => {
    const csv = toCsv(["שם", "הערה"], [["דני", 'אמר "שלום", והלך'], ["רון", "שורה\nשנייה"]]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual(["שם,הערה", 'דני,"אמר ""שלום"", והלך"', 'רון,"שורה\nשנייה"', ""]);
  });

  it("text that Excel would run as a formula is kept as plain text", () => {
    const csv = toCsv(["a"], [["=HYPERLINK(\"x\")"], ["+1"], ["-2"], ["@SUM(A1)"], ["\t=1"], [5], [null]]);
    const rows = csv.slice(1).split("\r\n");
    expect(rows.slice(1, 6)).toEqual(['"\'=HYPERLINK(""x"")"', "'+1", "'-2", "'@SUM(A1)", "'\t=1"]);
    expect(rows[6]).toBe("5");
    expect(rows[7]).toBe("");
  });
});

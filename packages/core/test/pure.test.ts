import { describe, expect, it } from "vitest";
import { buildChannelName, buildNickname, computeScore, DEFAULT_SETTINGS, warningWeight } from "../src/index.js";

describe("naming", () => {
  it("builds nickname in server format", () => expect(buildNickname("Admin", "Kobi")).toBe("• Admin | Kobi •"));
  it("no prefix", () => expect(buildNickname("", "Kobi")).toBe("• Kobi •"));
  it("truncates the name, keeps the frame", () => {
    const n = buildNickname("S.Admin", "x".repeat(60));
    expect(n.length).toBe(32);
    expect(n.startsWith("• S.Admin | ") && n.endsWith(" •")).toBe(true);
  });
  it("builds channel name as name-suffix", () => expect(buildChannelName("admin", "Roei Hajaj!")).toBe("roei-hajaj-admin"));
  it("multi-word suffix", () => expect(buildChannelName("senior-admin", "Ori")).toBe("ori-senior-admin"));
  it("keeps hebrew", () => expect(buildChannelName("mod", "דני כהן")).toBe("דני-כהן-mod"));
});

describe("score", () => {
  const now = new Date("2026-10-01");
  const day = 86_400_000;
  it("no warnings = 0", () => expect(computeScore(0, DEFAULT_SETTINGS.scoreThresholds)).toBe(0));
  it("thresholds", () => {
    const t = DEFAULT_SETTINGS.scoreThresholds;
    expect([1, 2, 3, 9].map((w) => computeScore(w, t))).toEqual([1, 2, 3, 3]);
  });
  it("double counts twice, expired ignored", () => {
    const w = warningWeight(
      [
        { type: "DOUBLE", active: true, expiresAt: new Date(+now + day) },
        { type: "SINGLE", active: true, expiresAt: new Date(+now - day) },
        { type: "SINGLE", active: false, expiresAt: null },
      ],
      DEFAULT_SETTINGS,
      now,
    );
    expect(w).toBe(2);
  });
});

import { parseLooseDate } from "../src/index.js";
describe("parseLooseDate", () => {
  it.each([
    ["19.7.2026", "2026-07-19"],
    ["1.8,2026", "2026-08-01"],
    ["9.19.2026", "2026-09-19"],
    ["31.2.2026", null],
    ["", null],
  ])("%s", (input, out) => {
    const d = parseLooseDate(input);
    expect(d ? d.toISOString().slice(0, 10) : null).toBe(out);
  });
});

import { extractNiceName } from "../src/index.js";
describe("extractNiceName", () => {
  it.each([
    ["• hp | haim •", "haim"],
    ["• S.INS | Chayem •", "Chayem"],
    ["• Kobi •", "Kobi"],
    ["Kobi", "Kobi"],
    ["ad | Roei Hajaj", "Roei Hajaj"],
  ])("%s", (input, out) => expect(extractNiceName(input)).toBe(out));
});

import { daysInclusive, endOfIsraelDay, formatDate, formatDayIL, israelWeekdayHour, parseRequestDate, startOfIsraelDay } from "../src/index.js";
describe("leave dates (Israel time)", () => {
  const now = new Date("2026-10-13T12:00:00Z");
  it("date without year", () => {
    expect(parseRequestDate("14.10", now)?.toISOString().slice(0, 10)).toBe("2026-10-14");
    expect(parseRequestDate("3.1", now)?.toISOString().slice(0, 10)).toBe("2027-01-03");
    expect(parseRequestDate("14.10.2026", now)?.toISOString().slice(0, 10)).toBe("2026-10-14");
    expect(parseRequestDate("מחר", now)).toBeNull();
  });
  it("start/end of day and weekday", () => {
    const d = new Date("2026-10-14T12:00:00Z");
    expect(startOfIsraelDay(d).toISOString()).toBe("2026-10-13T21:00:00.000Z");
    expect(endOfIsraelDay(d).toISOString()).toBe("2026-10-14T20:59:59.000Z");
    expect(formatDayIL(d)).toBe("ד' 14.10.2026");
    expect(daysInclusive(new Date("2026-10-14T12:00:00Z"), new Date("2026-10-18T12:00:00Z"))).toBe(5);
  });
  it("formatDate shows the Israel date", () => {
    // תחילת היעדרות: 00:00 בישראל = 21:00 UTC של היום הקודם
    expect(formatDate(new Date("2026-10-13T21:00:00Z"))).toBe("14.10.2026");
    expect(formatDate(new Date("2026-10-14T20:59:59Z"))).toBe("14.10.2026");
  });
  it("start/end of day around the daylight-saving change (25.10.2026 and 27.3.2026)", () => {
    // סוף שעון קיץ: הלילה שבין 24 ל-25 באוקטובר
    expect(endOfIsraelDay(new Date("2026-10-24T09:00:00Z")).toISOString()).toBe("2026-10-24T20:59:59.000Z");
    expect(startOfIsraelDay(new Date("2026-10-25T09:00:00Z")).toISOString()).toBe("2026-10-24T21:00:00.000Z");
    expect(endOfIsraelDay(new Date("2026-10-25T09:00:00Z")).toISOString()).toBe("2026-10-25T21:59:59.000Z");
    expect(startOfIsraelDay(new Date("2026-10-26T09:00:00Z")).toISOString()).toBe("2026-10-25T22:00:00.000Z");
    // תחילת שעון קיץ: 27 במרץ
    expect(endOfIsraelDay(new Date("2026-03-26T09:00:00Z")).toISOString()).toBe("2026-03-26T21:59:59.000Z");
    expect(startOfIsraelDay(new Date("2026-03-27T09:00:00Z")).toISOString()).toBe("2026-03-26T22:00:00.000Z");
    expect(endOfIsraelDay(new Date("2026-03-27T09:00:00Z")).toISOString()).toBe("2026-03-27T20:59:59.000Z");
  });
  it("weekday and hour in Israel, not server time", () => {
    // ראשון 20:30 שעון קיץ (UTC+3)
    expect(israelWeekdayHour(new Date("2026-10-18T17:30:00Z"))).toEqual({ weekday: 0, hour: 20 });
    // ראשון 20:10 שעון חורף (UTC+2)
    expect(israelWeekdayHour(new Date("2026-12-06T18:10:00Z"))).toEqual({ weekday: 0, hour: 20 });
    // שבת 22:30 ב-UTC כבר ראשון 01:30 בישראל
    expect(israelWeekdayHour(new Date("2026-12-05T23:30:00Z"))).toEqual({ weekday: 0, hour: 1 });
  });
});

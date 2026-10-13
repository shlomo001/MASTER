import { describe, expect, it } from "vitest";
import { buildChannelName, buildNickname, computeScore, DEFAULT_SETTINGS, warningWeight } from "../src/index.js";

describe("naming", () => {
  it("builds nickname with prefix", () => expect(buildNickname("[A]", "Ariel")).toBe("[A] Ariel"));
  it("truncates to 32", () => expect(buildNickname("[SA]", "x".repeat(60)).length).toBe(32));
  it("builds channel name", () => expect(buildChannelName("admin", "Roei Hajaj!")).toBe("admin-roei-hajaj"));
  it("keeps hebrew", () => expect(buildChannelName("mod", "דני כהן")).toBe("mod-דני-כהן"));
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

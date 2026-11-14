import { describe, expect, it } from "vitest";
import { DISCORD_STYLES, discordTag, israelToDate, preview } from "../src/lib/discordTime";

describe("time for Discord", () => {
  it("reads the date and time as Israel time, in winter and in summer", () => {
    expect(israelToDate("2026-11-14", "20:30")!.toISOString()).toBe("2026-11-14T18:30:00.000Z");
    expect(israelToDate("2026-07-01", "12:00")!.toISOString()).toBe("2026-07-01T09:00:00.000Z");
  });

  it("refuses what isn't a date or a time", () => {
    expect(israelToDate("", "20:30")).toBeNull();
    expect(israelToDate("2026-02-31", "20:30")).toBeNull();
    expect(israelToDate("2026-11-14", "25:00")).toBeNull();
  });

  it("writes Discord's tag, which everyone sees in their own clock", () => {
    const d = new Date("2026-11-14T18:30:00Z");
    expect(discordTag(d, "F")).toBe(`<t:${Date.UTC(2026, 10, 14, 18, 30) / 1000}:F>`);
    expect(DISCORD_STYLES.map((s) => s.style)).toEqual(["F", "f", "D", "d", "t", "T", "R"]);
  });

  it("shows how it will look, in Hebrew and Israel time", () => {
    const d = new Date("2026-11-14T18:30:00Z");
    expect(preview(d, "t")).toBe("20:30");
    expect(preview(d, "D")).toContain("2026");
    expect(preview(d, "R", new Date(+d - 3 * 3_600_000))).toBe("בעוד 3 שעות");
    expect(preview(d, "R", new Date(+d + 2 * 86_400_000))).toBe("שלשום");
  });
});

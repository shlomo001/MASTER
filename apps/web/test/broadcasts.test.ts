import { describe, expect, it } from "vitest";
import { applyPreset, EMPTY_AUDIENCE, hasAudience, israelParts, presetOf, quickTimes, toggleRank } from "../src/lib/broadcasts";

describe("messages page: picking recipients", () => {
  it("presets, ranks and pasted IDs", () => {
    expect(hasAudience(EMPTY_AUDIENCE)).toBe(false);
    expect(hasAudience({ ...EMPTY_AUDIENCE, ids: "12" })).toBe(false);
    expect(hasAudience({ ...EMPTY_AUDIENCE, ids: "930459989838016592" })).toBe(true);
    const all = applyPreset({ ...EMPTY_AUDIENCE, ranks: ["admin"], ids: "x" }, "all");
    expect(all).toMatchObject({ allStaff: true, mgmt: true, ranks: [], ids: "x" });
    expect(presetOf(all)).toBe("all");
    expect(presetOf(applyPreset(EMPTY_AUDIENCE, "mgmt"))).toBe("mgmt");
    // בחירת דרגה מבטלת את "כל הצוות"
    const r = toggleRank(toggleRank(applyPreset(EMPTY_AUDIENCE, "staff"), "admin"), "helper");
    expect(r).toMatchObject({ allStaff: false, ranks: ["admin", "helper"] });
    expect(presetOf(r)).toBe(null);
    expect(toggleRank(r, "admin").ranks).toEqual(["helper"]);
  });

  it("times are in Israel time, also from a browser abroad", () => {
    expect(israelParts(new Date("2026-12-24T18:30:00Z"))).toEqual({ day: "2026-12-24", time: "20:30" });
    expect(israelParts(new Date("2026-07-01T21:15:00Z"))).toEqual({ day: "2026-07-02", time: "00:15" });
    const morning = quickTimes(new Date("2026-12-24T08:00:00Z"));
    expect(morning.map((q) => q.label)).toEqual(["בעוד שעה", "הערב ב-20:00", "מחר ב-10:00", "מחר ב-20:00"]);
    expect(morning[0]).toMatchObject({ day: "2026-12-24", time: "11:00" });
    expect(morning[2]).toMatchObject({ day: "2026-12-25", time: "10:00" });
    // אחרי 20:00 אין "הערב"
    expect(quickTimes(new Date("2026-12-24T19:00:00Z")).map((q) => q.label)).not.toContain("הערב ב-20:00");
  });
});

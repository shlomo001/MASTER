import { describe, expect, it } from "vitest";
import { rankStatus } from "../src/lib/rankStatus";
import type { Timeline } from "../src/lib/types";

const promo = (o: Partial<Timeline["promo"]> = {}): Timeline["promo"] => ({
  nextRankName: "מודרייטור", minDays: 21, daysInRank: 30, daysLeft: 0, eligibleAt: "2026-10-01T00:00:00.000Z", blockers: [], note: null, earlyNote: null, ...o,
});

describe("the rank status line on a staff member's own page", () => {
  it("never tells them they're eligible for a promotion", () => {
    expect(rankStatus(promo(), false)).toBe("עבר זמן המינימום לדרגת מודרייטור");
    expect(rankStatus(promo(), false)).not.toContain("זכאי");
  });

  it("the same line whether something blocks the promotion or not", () => {
    expect(rankStatus(promo({ blockers: ["אזהרות פעילות: 1"] }), false)).toBe(rankStatus(promo(), false));
  });

  it("days left, held, and the top rank stay as they were", () => {
    expect(rankStatus(promo({ daysInRank: 10, daysLeft: 11 }), false)).toBe("עוד 11 ימים עד זמן המינימום לדרגת מודרייטור");
    expect(rankStatus(promo(), true)).toBe("הקידום מעוכב");
    expect(rankStatus(promo({ nextRankName: null }), false)).toBe("הגעת לדרגה הגבוהה ביותר");
  });
});

import { describe, expect, it } from "vitest";
import { splitDiscord } from "../src/talkLimits.js";

describe("splitDiscord", () => {
  it("short text stays one message as is", () => {
    expect(splitDiscord("שלום\nעולם")).toEqual(["שלום\nעולם"]);
  });

  it("splits on line ends, every part fits, nothing is lost", () => {
    const text = Array.from({ length: 100 }, (_, i) => `שורה ${i} ${"x".repeat(50)}`).join("\n");
    const parts = splitDiscord(text);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(2000);
    expect(parts.join("\n")).toBe(text);
  });

  it("a line longer than a message is cut at a space, or hard when there is none", () => {
    const words = "מילה ".repeat(1000).trim();
    const parts = splitDiscord(words, 2000);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(2000);
    expect(parts.join(" ")).toBe(words);
    const solid = "א".repeat(4500);
    expect(splitDiscord(solid).map((p) => p.length)).toEqual([2000, 2000, 500]);
  });
});

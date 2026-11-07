import { describe, expect, it } from "vitest";
import { share } from "../src/lib/sits";

describe("share", () => {
  it("is the bar width relative to whoever did the most in the list", () => {
    expect(share(30, 60)).toBe(50);
    expect(share(60, 60)).toBe(100);
    expect(share(1, 3)).toBe(33);
  });

  it("is 0 when nobody did anything, instead of dividing by zero", () => {
    expect(share(0, 0)).toBe(0);
  });
});

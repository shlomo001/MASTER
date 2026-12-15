import { describe, expect, it } from "vitest";
import { parseIds } from "../src/lib/candidates";

describe("candidates list", () => {
  it("reads the pasted list like the server", () => {
    expect(parseIds("1. 930459989838016592\n1276276799529291798\n\n930459989838016592")).toEqual(["930459989838016592", "1276276799529291798"]);
    expect(parseIds("<@1410305844255526924> שלום 123")).toEqual(["1410305844255526924"]);
  });
});

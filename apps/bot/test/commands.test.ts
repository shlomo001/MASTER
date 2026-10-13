import { describe, expect, it } from "vitest";
import { buildCommandData } from "../src/commands.js";

type Opt = { name: string; options?: Opt[]; choices?: { name: string; value: string }[] };

const rankChoices = (cmds: Opt[], cmd: string, sub: string) =>
  cmds.find((c) => c.name === cmd)!.options!.find((o) => o.name === sub)!.options!.find((o) => o.name === "rank")!.choices;

describe("command data", () => {
  it("rank choices come from the configured ranks, highest first", () => {
    const cmds = buildCommandData([
      { key: "trial", displayName: "ניסיון", level: 1 },
      { key: "boss", displayName: "בוס", level: 9 },
    ]) as unknown as Opt[];
    const expected = [{ name: "בוס", value: "boss" }, { name: "ניסיון", value: "trial" }];
    expect(rankChoices(cmds, "staff", "add")).toEqual(expected);
    expect(rankChoices(cmds, "staff", "setrank")).toEqual(expected);
    expect(rankChoices(cmds, "config", "minimum")).toEqual(expected);
  });
});

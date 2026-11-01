import { describe, expect, it } from "vitest";
import { buildCommandData, helpCmd } from "../src/commands.js";
import { leavePanelMessage } from "../src/leaveRequests.js";
import { decorate } from "../src/brand.js";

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

  it("blacklist and rank hold commands with all durations, and early removal", () => {
    const cmds = buildCommandData([{ key: "helper", displayName: "הלפר", level: 1 }]) as unknown as Opt[];
    const subs = (cmd: string) => cmds.find((c) => c.name === cmd)!.options!.map((o) => o.name);
    expect(subs("blacklist")).toEqual(["add", "remove", "lock", "unlock", "list", "check"]);
    expect(subs("rankhold")).toEqual(["add", "remove", "lock", "unlock", "list"]);
    // נעילה כבר בהוספה
    const addOpts = (cmd: string) => cmds.find((c) => c.name === cmd)!.options!.find((o) => o.name === "add")!.options!.map((o) => o.name);
    for (const c of ["blacklist", "rankhold"]) expect(addOpts(c)).toContain("lock");
    expect(subs("promo")).toContain("track");
    const durations = (cmd: string) =>
      cmds.find((c) => c.name === cmd)!.options!.find((o) => o.name === "add")!.options!.find((o) => o.name === "duration")!.choices!.map((c) => c.value);
    for (const c of ["blacklist", "rankhold"]) expect(durations(c)).toEqual(["week", "2weeks", "month", "3months", "forever", "custom"]);
    // הסרה מהצוות יכולה גם לחסום
    const remove = cmds.find((c) => c.name === "staff")!.options!.find((o) => o.name === "remove")!.options!.map((o) => o.name);
    expect(remove).toContain("blacklist");
  });

  it("leave panel: command for management and a message with three buttons", () => {
    const cmds = buildCommandData([{ key: "helper", displayName: "הלפר", level: 1 }]) as unknown as Opt[];
    expect(cmds.find((c) => c.name === "leave")!.options!.map((o) => o.name)).toContain("panel");
    const msg = leavePanelMessage() as unknown as { components: { toJSON(): { components: { custom_id: string }[] } }[] };
    const ids = msg.components.flatMap((row) => row.toJSON().components.map((b) => b.custom_id));
    expect(ids).toEqual(["leavepanel:request", "leavepanel:mine", "leavepanel:cancel"]);
  });

  it("help fits in one Discord message (6000 chars across embeds, 4096 per description)", () => {
    const { embeds } = helpCmd() as { embeds: { toJSON(): { title?: string; description?: string; footer?: { text: string } } }[] };
    // כמו שנשלח בפועל: עם הלוגו, החתימה והשעה
    const parts = embeds.map((e) => decorate(e as never).toJSON());
    for (const p of parts) expect(p.description!.length).toBeLessThanOrEqual(4096);
    const total = parts.reduce((n, p) => n + (p.title?.length ?? 0) + (p.description?.length ?? 0) + (p.footer?.text.length ?? 0), 0);
    expect(total).toBeLessThanOrEqual(6000);
  });
});

describe("second server commands", () => {
  type Full = { name: string; required?: boolean; type: number; options?: Full[] };
  const cmds = buildCommandData([{ key: "helper", displayName: "הלפר", level: 1 }]) as unknown as Full[];

  it("Discord's rule: required options come first in every command", () => {
    const check = (o: { options?: Full[] }) => {
      const opts = o.options ?? [];
      const firstOptional = opts.findIndex((x) => !x.required);
      if (firstOptional >= 0) expect(opts.slice(firstOptional).some((x) => x.required)).toBe(false);
      for (const x of opts) if (x.options) check(x);
    };
    for (const c of cmds) check(c);
  });

  it("the forms ask for what the messages need", () => {
    const required = (cmd: string, sub: string) =>
      cmds.find((c) => c.name === cmd)!.options!.find((o) => o.name === sub)!.options!.filter((o) => o.required).map((o) => o.name);
    expect(required("warn", "give")).toEqual(["user", "reason", "detail", "notes"]);
    expect(required("staff", "setrank")).toEqual(["user", "rank", "reason", "notes"]);
    expect(required("staff", "remove")).toEqual(["user", "new_role", "reason", "notes"]);
    expect(required("blacklist", "add")).toEqual(["duration", "reason", "notes", "approved_by"]);
    expect(required("talk", "add")).toEqual(["user", "subject", "attendees", "notes"]);
    expect(required("training", "add")).toEqual(["trainees", "subject", "notes"]);
  });
});

import { describe, expect, it } from "vitest";
import { ageText, applyPreset, DEFAULT_LIST, LIST_PRESETS, listPeople, listText, type ListConfig, type ListData, type ListRow } from "../src/lib/lists";

const RANKS: ListData["ranks"] = [
  { key: "senior_admin", name: "אדמין ראשי", level: 4, minDays: 9999 },
  { key: "admin", name: "אדמין", level: 3, minDays: 45 },
  { key: "moderator", name: "מודרייטור", level: 2, minDays: 30 },
  { key: "helper", name: "הלפר", level: 1, minDays: 21 },
];
const LEVEL: Record<string, number> = { senior_admin: 4, admin: 3, moderator: 2, helper: 1 };
const NAME: Record<string, string> = { senior_admin: "אדמין ראשי", admin: "אדמין", moderator: "מודרייטור", helper: "הלפר" };
const MIN: Record<string, { minReports: number; minTickets: number }> = {
  senior_admin: { minReports: 40, minTickets: 0 }, admin: { minReports: 50, minTickets: 0 },
  moderator: { minReports: 60, minTickets: 0 }, helper: { minReports: 0, minTickets: 30 },
};

let n = 0;
function row(niceName: string, rankKey: string, o: Partial<ListRow> & { reports?: number; tickets?: number } = {}): ListRow {
  const { reports, tickets, ...rest } = o;
  return {
    discordId: `10000000000000000${n++}`, niceName, rankKey, rankName: NAME[rankKey]!, rankLevel: LEVEL[rankKey]!,
    daysInRank: 10, daysInTeam: 10, notSlot: false, notSlotReason: null, onLeave: false, rankHold: false, activeWarnings: 0,
    promo: { ok: false, reason: "עוד 11 ימים" },
    work: reports === undefined && tickets === undefined ? null
      : { reports: reports ?? 0, tickets: tickets ?? 0, ...MIN[rankKey]!, weeks: 1, passedWeeks: 0, onLeave: false },
    sits: { watched: 0, took: 0 },
    ...rest,
  };
}
const data = (members: ListRow[], period: ListData["period"] = "last"): ListData => ({ period, weekStart: "2026-11-01T22:00:00.000Z", ranks: RANKS, members });
const preset = (label: string) => applyPreset(DEFAULT_LIST, LIST_PRESETS.find((p) => p.label === label)!);

describe("seniority text, word for word as in NewGamersAdmin", () => {
  it("days, weeks and months", () => {
    expect(ageText(0)).toBe("היום");
    expect(ageText(1)).toBe("יום אחד");
    expect(ageText(9)).toBe("9 ימים");
    expect(ageText(14)).toBe("שבועיים");
    expect(ageText(15)).toBe("שבועיים ויום");
    expect(ageText(16)).toBe("שבועיים ויומיים");
    expect(ageText(48)).toBe("6 שבועות ו־6 ימים");
    expect(ageText(42)).toBe("6 שבועות");
    expect(ageText(7 * 3 + 3)).toBe("3 שבועות ו־3 ימים");
    expect(ageText(150)).toBe("5 חודשים");
  });
});

describe("the Discord list", () => {
  it("\"passed rank seniority\": the package's example, line by line", () => {
    const members = [
      row("Itay", "admin", { daysInRank: 155 }),
      row("ronro", "moderator", { daysInRank: 42 }),
      row("! Liv^", "admin", { daysInRank: 48, notSlot: true, notSlotReason: "בצבא" }),
      row("Shahar.", "admin", { daysInRank: 48, notSlot: true, notSlotReason: "חיילת", onLeave: true }),
      row("Apex", "moderator", { daysInRank: 95 }),
      row("new", "helper", { daysInRank: 5 }),
    ];
    const cfg: ListConfig = { ...preset("עברו ותק דרגה"), group: false };
    expect(listText(data(members), cfg)).toBe([
      "# עברו ותק דרגה",
      "",
      "- Itay — 5 חודשים כאדמין",
      "- Apex — 3 חודשים כמודרייטור",
      "- ! Liv^ — 6 שבועות ו־6 ימים כאדמין · לא סלוט: בצבא",
      "- Shahar. — 6 שבועות ו־6 ימים כאדמין · לא סלוט: חיילת, בהיעדרות",
      "- ronro — 6 שבועות כמודרייטור",
    ].join("\n"));
  });

  it("\"passed the minimum\" by rank, sorted by activity, with % of the minimum", () => {
    const members = [
      row("liel", "senior_admin", { tickets: 4, reports: 86 }),
      row("Danny", "admin", { tickets: 1, reports: 66 }),
      row("!๖ۣۜadir.", "admin", { tickets: 11, reports: 162 }),
      row("low", "admin", { tickets: 0, reports: 10 }),
      row("♛ Dizi ♛", "helper", { tickets: 43 }),
      row("ELIYA", "helper", { tickets: 31 }),
    ];
    const cfg: ListConfig = { ...DEFAULT_LIST, ranks: ["senior_admin", "admin", "moderator", "helper"], topics: { ...DEFAULT_LIST.topics, rankAge: false, work: true }, only: "pass", sort: "work", title: "עברו מינימום השבוע" };
    expect(listText(data(members), cfg)).toBe([
      "# עברו מינימום השבוע",
      "",
      "## אדמינים ראשיים (1)",
      "- liel — 4 טיקטים · 86 רפורטים (215%) · ✅ עבר (86/40 רפורטים)",
      "",
      "## אדמינים (2)",
      "- !๖ۣۜadir. — 11 טיקטים · 162 רפורטים (324%) · ✅ עבר (162/50 רפורטים)",
      "- Danny — 1 טיקטים · 66 רפורטים (132%) · ✅ עבר (66/50 רפורטים)",
      "",
      "## הלפרים (2)",
      "- ♛ Dizi ♛ — 43 טיקטים (143%) · ✅ עבר (43/30 טיקטים)",
      "- ELIYA — 31 טיקטים (103%) · ✅ עבר (31/30 טיקטים)",
    ].join("\n"));
  });

  it("didn't meet the minimum: exempt and missing data are not on the list", () => {
    const members = [
      row("a", "moderator", { reports: 20 }),
      row("b", "moderator", { reports: 70 }),
      row("c", "moderator"),
      row("d", "moderator", { reports: 1, notSlot: true }),
    ];
    expect(listText(data(members), preset("לא עברו מינימום"))).toBe([
      "# לא עברו את המינימום השבוע",
      "",
      "## מודרייטורים (1)",
      "- a — ❌ לא עבר (20/60 רפורטים)",
    ].join("\n"));
  });

  it("eligible for promotion, and the reason when not", () => {
    const ok = row("ok", "helper", { daysInRank: 25, promo: { ok: true, to: "moderator", toName: "מודרייטור" } });
    const no = row("no", "helper", { daysInRank: 25 });
    expect(listText(data([ok, no]), preset("זכאים לקידום"))).toBe("# זכאים לקידום\n\n## הלפרים (1)\n- ok — 3 שבועות ו־4 ימים כהלפר · ⬆️ זכאי למודרייטור");
    const all: ListConfig = { ...DEFAULT_LIST, topics: { ...DEFAULT_LIST.topics, rankAge: false, promo: true }, group: false };
    expect(listText(data([no]), all)).toBe("- no — לא זכאי (עוד 11 ימים)");
  });

  it("sits and active warnings, and sorting by sits", () => {
    const members = [
      row("few", "helper", { sits: { watched: 3, took: 0 } }),
      row("many", "helper", { sits: { watched: 20, took: 0 }, activeWarnings: 2 }),
      row("boss", "admin", { sits: { watched: 0, took: 12 }, activeWarnings: 1 }),
    ];
    const cfg: ListConfig = { ...DEFAULT_LIST, ranks: ["admin", "helper"], ex: { noSlot: false, absent: false, delayed: false }, topics: { ...DEFAULT_LIST.topics, rankAge: false, sits: true, warnings: true }, sort: "sits", group: false };
    expect(listText(data(members), cfg)).toBe([
      "- many — 👀 צפה ב-20 סיטים · ⚠️ 2 אזהרות פעילות",
      "- boss — 👀 לקח הלפרים ל-12 סיטים · ⚠️ אזהרה פעילה",
      "- few — 👀 צפה ב-3 סיטים · בלי אזהרות",
    ].join("\n"));
  });

  it("all the time in the rank: totals and how many weeks passed", () => {
    const m = row("h", "helper", { work: { reports: 0, tickets: 150, minReports: 0, minTickets: 150, weeks: 5, passedWeeks: 4, onLeave: false } });
    const cfg: ListConfig = { ...DEFAULT_LIST, topics: { ...DEFAULT_LIST.topics, rankAge: false, work: true, min: true }, group: false };
    expect(listText(data([m], "rank"), cfg)).toBe("- h — ב-5 שבועות: 150 טיקטים (100%) · ❌ עבר ב-4 מתוך 5 שבועות");
    const all = row("a", "helper", { work: { reports: 0, tickets: 90, minReports: 0, minTickets: 60, weeks: 2, passedWeeks: 2, onLeave: false } });
    expect(listText(data([all], "rank"), { ...cfg, topics: { ...cfg.topics, work: false } })).toBe("- a — ✅ עבר בכל 2 השבועות");
  });

  it("names are escaped for Discord, or a tag instead of the name", () => {
    const m = row("*star*_x", "helper");
    expect(listText(data([m]), { ...DEFAULT_LIST, topics: { ...DEFAULT_LIST.topics, rankAge: false }, group: false })).toBe("- \\*star\\*\\_x");
    expect(listText(data([m]), { ...DEFAULT_LIST, topics: { ...DEFAULT_LIST.topics, rankAge: false }, group: false, tag: true })).toBe(`- <@${m.discordId}>`);
  });

  it("a name or a not-slot reason can't ping anyone or hide a link when the list is pasted", () => {
    const m = row("@everyone <@&123456789012345678> [x](https://e.x)", "helper", { notSlot: true, notSlotReason: "@here" });
    const cfg: ListConfig = { ...DEFAULT_LIST, ex: { noSlot: false, absent: false, delayed: false }, topics: { ...DEFAULT_LIST.topics, rankAge: false, flags: true }, group: false };
    expect(listText(data([m]), cfg)).toBe("- \\@everyone \\<\\@&123456789012345678\\> \\[x](https://e.x) — לא סלוט: \\@here");
  });

  it("who is on the list: ranks and leaving out not-slot, leave and rank hold", () => {
    const members = [row("h", "helper"), row("ns", "helper", { notSlot: true }), row("away", "helper", { onLeave: true }), row("held", "helper", { rankHold: true }), row("m", "moderator")];
    const cfg: ListConfig = { ...DEFAULT_LIST, ex: { noSlot: true, absent: true, delayed: true } };
    expect(listPeople(data(members), cfg).map((m) => m.niceName)).toEqual(["h"]);
  });
});

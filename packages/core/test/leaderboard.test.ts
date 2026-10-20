import { describe, expect, it } from "vitest";
import { computeActivity, detectKind, parseFooterDate, parseLeaderboard, type EmbedLike } from "../src/index.js";

// אותו מבנה כמו ההודעות האמיתיות, עם IDs מומצאים
const id = (n: number) => String(100000000000000000n + BigInt(n));

function reportsEmbeds(rows: [number, number][]): EmbedLike[] {
  const chunk = (from: number, to: number, title: string | null, footer?: string): EmbedLike => ({
    title,
    description: `**(${from + 1}-${to}) סה"כ ${rows.length} מטפלים**`,
    fields: [
      { name: "מקום", value: rows.slice(from, to).map((_, i) => from + i + 1).join("\n") },
      { name: "משתמש", value: rows.slice(from, to).map((_, i) => `<@${id(from + i)}>`).join("\n") },
      { name: "R - Q", value: rows.slice(from, to).map(([r, q]) => `${r} - ${q}`).join("\n") },
    ],
    footer: footer ? { text: footer } : null,
  });
  return [
    chunk(0, Math.min(25, rows.length), "New Gamers | Reports / Questions Leaderboard"),
    ...(rows.length > 25 ? [chunk(25, rows.length, null, "עודכן: 22:16:16, 13.10.2026 | מתעדכן כל 30 שניות")] : []),
  ];
}

function ticketsEmbeds(counts: number[]): EmbedLike[] {
  const parts: EmbedLike[] = [];
  for (let s = 0, n = 1; s < counts.length; s += 25, n++) {
    parts.push({
      title: `New Gamers | Ticket Leaderboard (${n}/${Math.ceil(counts.length / 25)})`,
      description: counts.slice(s, s + 25).map((c, i) => `${s + i + 1}. <@${id(s + i)}> — ${c}`).join("\n"),
      footer: { text: "עודכן לאחרונה: 13.10.2026, 11:25:33" },
    });
  }
  return parts;
}

describe("leaderboard parsing", () => {
  it("reports: 2 embeds, 36 rows", () => {
    const rows = Array.from({ length: 36 }, (_, i) => [140 - i, i % 3] as [number, number]);
    const p = parseLeaderboard(reportsEmbeds(rows));
    expect(p.kind).toBe("REPORTS");
    expect(p.rows).toHaveLength(36);
    expect(p.rows[0]).toEqual({ place: 1, discordId: id(0), reports: 140, questions: 0 });
    expect(p.rows[35]).toMatchObject({ place: 36, discordId: id(35), reports: 105, questions: 2 });
  });

  it("tickets: 3 embeds, 65 rows", () => {
    const counts = Array.from({ length: 65 }, (_, i) => Math.max(0, 45 - i));
    const p = parseLeaderboard(ticketsEmbeds(counts));
    expect(p.kind).toBe("TICKETS");
    expect(p.rows).toHaveLength(65);
    expect(p.rows[0]).toEqual({ place: 1, discordId: id(0), tickets: 45 });
    expect(p.rows[64]!.tickets).toBe(0);
  });

  it("detects kind by title", () => {
    expect(detectKind([{ title: "hello" }])).toBeNull();
    expect(() => parseLeaderboard([{ title: "hello" }])).toThrow();
  });

  it("reports: mismatched column lengths throw", () => {
    const e = reportsEmbeds([[1, 0], [2, 0]]);
    e[0]!.fields![2]!.value = "1 - 0";
    expect(() => parseLeaderboard(e)).toThrow(/לא תואם/);
  });

  it("tickets: broken line throws with the line", () => {
    const e = ticketsEmbeds([5, 3]);
    e[0]!.description += "\n3. someone — 2";
    expect(() => parseLeaderboard(e)).toThrow(/someone/);
  });

  it("missing place throws", () => {
    const e = ticketsEmbeds([5, 3, 1]);
    e[0]!.description = e[0]!.description!.replace(/^2\..*\n/m, "");
    expect(() => parseLeaderboard(e)).toThrow(/חסרה שורה/);
  });

  it("footer dates in both formats (Israel time)", () => {
    // אוקטובר 2026: שעון קיץ עד 25.10, כלומר UTC+3
    expect(parseFooterDate("עודכן: 22:16:16, 13.10.2026 | מתעדכן כל 30 שניות")?.toISOString()).toBe("2026-10-13T19:16:16.000Z");
    expect(parseFooterDate("עודכן לאחרונה: 13.10.2026, 11:25:33")?.toISOString()).toBe("2026-10-13T08:25:33.000Z");
    // דצמבר: שעון חורף, UTC+2
    expect(parseFooterDate("עודכן לאחרונה: 1.12.2026, 10:00:00")?.toISOString()).toBe("2026-12-01T08:00:00.000Z");
    expect(parseFooterDate(null)).toBeNull();
  });
});

describe("computeActivity", () => {
  const t = { active: 100, partial: 70 };
  const helper = { minReports: 0, minTickets: 30 };
  const mod = { minReports: 60, minTickets: 25 };
  it("helper counts only tickets", () => {
    expect(computeActivity(helper, { reports: 0, tickets: 30 }, t)).toMatchObject({ pct: 100, status: "ACTIVE" });
    expect(computeActivity(helper, { reports: 500, tickets: 2 }, t)).toMatchObject({ pct: 6, status: "INACTIVE" });
  });
  it("surplus in one metric does not compensate the other", () => {
    expect(computeActivity(mod, { reports: 120, tickets: 0 }, t)).toMatchObject({ pct: 50, status: "INACTIVE" });
  });
  it("ranks without a ticket minimum are measured by reports only", () => {
    const modNoTickets = { minReports: 60, minTickets: 0 };
    expect(computeActivity(modNoTickets, { reports: 60, tickets: 0 }, t)).toMatchObject({ pct: 100, status: "ACTIVE" });
    expect(computeActivity(modNoTickets, { reports: 30, tickets: 50 }, t)).toMatchObject({ pct: 50, status: "INACTIVE" });
    expect(computeActivity({ minReports: 50, minTickets: 0 }, { reports: 48, tickets: 0 }, t)).toMatchObject({ pct: 96, status: "PARTIAL" });
    expect(computeActivity(modNoTickets, { reports: 60, tickets: 0 }, t).parts.map((p) => p.label)).toEqual(["R"]);
  });
  it("combined percentage and partial threshold", () => {
    expect(computeActivity(mod, { reports: 60, tickets: 18 }, t)).toMatchObject({ pct: 86, status: "PARTIAL" });
    expect(computeActivity(mod, { reports: 60, tickets: 25 }, t)).toMatchObject({ pct: 100, status: "ACTIVE" });
    expect(computeActivity(mod, { reports: 30, tickets: 25 }, t)).toMatchObject({ pct: 75, status: "PARTIAL" });
  });
});

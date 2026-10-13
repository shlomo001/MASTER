import { israelTimeToUtc } from "./dates.js";
import { NgError } from "./types.js";

/** Embed כפי שמגיע מדיסקורד, בלי תלות ב-discord.js. */
export interface EmbedLike {
  title?: string | null;
  description?: string | null;
  fields?: { name: string; value: string }[];
  footer?: { text: string } | null;
}

export type LeaderboardKind = "REPORTS" | "TICKETS";

export interface LeaderboardRow {
  place: number;
  discordId: string;
  reports?: number;
  questions?: number;
  tickets?: number;
}

export interface ParsedLeaderboard {
  kind: LeaderboardKind;
  rows: LeaderboardRow[];
  /** "עודכן" מה-footer, אם יש */
  updatedAt: Date | null;
}

const MENTION = /^<@!?(\d+)>$/;

/** איזו טבלה זו, לפי הכותרת. */
export function detectKind(embeds: EmbedLike[]): LeaderboardKind | null {
  const titles = embeds.map((e) => e.title ?? "").join(" ");
  if (/Reports\s*\/\s*Questions/i.test(titles)) return "REPORTS";
  if (/Ticket\s+Leaderboard/i.test(titles)) return "TICKETS";
  return null;
}

/**
 * טבלת רפורטים / שאלות: בכל Embed שלושה שדות (מקום, משתמש, "R - Q"),
 * שורה לכל מטפל בכל שדה. מצמידים לפי מספר שורה.
 */
export function parseReports(embeds: EmbedLike[]): LeaderboardRow[] {
  const rows: LeaderboardRow[] = [];
  for (const [ei, e] of embeds.entries()) {
    const fields = e.fields ?? [];
    if (!fields.length) continue;
    const place = fields.find((f) => f.name.includes("מקום"));
    const user = fields.find((f) => f.name.includes("משתמש"));
    const rq = fields.find((f) => /R\s*-\s*Q/i.test(f.name));
    if (!place || !user || !rq) throw new NgError(`חלק ${ei + 1}: חסרות עמודות (מקום / משתמש / R - Q)`);
    const p = lines(place.value), u = lines(user.value), v = lines(rq.value);
    if (p.length !== u.length || u.length !== v.length) {
      throw new NgError(`חלק ${ei + 1}: מספר השורות לא תואם (${p.length} / ${u.length} / ${v.length})`);
    }
    for (let i = 0; i < p.length; i++) {
      const id = u[i]!.match(MENTION)?.[1];
      const nums = v[i]!.match(/^(\d+)\s*-\s*(\d+)$/);
      if (!/^\d+$/.test(p[i]!) || !id || !nums) throw new NgError(`חלק ${ei + 1}, שורה ${i + 1}: לא הצלחתי לקרוא "${p[i]} | ${u[i]} | ${v[i]}"`);
      rows.push({ place: Number(p[i]), discordId: id, reports: Number(nums[1]), questions: Number(nums[2]) });
    }
  }
  return check(rows);
}

/** טבלת טיקטים: שורות "1. <@id> — 45" בתיאור של כל Embed. */
export function parseTickets(embeds: EmbedLike[]): LeaderboardRow[] {
  const rows: LeaderboardRow[] = [];
  for (const [ei, e] of embeds.entries()) {
    for (const line of lines(e.description ?? "")) {
      const m = line.match(/^(\d+)\.\s*<@!?(\d+)>\s*[—–-]\s*(\d+)$/);
      if (!m) throw new NgError(`חלק ${ei + 1}: לא הצלחתי לקרוא את השורה "${line}"`);
      rows.push({ place: Number(m[1]), discordId: m[2]!, tickets: Number(m[3]) });
    }
  }
  return check(rows);
}

/** "עודכן: 22:16:16, 13.10.2026 | ..." או "עודכן לאחרונה: 13.10.2026, 11:25:33". שעון ישראל. */
export function parseFooterDate(text: string | null | undefined): Date | null {
  if (!text) return null;
  const date = text.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  const time = text.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!date) return null;
  const [d, mo, y] = [Number(date[1]), Number(date[2]), Number(date[3])];
  const [h, mi, s] = time ? [Number(time[1]), Number(time[2]), Number(time[3] ?? 0)] : [12, 0, 0];
  return israelTimeToUtc(y, mo, d, h, mi, s);
}

export function parseLeaderboard(embeds: EmbedLike[]): ParsedLeaderboard {
  const kind = detectKind(embeds);
  if (!kind) throw new NgError("זו לא טבלת רפורטים או טיקטים");
  const rows = kind === "REPORTS" ? parseReports(embeds) : parseTickets(embeds);
  const footer = embeds.map((e) => e.footer?.text).find(Boolean);
  return { kind, rows, updatedAt: parseFooterDate(footer) };
}

function lines(s: string): string[] {
  return s.split("\n").map((l) => l.trim()).filter(Boolean);
}

/** בדיקת שלמות: מקומות רציפים מ-1, בלי כפילויות. */
function check(rows: LeaderboardRow[]): LeaderboardRow[] {
  if (!rows.length) throw new NgError("הטבלה ריקה");
  rows.forEach((r, i) => {
    if (r.place !== i + 1) throw new NgError(`חסרה שורה: אחרי מקום ${i} הגיע מקום ${r.place}`);
  });
  const ids = new Set(rows.map((r) => r.discordId));
  if (ids.size !== rows.length) throw new NgError("אותו משתמש מופיע פעמיים בטבלה");
  return rows;
}

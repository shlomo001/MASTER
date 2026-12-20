/**
 * בונה הרשימות: הטקסט לדיסקורד נבנה כאן מהנתונים של השרת (GET /admin/lists).
 * הנוסח זהה מילה במילה ל-NewGamersAdmin (listText / listLine / ageText), כי ככה ההנהלה מפרסמת.
 */
export type ListPeriod = "current" | "last" | "rank";

export interface ListWork { reports: number; tickets: number; minReports: number; minTickets: number; weeks: number; passedWeeks: number; onLeave: boolean }
export interface ListRow {
  discordId: string; niceName: string; rankKey: string; rankName: string; rankLevel: number;
  daysInRank: number; daysInTeam: number;
  notSlot: boolean; notSlotReason: string | null; onLeave: boolean; rankHold: boolean; activeWarnings: number;
  promo: { ok: true; to: string; toName: string } | { ok: false; reason: string };
  work: ListWork | null;
  sits: { watched: number; took: number };
}
export interface ListData {
  period: ListPeriod; weekStart: string | null;
  ranks: { key: string; name: string; level: number; minDays: number }[];
  members: ListRow[];
}

export type ListTopic = "rankAge" | "teamAge" | "work" | "min" | "promo" | "flags" | "sits" | "warnings";
export type ListOnly = "" | "tenure" | "promo" | "fail" | "pass";
export type ListSort = "rankAge" | "teamAge" | "work" | "name" | "sits";
export interface ListConfig {
  ranks: string[];
  ex: { noSlot: boolean; absent: boolean; delayed: boolean };
  topics: Record<ListTopic, boolean>;
  only: ListOnly;
  sort: ListSort;
  group: boolean;
  title: string;
  tag: boolean;
}

export const LIST_TOPICS: [ListTopic, string][] = [
  ["rankAge", "ותק בדרגה"], ["teamAge", "ותק בצוות"], ["work", "כמה עשו"], ["min", "מינימום"], ["promo", "זכאות לקידום"],
  ["flags", "סטטוס (לא סלוט / היעדרות)"], ["sits", "צפיות בסיטים"], ["warnings", "אזהרות פעילות"],
];
export const LIST_EX: [keyof ListConfig["ex"], string][] = [["noSlot", "בלי לא סלוט"], ["absent", "בלי בהיעדרות"], ["delayed", "בלי קידום מעוכב"]];
export const LIST_ONLY: [ListOnly, string][] = [
  ["", "כולם"], ["tenure", "רק מי שעבר ותק דרגה"], ["promo", "רק זכאים לקידום"], ["fail", "רק מי שלא עבר מינימום"], ["pass", "רק מי שעבר מינימום"],
];
export const LIST_SORTS: [ListSort, string][] = [
  ["rankAge", "לפי ותק בדרגה"], ["teamAge", "לפי ותק בצוות"], ["work", "לפי פעילות"], ["sits", "לפי סיטים"], ["name", "לפי שם"],
];
export const PERIODS: [ListPeriod, string][] = [["current", "השבוע"], ["last", "שבוע שעבר"], ["rank", "כל הזמן בדרגה"]];

const NO_TOPICS: Record<ListTopic, boolean> = { rankAge: false, teamAge: false, work: false, min: false, promo: false, flags: false, sits: false, warnings: false };
const ALL_RANKS = ["senior_admin", "admin", "moderator", "helper"];

export const DEFAULT_LIST: ListConfig = {
  ranks: ["helper"], ex: { noSlot: true, absent: false, delayed: false }, topics: { ...NO_TOPICS, rankAge: true },
  only: "", sort: "rankAge", group: true, title: "", tag: false,
};

export interface ListPreset { label: string; c: Partial<Omit<ListConfig, "ex" | "topics">> & { ex?: Partial<ListConfig["ex"]>; topics?: Partial<ListConfig["topics"]> } }
export const LIST_PRESETS: ListPreset[] = [
  { label: "ותק הלפרים", c: { ranks: ["helper"], ex: { noSlot: true }, topics: { rankAge: true }, only: "", sort: "rankAge", title: "ותק הלפרים" } },
  { label: "עברו ותק דרגה", c: { ranks: ["helper", "moderator", "admin"], topics: { rankAge: true, flags: true }, only: "tenure", sort: "rankAge", title: "עברו ותק דרגה" } },
  { label: "זכאים לקידום", c: { ranks: ["helper", "moderator", "admin"], ex: { noSlot: true, absent: true, delayed: true }, topics: { rankAge: true, promo: true }, only: "promo", sort: "rankAge", title: "זכאים לקידום" } },
  { label: "לא עברו מינימום", c: { ranks: ALL_RANKS, ex: { noSlot: true, absent: true }, topics: { min: true }, only: "fail", sort: "name", title: "לא עברו את המינימום השבוע" } },
  { label: "כל הצוות לפי ותק", c: { ranks: ALL_RANKS, topics: { rankAge: true, teamAge: true }, only: "", sort: "rankAge", title: "ותק הצוות" } },
];

export function applyPreset(cfg: ListConfig, p: ListPreset): ListConfig {
  return {
    ...cfg, ...p.c, ranks: [...(p.c.ranks ?? cfg.ranks)],
    ex: { noSlot: false, absent: false, delayed: false, ...p.c.ex },
    topics: { ...NO_TOPICS, ...p.c.topics },
    group: true,
  };
}

const PLURAL: Record<string, string> = { senior_admin: "אדמינים ראשיים", admin: "אדמינים", moderator: "מודרייטורים", helper: "הלפרים" };
/** שם הדרגה ברבים, כמו בכותרות של הרשימה */
export const rankPlural = (key: string, name: string) => PLURAL[key] ?? name;

export const ageText = (n: number | null) => n == null ? "?" : n === 0 ? "היום" : n === 1 ? "יום אחד" : n < 14 ? `${n} ימים`
  : n < 60 ? `${Math.floor(n / 7) === 1 ? "שבוע" : Math.floor(n / 7) === 2 ? "שבועיים" : Math.floor(n / 7) + " שבועות"}${["", " ויום", " ויומיים"][n % 7] ?? ` ו־${n % 7} ימים`}`
  : `${Math.floor(n / 30)} חודשים`;

/**
 * שם (או סיבה) מהמערכת נכנס לרשימה כטקסט בלבד: בלי עיצוב, בלי תיוג (@everyone, <@...>) ובלי קישור מוסתר ([..](..)),
 * כדי שהדבקה בדיסקורד לא תתייג אף אחד
 */
const mdEsc = (s: string) => s.replace(/([*_~`|\\><@[])/g, "\\$1");

interface MinState { exempt?: string; nodata?: boolean; pass?: boolean; parts: { l: string; have: number; need: number }[] }

function minState(m: ListRow, period: ListPeriod): MinState {
  if (m.notSlot) return { exempt: "לא סלוט", parts: [] };
  const w = m.work;
  if ((period === "current" && m.onLeave) || (period !== "rank" && w?.onLeave)) return { exempt: "בהיעדרות", parts: [] };
  if (!w) return { nodata: true, parts: [] };
  const parts = [
    ...(w.minTickets > 0 ? [{ l: "טיקטים", have: w.tickets, need: w.minTickets }] : []),
    ...(w.minReports > 0 ? [{ l: "רפורטים", have: w.reports, need: w.minReports }] : []),
  ];
  if (!parts.length) return { exempt: "אין מינימום", parts };
  return { pass: period === "rank" ? w.passedWeeks === w.weeks : parts.every((p) => p.have >= p.need), parts };
}

/** מה עשה, וכמה אחוז מהמינימום (100% = בדיוק המינימום). רפורטים בלי מינימום ובלי ערך לא מוצגים */
function workOf(m: ListRow) {
  const w = m.work;
  if (!w) return { has: false, parts: [] as { n: number; l: string; pct: number | null }[], score: 0 };
  const pct = (n: number, need: number) => (need > 0 ? Math.round((n / need) * 100) : null);
  const parts = [{ n: w.tickets, l: "טיקטים", pct: pct(w.tickets, w.minTickets) }];
  if (w.minReports > 0 || w.reports > 0) parts.push({ n: w.reports, l: "רפורטים", pct: pct(w.reports, w.minReports) });
  const pcts = parts.map((p) => p.pct).filter((p): p is number => p !== null);
  return { has: true, parts, score: pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : parts.reduce((a, p) => a + p.n, 0) / 1000 };
}

const hasNext = (d: ListData, m: ListRow) => d.ranks.some((r) => r.level > m.rankLevel);
const minDays = (d: ListData, m: ListRow) => d.ranks.find((r) => r.key === m.rankKey)?.minDays ?? Infinity;
const sitsOf = (m: ListRow) => m.sits.watched + m.sits.took;
const byName = (a: ListRow, b: ListRow) => a.niceName.localeCompare(b.niceName, "he");

/** skip: אנשים שהוסרו ידנית מהרשימה (לפי discordId) */
export function listPeople(d: ListData, c: ListConfig, skip?: ReadonlySet<string>): ListRow[] {
  return d.members
    .filter((m) => !skip?.has(m.discordId))
    .filter((m) => c.ranks.includes(m.rankKey) && !(c.ex.noSlot && m.notSlot) && !(c.ex.absent && m.onLeave) && !(c.ex.delayed && m.rankHold))
    .filter((m) => {
      if (!c.only) return true;
      if (c.only === "promo") return m.promo.ok;
      if (c.only === "tenure") return hasNext(d, m) && m.daysInRank >= minDays(d, m);
      const s = minState(m, d.period);
      return c.only === "fail" ? s.pass === false : s.pass === true;
    })
    .sort((a, b) => {
      if (c.sort === "work") return workOf(b).score - workOf(a).score || byName(a, b);
      if (c.sort === "sits") return sitsOf(b) - sitsOf(a) || byName(a, b);
      if (c.sort === "name") return byName(a, b);
      if (c.sort === "teamAge") return b.daysInTeam - a.daysInTeam || byName(a, b);
      return b.daysInRank - a.daysInRank || byName(a, b);
    });
}

function listLine(d: ListData, m: ListRow, c: ListConfig): string {
  const bits: string[] = [];
  if (c.topics.rankAge) bits.push(`${ageText(m.daysInRank)} כ${m.rankName}`);
  if (c.topics.teamAge) bits.push(`${ageText(m.daysInTeam)} בצוות`);
  if (c.topics.work) {
    const w = workOf(m);
    const text = w.parts.map((p) => `${p.n} ${p.l}${p.pct != null ? ` (${p.pct}%)` : ""}`).join(" · ");
    bits.push(!w.has ? "אין נתונים" : d.period === "rank" ? `ב-${m.work!.weeks} שבועות: ${text}` : text);
  }
  if (c.topics.min || c.only === "pass" || c.only === "fail") { // סינון לפי מינימום תמיד מראה את המספרים
    const s = minState(m, d.period);
    if (s.exempt) bits.push(`פטור (${s.exempt})`);
    else if (s.nodata) bits.push("אין נתונים");
    else if (d.period === "rank") bits.push(s.pass ? `✅ עבר בכל ${m.work!.weeks} השבועות` : `❌ עבר ב-${m.work!.passedWeeks} מתוך ${m.work!.weeks} שבועות`);
    else bits.push(`${s.pass ? "✅ עבר" : "❌ לא עבר"} (${s.parts.map((p) => `${p.have}/${p.need} ${p.l}`).join(", ")})`);
  }
  if (c.topics.promo) bits.push(m.promo.ok ? `⬆️ זכאי ל${m.promo.toName}` : `לא זכאי (${m.promo.reason})`);
  if (c.topics.flags) {
    const f = [m.notSlot && `לא סלוט${m.notSlotReason ? ": " + mdEsc(m.notSlotReason) : ""}`, m.onLeave && "בהיעדרות", m.rankHold && "קידום מעוכב"].filter(Boolean);
    if (f.length) bits.push(f.join(", "));
  }
  if (c.topics.sits) {
    const adminLevel = d.ranks.find((r) => r.key === "admin")?.level ?? Infinity;
    const s: string[] = [];
    if (m.rankKey === "helper" || m.sits.watched) s.push(`👀 צפה ב-${m.sits.watched} סיטים`);
    if (m.rankLevel >= adminLevel || m.sits.took) s.push(`👀 לקח הלפרים ל-${m.sits.took} סיטים`);
    bits.push(s.length ? s.join(" · ") : "בלי סיטים");
  }
  if (c.topics.warnings) bits.push(m.activeWarnings === 0 ? "בלי אזהרות" : m.activeWarnings === 1 ? "⚠️ אזהרה פעילה" : `⚠️ ${m.activeWarnings} אזהרות פעילות`);
  return `- ${c.tag ? `<@${m.discordId}>` : mdEsc(m.niceName)}${bits.length ? " — " + bits.join(" · ") : ""}`;
}

export function listText(d: ListData, c: ListConfig, skip?: ReadonlySet<string>): string {
  const people = listPeople(d, c, skip), out: string[] = [];
  if (c.title.trim()) out.push(`# ${c.title.trim()}`, "");
  if (c.group) {
    for (const r of d.ranks.filter((r) => c.ranks.includes(r.key))) {
      const g = people.filter((m) => m.rankKey === r.key);
      if (!g.length) continue;
      out.push(`## ${rankPlural(r.key, r.name)} (${g.length})`, ...g.map((m) => listLine(d, m, c)), "");
    }
  } else out.push(...people.map((m) => listLine(d, m, c)));
  return out.join("\n").trim();
}

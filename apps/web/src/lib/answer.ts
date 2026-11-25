/**
 * התשובה של העוזר מגיעה כ-Markdown פשוט. כאן היא מפורקת לחלקים, וה-React מציג אותם כטקסט רגיל (בלי HTML).
 * נתמך: # כותרות, "- " ו-"1. " רשימות, טבלאות | a | b |, **מודגש** ו-`קוד`.
 */
export type Inline = { t: "text" | "b" | "code"; v: string };
export type AnswerBlock =
  | { kind: "h"; parts: Inline[] }
  | { kind: "p"; parts: Inline[] }
  | { kind: "li"; parts: Inline[]; num?: string }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "gap" };

const INLINE = /\*\*(.+?)\*\*|`([^`]+)`/g;

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const m of s.matchAll(INLINE)) {
    if (m.index! > at) out.push({ t: "text", v: s.slice(at, m.index) });
    out.push(m[1] !== undefined ? { t: "b", v: m[1] } : { t: "code", v: m[2]! });
    at = m.index! + m[0].length;
  }
  if (at < s.length) out.push({ t: "text", v: s.slice(at) });
  return out;
}

const cells = (line: string) => {
  const t = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return t.split("|").map((c) => c.trim());
};
const isSeparator = (line: string) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line.trim());

export function parseAnswer(text: string): AnswerBlock[] {
  const lines = text.split("\n");
  const out: AnswerBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim().startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) {
        if (!isSeparator(lines[i]!)) rows.push(cells(lines[i]!));
        i++;
      }
      i--;
      const [head = [], ...body] = rows;
      out.push({ kind: "table", head, rows: body });
      continue;
    }
    const h = line.match(/^#{1,4}\s+(.*)$/);
    if (h) { out.push({ kind: "h", parts: parseInline(h[1]!) }); continue; }
    const li = line.match(/^\s*[-*•]\s+(.*)$/);
    if (li) { out.push({ kind: "li", parts: parseInline(li[1]!) }); continue; }
    const num = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (num) { out.push({ kind: "li", parts: parseInline(num[2]!), num: num[1] }); continue; }
    if (!line.trim()) { if (out.at(-1)?.kind !== "gap") out.push({ kind: "gap" }); continue; }
    out.push({ kind: "p", parts: parseInline(line) });
  }
  return out;
}

/** תווים שדיסקורד מפרש, בתוך ערך מהנתונים */
const esc = (s: string) => s.replace(/([*_~`|\\><@[])/g, "\\$1");
const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");

/** טבלה לדיסקורד (שם לא מציג טבלאות): שורה לכל אחד, העמודה הראשונה מודגשת */
export function tableToDiscord(head: string[], rows: string[][]): string {
  const title = head.length ? `-# ${head.map(plain).join(" · ")}\n` : "";
  return title + rows.map((r) => {
    const [first = "", ...rest] = r.map((c) => esc(plain(c)));
    return `- **${first}**${rest.filter(Boolean).map((c) => ` · ${c}`).join("")}`;
  }).join("\n");
}

/** כל התשובה לדיסקורד: הטבלאות כרשימות, השאר כמו שהוא */
export function answerToDiscord(text: string): string {
  return parseAnswer(text).map((b) => {
    switch (b.kind) {
      case "table": return tableToDiscord(b.head, b.rows);
      case "h": return `### ${b.parts.map((p) => p.v).join("")}`;
      case "li": return `${b.num ? `${b.num}.` : "-"} ${inlineText(b.parts)}`;
      case "p": return inlineText(b.parts);
      case "gap": return "";
    }
  }).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
const inlineText = (parts: Inline[]) => parts.map((p) => (p.t === "b" ? `**${esc(p.v)}**` : esc(p.v))).join("");

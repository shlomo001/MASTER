/**
 * תצוגה מקדימה של הודעה בדיסקורד: מפרק את הטקסט לשורות ולחלקים, וה-React מציג אותם כטקסט רגיל (בלי HTML).
 * מה שנתמך: # ## ### כותרות, "- " או "* " רשימה, "> " ציטוט, **מודגש**, __קו תחתון__, תיוג <@ID> ותווים מוגנים (\*, \@, \<).
 */
export type Part = { t: "text" | "b" | "u" | "mention"; v: string };
export interface Block { kind: "h1" | "h2" | "h3" | "li" | "quote" | "p" | "gap"; parts: Part[] }

const INLINE = /\*\*(.+?)\*\*|__(.+?)__|<@!?(\d{17,20})>|\\([*_~`|\\><@[])/g;

export function parseInline(s: string): Part[] {
  const out: Part[] = [];
  const text = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last?.t === "text") last.v += v;
    else out.push({ t: "text", v });
  };
  let at = 0;
  for (const m of s.matchAll(INLINE)) {
    text(s.slice(at, m.index));
    if (m[1] !== undefined) out.push({ t: "b", v: unescape(m[1]) });
    else if (m[2] !== undefined) out.push({ t: "u", v: unescape(m[2]) });
    else if (m[3] !== undefined) out.push({ t: "mention", v: m[3] });
    else text(m[4]!);
    at = m.index! + m[0].length;
  }
  text(s.slice(at));
  return out;
}

const unescape = (s: string) => s.replace(/\\([*_~`|\\><@[])/g, "$1");

export function parseDiscord(text: string): Block[] {
  return text.split("\n").map((line): Block => {
    const m = line.match(/^(#{1,3}) (.*)$/);
    if (m) return { kind: (["h1", "h2", "h3"] as const)[m[1]!.length - 1]!, parts: parseInline(m[2]!) };
    if (line.startsWith("- ") || line.startsWith("* ")) return { kind: "li", parts: parseInline(line.slice(2)) };
    if (line.startsWith("> ")) return { kind: "quote", parts: parseInline(line.slice(2)) };
    if (!line.trim()) return { kind: "gap", parts: [] };
    return { kind: "p", parts: parseInline(line) };
  });
}

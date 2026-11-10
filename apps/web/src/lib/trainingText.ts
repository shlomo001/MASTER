/**
 * פרק בהדרכה נכתב כטקסט פשוט, שורה לכל דבר:
 *   פסקה רגילה
 *   > הערה למדריך (לא נאמרת לנבחנים)
 *   ### כותרת משנה
 *   - שורה ברשימה
 *   `/פקודה {id}` — מה היא עושה
 *   [טקסט](/commands#tickets)   קישור, רק לעמוד באתר הזה
 * הכול מוצג כטקסט (בלי HTML).
 */
export type TBlock =
  | { kind: "p" | "note" | "h3" | "li"; text: string }
  | { kind: "cmd"; text: string; desc: string }
  | { kind: "link"; text: string; to: string };

export function parseTraining(body: string): TBlock[] {
  const out: TBlock[] = [];
  for (const raw of body.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    let m: RegExpMatchArray | null;
    if (line.startsWith("### ")) out.push({ kind: "h3", text: line.slice(4) });
    else if (line.startsWith("> ")) out.push({ kind: "note", text: line.slice(2) });
    else if (line.startsWith("- ")) out.push({ kind: "li", text: line.slice(2) });
    else if ((m = line.match(/^`([^`]+)` — (.*)$/))) out.push({ kind: "cmd", text: m[1]!, desc: m[2]! });
    // קישור רק לעמוד באתר (מתחיל ב-/ אחד), אף פעם לא לאתר אחר
    else if ((m = line.match(/^\[([^\]]+)\]\((\/(?!\/)[\w#/-]*)\)$/))) out.push({ kind: "link", text: m[1]!, to: m[2]! });
    else out.push({ kind: "p", text: line });
  }
  return out;
}

export const TRAINING_FORMAT_HINT = "שורה רגילה = פסקה · > הערה למדריך · ### כותרת משנה · - רשימה · `/פקודה` — הסבר · [טקסט](/commands#tickets) קישור לעמוד באתר";

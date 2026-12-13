import { parseDiscord, type Part } from "./lib/discordText";
import { useToast } from "./ui";

/** כך ההודעה תיראה בדיסקורד. names: שם להצגה לכל תיוג <@ID> */
export function DiscordPreview({ text, names }: { text: string; names?: Map<string, string> }) {
  const part = (p: Part, i: number) => {
    if (p.t === "b") return <strong key={i}>{p.v}</strong>;
    if (p.t === "u") return <u key={i}>{p.v}</u>;
    if (p.t === "mention") return <span key={i} className="dc-mention" dir="auto">@{names?.get(p.v) ?? p.v}</span>;
    return <span key={i}>{p.v}</span>;
  };
  return (
    <div className="dc" dir="rtl">
      {parseDiscord(text).map((b, i) => {
        const parts = b.parts.map(part);
        switch (b.kind) {
          case "h1": return <div key={i} className="dc-h1">{parts}</div>;
          case "h2": return <div key={i} className="dc-h2">{parts}</div>;
          case "h3": return <div key={i} className="dc-h3">{parts}</div>;
          case "li": return <div key={i} className="dc-li">{parts}</div>;
          case "quote": return <div key={i} className="dc-quote">{parts}</div>;
          case "gap": return <div key={i} className="dc-gap" />;
          default: return <div key={i}>{parts}</div>;
        }
      })}
    </div>
  );
}

/**
 * תצוגה מקדימה וכפתור העתקה לנוסח שמדביקים בדיסקורד.
 * missing: מה עוד לא מולא. כל עוד יש כזה, ההעתקה חסומה, אלא אם optional (רק תזכורת).
 */
export function CopyPreview({ text, names, missing = [], what, optional }: { text: string; names?: Map<string, string>; missing?: string[]; what: string; optional?: boolean }) {
  const toast = useToast();
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast("success", `${what} הועתק. אפשר להדביק בדיסקורד.`); }
    catch { toast("danger", "לא הצלחתי להעתיק. אפשר לסמן את הטקסט ולהעתיק ידנית."); }
  };
  return (
    <div className="copy-preview">
      <span className="hint">כך זה ייראה בדיסקורד:</span>
      <DiscordPreview text={text} names={names} />
      {missing.length > 0 && <p className="hint">{optional ? "לא מולא (לא חובה)" : "חסר"}: {missing.join(" · ")}</p>}
      <button type="button" className="btn" disabled={!optional && missing.length > 0} onClick={() => void copy()}>📋 העתקה לדיסקורד</button>
    </div>
  );
}

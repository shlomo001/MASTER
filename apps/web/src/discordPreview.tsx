import { parseDiscord, type Part } from "./lib/discordText";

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

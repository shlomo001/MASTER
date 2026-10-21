import { useState } from "react";

export interface Point { label: string; value: number }

/**
 * גרף עמודות פשוט לסדרה אחת (צבע אחד, בלי מקרא: הכותרת אומרת מה מוצג).
 * הזמן מתקדם משמאל לימין, כמו ברוב הגרפים. ריחוף או מקלדת מציגים את הערך המדויק.
 */
/** total=false: כשסכום הערכים לא אומר כלום (למשל אחוזים), מוצג הערך האחרון במקום הסכום */
export function BarChart({ data, unit, height = 120, total: showTotal = true }: { data: Point[]; unit: string; height?: number; total?: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const total = data.reduce((s, d) => s + d.value, 0);
  const shown = hover !== null ? data[hover] : null;
  if (!data.length) return <p className="empty">אין עדיין נתונים.</p>;
  return (
    <figure className="chart">
      <div className="chart-readout" aria-live="polite">
        {shown ? <><strong className="num">{shown.value}</strong> {unit} · {shown.label}</>
          : showTotal ? <><strong className="num">{total}</strong> {unit} בסך הכול</>
          : <><strong className="num">{data[data.length - 1]!.value}</strong> {unit} · {data[data.length - 1]!.label}</>}
      </div>
      <div className="chart-plot" dir="ltr" style={{ height }} onMouseLeave={() => setHover(null)}>
        <span className="chart-max num" aria-hidden="true">{max}</span>
        {data.map((d, k) => (
          <button key={k} type="button" className={`chart-col ${hover === k ? "on" : ""}`} aria-label={`${d.label}: ${d.value} ${unit}`}
            onMouseEnter={() => setHover(k)} onFocus={() => setHover(k)} onBlur={() => setHover(null)}>
            <span className="chart-bar" style={{ height: `${(d.value / max) * 100}%` }} />
          </button>
        ))}
      </div>
      <figcaption className="chart-axis" dir="ltr">
        <span>{data[0]!.label}</span>
        {data.length > 1 && <span>{data[data.length - 1]!.label}</span>}
      </figcaption>
    </figure>
  );
}

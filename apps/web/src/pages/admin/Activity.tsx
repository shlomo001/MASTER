import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { ACTIVITY, ACTIVITY_ICON, ACTIVITY_TONE, moment } from "../../lib/format";
import type { Evaluation, MemberActivity } from "../../lib/types";
import { Card, DiscordId, Empty, ExportButton, PageHead, useAction, useCan } from "../../ui";

/**
 * פעילות שבועית: עמודה לכל חבר צוות (אחוז מול המינימום של הדרגה, עד 100%).
 * הצבע לפי סטטוס, ותמיד גם אייקון ומילה, כך שלא נשענים על צבע בלבד.
 */
export function ActivityPage() {
  const can = useCan();
  const q = useQuery({ queryKey: ["activity"], queryFn: () => api<Evaluation>("/admin/activity") });
  const [onlyMissing, setOnlyMissing] = useState(false);
  const ev = q.data;
  const rows = (ev?.results ?? []).filter((r) => !onlyMissing || r.pct < 100);
  return (
    <>
      <PageHead title="פעילות" sub={ev?.reportsAt ? `טבלת רפורטים: ${moment(ev.reportsAt)} · טבלת טיקטים: ${ev.ticketsAt ? moment(ev.ticketsAt) : "-"}` : undefined} actions={<ExportButton kind="activity" />} />
      {ev?.error ? <Card tone="warning" title="⏳ אין עדיין חישוב לשבוע הזה" desc={ev.error} /> : (
        <Card tone="info" title={onlyMissing ? `📉 לא עברו את המינימום (${rows.length}/${ev?.results.length ?? 0})` : `📊 פעילות הצוות (${rows.length})`}
          actions={<label className="check"><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> רק מי שלא עבר</label>}>
          <div className="bar-legend" aria-hidden="true">
            <span><i className="swatch" style={{ background: "var(--success)" }} />🟢 פעיל (100%)</span>
            <span><i className="swatch" style={{ background: "var(--warning)" }} />🟡 פעיל חלקית</span>
            <span><i className="swatch" style={{ background: "var(--danger)" }} />🔴 לא פעיל</span>
            <span><i className="swatch" style={{ background: "var(--info)" }} />🗓️ בהיעדרות (נחשב פעיל)</span>
          </div>
          {rows.length ? <ul className="bars">{rows.map((r) => <BarRow key={r.discordId} r={r} />)}</ul>
            : <Empty>{q.isLoading ? "טוען..." : onlyMissing ? "כולם עברו את המינימום 🎉" : "אין נתונים."}</Empty>}
          {ev && ev.skipped.length > 0 && <p className="hint mt">לא נספרו: {ev.skipped.map((s) => `${s.niceName}: ${s.why}`).join(" · ")}</p>}
        </Card>
      )}
      {can("activity") && <ImportCard />}
    </>
  );
}

function BarRow({ r }: { r: MemberActivity }) {
  const parts = r.parts.map((p) => `${p.label} ${p.value}/${p.min}`).join(" · ");
  const label = r.onLeave ? "בהיעדרות (נחשב פעיל)" : `${ACTIVITY_ICON[r.status]} ${ACTIVITY[r.status]}`;
  return (
    <li className="bar-row row-link" tabIndex={0} aria-label={`${r.niceName}: ${r.pct}%, ${label}. ${parts}`}>
      <span className="bar-label"><span aria-hidden="true">{r.onLeave ? "🗓️" : ACTIVITY_ICON[r.status]}</span> <Link className="stretch" to={`/admin/staff/${r.discordId}`}>{r.niceName}</Link> <small>· {r.rankName}</small> <DiscordId id={r.discordId} /></span>
      <span className="bar-track">
        <span className={`bar-fill ${r.onLeave ? "leave" : ACTIVITY_TONE[r.status]}`} style={{ width: `${Math.max(1, r.pct)}%` }} />
      </span>
      <span className="bar-value num">{r.pct}%</span>
      <span className="bar-tip" role="tooltip">{label} · {parts}{r.questions ? ` · Q ${r.questions}` : ""}</span>
    </li>
  );
}

function ImportCard() {
  const act = useAction();
  const [link, setLink] = useState("");
  return (
    <Card className="mt" tone="neutral" title="קליטת טבלה מקישור" desc="בדרך כלל לא צריך: העברה (Forward) של הטבלה לערוץ הפעילות נקלטת לבד.">
      <form className="form mt" onSubmit={async (e) => { e.preventDefault(); if (await act(() => post("/admin/activity/import", { link }), "הטבלה נשלחה לקליטה. הפעילות תתעדכן בעוד כמה שניות.")) setLink(""); }}>
        <label className="lbl">קישור להודעה עם הטבלה<input required value={link} onChange={(e) => setLink(e.target.value)} placeholder="קליק ימני על ההודעה ← Copy Message Link" /></label>
        <div className="btns"><button className="btn">קליטה</button></div>
      </form>
    </Card>
  );
}

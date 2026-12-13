import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { ACTIVITY, ACTIVITY_TONE, moment, weekLabel } from "../../lib/format";
import type { Evaluation, MemberActivity } from "../../lib/types";
import { Card, DiscordId, Empty, ExportButton, PageHead, Tag, useAction, useCan } from "../../ui";

/**
 * פעילות שבועית: קוביות סיכום (לחיצה מסננת), וטבלה שורה לכל חבר צוות:
 * כמה רפורטים וטיקטים מתוך המינימום של הדרגה, פס עם האחוז ותגית מצב. הכל גלוי גם בטלפון.
 */
type Filter = "ACTIVE" | "PARTIAL" | "INACTIVE" | "LEAVE";
const TILES: { key: Filter; icon: string; label: string }[] = [
  { key: "ACTIVE", icon: "🟢", label: "פעילים" },
  { key: "PARTIAL", icon: "🟡", label: "פעילים חלקית" },
  { key: "INACTIVE", icon: "🔴", label: "לא פעילים" },
  { key: "LEAVE", icon: "🗓️", label: "בהיעדרות" },
];
const matches = (r: MemberActivity, f: Filter) => (f === "LEAVE" ? !!r.onLeave : !r.onLeave && r.status === f);

export function ActivityPage() {
  const can = useCan();
  const skippedId = useId();
  // null = עכשיו (הטבלאות האחרונות). אחרת: תחילת שבוע שנשמר בהיסטוריה
  const [week, setWeek] = useState<string | null>(null);
  const weeksQ = useQuery({ queryKey: ["activity-weeks"], queryFn: () => api<{ weeks: string[] }>("/admin/activity/weeks") });
  const weeks = weeksQ.data?.weeks ?? [];
  const q = useQuery({
    queryKey: ["activity", week],
    queryFn: () => api<Evaluation>(week ? `/admin/activity?week=${encodeURIComponent(week)}` : "/admin/activity"),
  });
  const [filter, setFilter] = useState<Filter | null>(null);
  const [term, setTerm] = useState("");
  const ev = q.data;
  const results = ev?.results ?? [];
  const t = term.trim().toLowerCase();
  // השרת כבר ממיין מהאחוז הנמוך לגבוה
  const rows = results.filter((r) => (!filter || matches(r, filter)) && (!t || r.niceName.toLowerCase().includes(t) || r.discordId.includes(t)));
  const title = filter ? TILES.find((x) => x.key === filter)!.label : "פעילות הצוות";
  return (
    <>
      <PageHead title="פעילות"
        sub={week ? `שבוע ${weekLabel(week)} · מהנתונים שנשמרו בסוף השבוע` : ev?.reportsAt ? `טבלת רפורטים: ${moment(ev.reportsAt)} · טבלת טיקטים: ${ev.ticketsAt ? moment(ev.ticketsAt) : "-"}` : undefined}
        actions={!week && <ExportButton kind="activity" />} />
      <WeekPicker weeks={weeks} week={week} onChange={(w) => { setWeek(w); setFilter(null); }} />
      {ev?.error ? <Card tone="warning" title={week ? "אין נתונים לשבוע הזה" : "⏳ אין עדיין חישוב לשבוע הזה"} desc={ev.error} /> : (
        <Card tone="info" title={`📊 ${title} (${rows.length})`}>
          <div className="rep-tiles">
            {TILES.map((x) => {
              const n = results.filter((r) => matches(r, x.key)).length;
              return (
                <button key={x.key} type="button" className="rep-tile" aria-pressed={filter === x.key} disabled={!n}
                  onClick={() => setFilter(filter === x.key ? null : x.key)}>
                  <span className="rep-tile-num num">{n}</span>
                  <span className="rep-tile-label">{x.icon} {x.label}</span>
                </button>
              );
            })}
            <button type="button" className="rep-tile" disabled={!ev?.skipped.length}
              onClick={() => document.getElementById(skippedId)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
              <span className="rep-tile-num num">{ev?.skipped.length ?? 0}</span>
              <span className="rep-tile-label">⚪ לא נספרו</span>
            </button>
          </div>
          <div className="rep-tools">
            <input type="search" className="list-search" value={term} placeholder="🔎 חיפוש לפי שם או ID" aria-label="חיפוש בפעילות" onChange={(e) => setTerm(e.target.value)} />
            {filter && <button type="button" className="btn small" onClick={() => setFilter(null)}>הצגת כולם</button>}
          </div>
          {rows.length ? (
            <table className="rep-table">
              <thead><tr><th>שם</th><th>דרגה</th><th>רפורטים</th><th>טיקטים</th><th>{week ? "אחוז" : "השבוע"}</th><th>מצב</th></tr></thead>
              <tbody>{rows.map((r) => <ActivityRow key={r.discordId} r={r} />)}</tbody>
            </table>
          ) : <Empty>{q.isLoading ? "טוען..." : t ? "לא נמצא אף אחד בחיפוש." : filter ? `אין אף אחד ב${title}.` : "אין נתונים."}</Empty>}
          {ev && ev.skipped.length > 0 && (
            <>
              <h3 className="rep-head" id={skippedId}>⚪ לא נספרו ({ev.skipped.length})</h3>
              <ul className="rows">
                {ev.skipped.map((s) => (
                  <li className="row" key={s.discordId}>
                    <div className="grow">
                      <Link className="title" to={`/admin/staff/${s.discordId}`}><bdi>{s.niceName}</bdi></Link>
                      <div className="meta">{s.why}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}
      {can("activity") && !week && <ImportCard />}
    </>
  );
}

/**
 * בחירת שבוע: "עכשיו" (חישוב חי מהטבלאות האחרונות) או שבוע שנשמר בהיסטוריה.
 * ▶ אחורה בזמן (ימינה ב-RTL זה הקודם), ◀ קדימה.
 */
function WeekPicker({ weeks, week, onChange }: { weeks: string[]; week: string | null; onChange: (w: string | null) => void }) {
  if (!weeks.length) return null;
  const i = week ? weeks.indexOf(week) : -1; // -1 = עכשיו
  const older = i + 1 < weeks.length ? weeks[i + 1]! : undefined;
  const newer = i > 0 ? weeks[i - 1]! : i === 0 ? null : undefined;
  return (
    <div className="rep-tools week-picker" role="group" aria-label="בחירת שבוע">
      <button type="button" className="btn small" disabled={older === undefined} onClick={() => older && onChange(older)} aria-label="שבוע קודם">▶ קודם</button>
      <select value={week ?? ""} aria-label="שבוע" onChange={(e) => onChange(e.target.value || null)}>
        <option value="">עכשיו (הטבלאות האחרונות)</option>
        {weeks.map((w) => <option key={w} value={w}>שבוע {weekLabel(w)}</option>)}
      </select>
      <button type="button" className="btn small" disabled={newer === undefined} onClick={() => newer !== undefined && onChange(newer)} aria-label="שבוע הבא">הבא ◀</button>
    </div>
  );
}

/** "45/20" מול המינימום, ירוק כשעבר. בלי מינימום לדרגה: "-" */
function PartCell({ r, label, title }: { r: MemberActivity; label: string; title: string }) {
  const p = r.parts.find((x) => x.label === label);
  return (
    <td className="rep-part num" data-label={title}>
      {p ? <span className={p.value >= p.min ? "part-ok" : undefined}>{p.value}/{p.min}</span> : <span className="hint">-</span>}
      {label === "R" && r.questions > 0 && <small className="hint"> · Q {r.questions}</small>}
    </td>
  );
}

function ActivityRow({ r }: { r: MemberActivity }) {
  const tone = r.onLeave ? "leave" : ACTIVITY_TONE[r.status];
  return (
    <tr>
      <td className="rep-name">
        <Link to={`/admin/staff/${r.discordId}`}><bdi>{r.niceName}</bdi></Link>
        <div><DiscordId id={r.discordId} /></div>
      </td>
      <td className="rep-rank">{r.rankName}</td>
      <PartCell r={r} label="R" title="רפורטים" />
      <PartCell r={r} label="טיקטים" title="טיקטים" />
      <td className="rep-week">
        <span className="rep-bar" aria-label={`${r.pct}% מהמינימום`}>
          <span className="bar-track"><span className={`bar-fill ${tone}`} style={{ width: `${Math.max(1, r.pct)}%` }} /></span>
          <span className="rep-pct num">{r.pct}%</span>
        </span>
      </td>
      <td className="rep-tags">
        {r.onLeave ? <Tag tone="info">🗓️ בהיעדרות (נחשב פעיל)</Tag> : <Tag tone={ACTIVITY_TONE[r.status]}>{ACTIVITY[r.status]}</Tag>}
      </td>
    </tr>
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

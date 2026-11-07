import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { day, weekLabel } from "../../lib/format";
import { share } from "../../lib/sits";
import type { SitRecord, SitRow, SitWeekView } from "../../lib/types";
import { Card, ConfirmDialog, Empty, errText, PageHead, useAction } from "../../ui";

/**
 * צפיות בסיטים לפי שבוע (מאיפוס לאיפוס): כמה כל הלפר צפה, כמה כל אדמין לקח (רשימה לכל דרגה),
 * וההתפקדויות עצמן עם חוות הדעת. נפרד מניתוח הרפורטים והטיקטים.
 */
export function SitsPage() {
  const [week, setWeek] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["sits", week], queryFn: () => api<SitWeekView>(`/admin/sits${week ? `?week=${encodeURIComponent(week)}` : ""}`) });
  const act = useAction();
  const [hide, setHide] = useState<SitRecord | null>(null);
  const d = q.data;
  return (
    <>
      <PageHead title="צפיות בסיטים" sub="הלפרים שצפו בסיטים, ומי לקח אותם. שבוע נמדד מאיפוס לאיפוס, כמו הפעילות."
        actions={d && d.weeks.length > 1 && (
          <label className="lbl inline-lbl">שבוע
            <select value={d.weekStart} onChange={(e) => setWeek(e.target.value)}>
              {d.weeks.map((w, n) => <option key={w} value={w}>{weekLabel(w)}{n === 0 ? " (נוכחי)" : ""}</option>)}
            </select>
          </label>
        )} />
      {!d ? <Card desc={q.isLoading ? "טוען..." : errText(q.error)} /> : (
        <>
          <div className="grid-2">
            <Card tone="info" title={`👀 הלפרים: כמה צפו · שבוע ${weekLabel(d.weekStart)}`}>
              <SitTable rows={d.helpers} who="הלפר" empty="אין הלפרים בצוות." />
            </Card>
            <Card tone="gold" title="🧑‍🏫 לקחו הלפרים לצפייה">
              {d.takers.length ? d.takers.map((g) => (
                <Fragment key={g.rankKey}>
                  <h3 className="rep-head">{g.rankName}</h3>
                  <SitTable rows={g.rows} who={g.rankName} taker empty="" />
                </Fragment>
              )) : <Empty>אין אדמינים בצוות.</Empty>}
            </Card>
          </div>
          <Card className="mt" title={`📋 התפקדויות השבוע (${d.records.length})`} desc="חוות הדעת גלויה רק למנהלים ולהנהלה. ההלפר רואה בעמוד שלו רק את הכמות.">
            {d.records.length ? (
              <ul className="rows">
                {d.records.map((r) => (
                  <li key={r.id} className="row">
                    <div className="grow">
                      <div className="title">
                        #{r.number} · <Person id={r.takerId} name={r.takerName} /> ({r.takerRank}) לקח את <Person id={r.helperId} name={r.helperName} /> · {r.sits} סיטים
                      </div>
                      <div className="meta">חוות דעת: {r.opinion}</div>
                      <div className="meta">{day(r.createdAt)}</div>
                    </div>
                    {d.canHide && <button className="btn small" onClick={() => setHide(r)}>מחיקה</button>}
                  </li>
                ))}
              </ul>
            ) : <Empty>אין התפקדויות בשבוע הזה.</Empty>}
          </Card>
        </>
      )}
      <ConfirmDialog open={!!hide} tone="danger" title={`מחיקת התפקדות #${hide?.number ?? ""} מהאתר`} confirm="מחיקה מהאתר"
        body={<p>הצפייה לא תיספר ולא תופיע יותר באתר. ההודעה בדיסקורד לא נמחקת, ואותה מוחקים ידנית.</p>}
        onClose={() => setHide(null)}
        onConfirm={() => act(() => post(`/admin/sits/${hide!.id}/hide`, {}), `התפקדות #${hide!.number} נמחקה מהאתר.`)} />
    </>
  );
}

const Person = ({ id, name }: { id: string; name: string | null }) => <Link to={`/admin/staff/${id}`}><bdi>{name ?? id}</bdi></Link>;

/** שורה לכל אחד, מהרב למעט. הפס יחסי למי שעשה הכי הרבה ברשימה, ו-0 בולט באדום */
function SitTable({ rows, who, taker, empty }: { rows: SitRow[]; who: string; taker?: boolean; empty: string }) {
  if (!rows.length) return empty ? <Empty>{empty}</Empty> : null;
  const max = Math.max(...rows.map((r) => r.sits));
  return (
    <table className="rep-table">
      <thead><tr><th>{who}</th><th>סיטים</th><th>{taker ? "הלפרים שונים" : "התפקדויות"}</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.discordId}>
            <td className="rep-name"><Person id={r.discordId} name={r.name} /></td>
            <td className="rep-week">
              <span className="rep-bar" aria-label={`${r.sits} סיטים`}>
                <span className="bar-track"><span className={`bar-fill ${r.sits ? "success" : "danger"}`} style={{ width: `${Math.max(1, share(r.sits, max))}%` }} /></span>
                <span className="rep-pct num">{r.sits}</span>
              </span>
            </td>
            <td className="num" data-label={taker ? "הלפרים שונים" : "התפקדויות"}>{taker ? r.helpers : r.watches}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

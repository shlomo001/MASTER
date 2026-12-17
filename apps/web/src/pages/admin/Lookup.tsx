import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import { extractDiscordId } from "../../lib/discordId";
import { ACTIVITY, day, daysLeft, until } from "../../lib/format";
import type { Lookup } from "../../lib/types";
import { Card, DiscordId, Empty, errText, Field, PageHead, Tag } from "../../ui";

/**
 * בדיקת ID: מדביקים Discord ID (או תיוג, או קישור לפרופיל) ומקבלים כרטיס אחד על האדם.
 * רישומי התפקדויות ונתוני הנהלה מופיעים רק למי שכבר רואה אותם בעמודים שלהם.
 */
export function LookupPage() {
  const [params, setParams] = useSearchParams();
  const id = params.get("id");
  const [input, setInput] = useState(id ?? "");
  const parsed = extractDiscordId(input);
  const q = useQuery({ queryKey: ["lookup", id], enabled: !!id, queryFn: () => api<Lookup>(`/admin/lookup/${id}`) });
  return (
    <>
      <PageHead title="בדיקת ID" sub="מדביקים Discord ID, תיוג או קישור לפרופיל, ומקבלים את כל מה שידוע עליו במערכת. גם על מי שלא בצוות." />
      <Card>
        <form className="form" onSubmit={(e) => { e.preventDefault(); if (parsed) setParams({ id: parsed }); }}>
          <div className="inline">
            <label className="lbl">Discord ID
              <input dir="ltr" value={input} onChange={(e) => setInput(e.target.value)} placeholder="קליק ימני על המשתמש ← Copy User ID" required />
            </label>
            <div className="btns" style={{ alignSelf: "end" }}><button className="btn primary" disabled={!parsed}>בדיקה</button></div>
          </div>
          {input && !parsed && <p className="hint">לא מצאתי כאן Discord ID (מספר של 17 עד 20 ספרות).</p>}
        </form>
      </Card>
      {id && (q.data ? <Result r={q.data} /> : <Card className="mt" desc={q.isLoading ? "בודק..." : errText(q.error)} />)}
    </>
  );
}

const STATE = { staff: ["בצוות עכשיו", "success"], removed: ["הוסר מהצוות", "warning"], never: ["אף פעם לא היה בצוות", "neutral"] } as const;

function Result({ r }: { r: Lookup }) {
  const name = r.staff?.niceName ?? r.serverName ?? r.discordName ?? "לא ידוע";
  const [stateText, stateTone] = STATE[r.state];
  return (
    <div className="grid-2 mt">
      <div className="stack">
        <Card tone={r.blacklist.active ? "danger" : stateTone} title={<bdi>{name}</bdi>}
          actions={r.staff && <Link className="btn small" to={`/admin/staff/${r.discordId}`}>לעמוד שלו</Link>}>
          <div className="flags">
            <Tag tone={stateTone}>{stateText}</Tag>
            <Tag tone={r.inServer ? "info" : "neutral"}>{r.inServer ? "בשרת הדיסקורד" : "לא בשרת"}</Tag>
            {r.blacklist.active && <Tag tone="danger">⛔ ברשימה השחורה</Tag>}
            {r.talkNeed && <Tag tone={r.talkNeed.serious ? "danger" : "warning"}>🗣️ ממתין לשיחה</Tag>}
          </div>
          <div className="fields mt">
            <Field name="Discord ID"><DiscordId id={r.discordId} /></Field>
            {r.discordName && <Field name="שם משתמש"><bdi>{r.discordName}</bdi></Field>}
            {r.staff && <>
              <Field name="דרגה">{r.staff.rankName} · {r.staff.daysInRank} ימים בדרגה</Field>
              <Field name="בצוות">{r.staff.daysInTeam} ימים · מאז {day(r.staff.joinedAt)}</Field>
              {r.state === "staff" && <Field name="פעילות">{r.staff.notSlot ? `לא סלוט${r.staff.notSlotReason ? ` (${r.staff.notSlotReason})` : ""}` : `${ACTIVITY[r.staff.activity]}${r.staff.activityPct !== null ? ` · השבוע ${r.staff.activityPct}%` : ""}`}</Field>}
            </>}
          </div>
        </Card>
        <Card tone={r.warnings.length ? "warning" : "success"} title={`⚠️ אזהרות פעילות (${r.warnings.length})`}
          actions={r.warnings.length > 0 && <Link className="btn small" to="/admin/warnings">לאזהרות</Link>}>
          {r.warnings.length ? (
            <ul className="rows">
              {r.warnings.map((w) => (
                <li className="row" key={w.number}>
                  <div className="grow">
                    <div className="title">#{w.number} · {w.typeLabel}</div>
                    <div className="meta">{w.reason} · {w.expiresAt ? `יורדת ב-${day(w.expiresAt)}` : "ללא תפוגה"}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : <Empty>אין אזהרות פעילות.</Empty>}
        </Card>
        {r.removals.length > 0 && (
          <Card tone="neutral" title="📤 הסרות מהצוות">
            <ul className="rows">
              {r.removals.map((x) => (
                <li className="row" key={x.at}>
                  <div className="grow">
                    <div className="title">{day(x.at)}</div>
                    <div className="meta">{x.reason ?? "בלי סיבה (רול ידני, יציאה מהשרת או Kick)"}</div>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <div className="stack">
        <Card title="📋 עוד פרטים">
          <div className="fields">
            <Field name="היעדרות">{r.leave ? `${r.leave.current ? "בהיעדרות עכשיו" : "מתוכננת"}: ${day(r.leave.fromDate)} עד ${day(r.leave.toDate)}` : "אין"}</Field>
            <Field name="עיכוב דרגה">{r.rankHold ? <Link to="/admin/rankholds">#{r.rankHold.number} · {until(r.rankHold.expiresAt)} · {r.rankHold.reason}</Link> : "אין"}</Field>
            <Field name="רשימה שחורה">
              {r.blacklist.active
                ? <Link to="/admin/blacklist">#{r.blacklist.active.number} · {until(r.blacklist.active.expiresAt)} {daysLeft(r.blacklist.active.daysLeft)} · {r.blacklist.active.reason}</Link>
                : r.blacklist.count ? `לא חסום עכשיו (היה ${r.blacklist.count === 1 ? "פעם אחת" : `${r.blacklist.count} פעמים`})` : "לא חסום"}
            </Field>
            <Field name="צפיות בסיטים">צפה: {r.sits.watched} סיטים · לקח הלפרים: {r.sits.took} סיטים</Field>
            <Field name="צריכים שיחה">
              {r.talkNeed ? <Link to="/admin/talks">#{r.talkNeed.number}{r.talkNeed.serious ? " · חמור" : ""} · {r.talkNeed.reason}</Link> : "לא ממתין"}
              {r.talksDone > 0 && <span className="hint"> · {r.talksDone === 1 ? "שיחה אחת" : `${r.talksDone} שיחות`} בעבר</span>}
            </Field>
            {r.records && <Field name="התפקדויות"><Link to="/records">שיחות: {r.records.talks} · הדרכות: {r.records.trainings}</Link></Field>}
            {r.mgmt && <Field name="הנהלה"><Link to="/mgmt">{r.mgmt.role ?? "הנהלה"}{r.mgmt.status !== "ACTIVE" ? " (עזב)" : ""} · אזהרות פעילות: {r.mgmt.activeWarnings}</Link></Field>}
          </div>
        </Card>
      </div>
    </div>
  );
}

import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useMatch } from "react-router-dom";
import { api, post } from "../lib/api";
import { day, isoDay, SCORE } from "../lib/format";
import type { CheckinView, MgmtProfile, MgmtRow, MgmtWarningView, MyMgmt } from "../lib/types";
import { Card, ConfirmDialog, DiscordId, Empty, errText, PageHead, Tag, useAction, useMediaQuery } from "../ui";

/**
 * הנהלה (מעל הצוות): רק תיעוד דרגה ואזהרות שיורדות. בדיסקורד לא עושים להם כלום (רק הודעה פרטית על אזהרה).
 * זמין רק למנהל קהילה ומעלה, ופעולות רק על מי שנמוך ממך (השרת אוכף).
 */

export const WARN_LABEL = { SINGLE: "רגילה", DOUBLE: "כפולה", PRE_REMOVAL: "לפני העפה" } as const;

/** "יורדת ב-D.M (עוד X ימים)" */
export function expiryText(w: { expiresAt: string | null; expiryText?: string | null }) {
  if (w.expiryText) return w.expiryText;
  if (!w.expiresAt) return "ללא תפוגה";
  const days = Math.max(0, Math.ceil((+new Date(w.expiresAt) - Date.now()) / 86_400_000));
  return `יורדת ב-${day(w.expiresAt)} (${days === 0 ? "היום" : days === 1 ? "מחר" : `עוד ${days} ימים`})`;
}

export function MgmtPage() {
  const selected = useMatch("/mgmt/:id")?.params.id;
  const wide = useMediaQuery("(min-width: 1100px)");
  const list = <MgmtList selectedId={selected} />;
  if (!wide) return selected ? <MgmtProfileView id={selected} /> : (<><PageHead title="הנהלה" sub="תיעוד דרגה ואזהרות להנהלה. בלי שום פעולה בדיסקורד." />{list}</>);
  return (
    <div className="workspace">
      <aside className="ws-list" aria-label="רשימת ההנהלה">{list}</aside>
      <section className="ws-main">
        {selected ? <MgmtProfileView id={selected} /> : (
          <PageHead title="הנהלה" sub="בחר חבר הנהלה מהרשימה. כאן רק מתעדים דרגה ונותנים אזהרות: בדיסקורד לא נפתח חדר ולא ניתנים רולים." />
        )}
      </section>
    </div>
  );
}

function MgmtList({ selectedId }: { selectedId?: string }) {
  const q = useQuery({ queryKey: ["mgmt-members"], queryFn: () => api<MgmtRow[]>("/mgmt/members") });
  const [term, setTerm] = useState("");
  const t = term.trim().toLowerCase();
  const rows = (q.data ?? []).filter((m) => !t || m.name.toLowerCase().includes(t) || m.discordId.includes(t));
  return (
    <Card className="staff-panel" title={`הנהלה${q.data ? ` (${rows.length})` : ""}`}>
      <input type="search" className="list-search" value={term} placeholder="🔎 חיפוש לפי שם או ID" aria-label="חיפוש ברשימת ההנהלה" onChange={(e) => setTerm(e.target.value)} />
      {q.error ? <Empty>{errText(q.error)}</Empty> : rows.length ? (
        <ul className="rows">
          {rows.map((m) => (
            <li key={m.discordId} className={`row row-link${m.discordId === selectedId ? " selected" : ""}`} aria-current={m.discordId === selectedId ? "page" : undefined}>
              <div className="grow">
                <Link className="title" to={`/mgmt/${m.discordId}`}>{m.name}</Link>
                <div className="meta">{m.topRoleName ?? "-"}</div>
                <DiscordId id={m.discordId} />
              </div>
              <div className="flags">{m.activeWarnings > 0 && <Tag tone={m.score >= 3 ? "danger" : "warning"}>⚠️ {m.activeWarnings}</Tag>}</div>
            </li>
          ))}
        </ul>
      ) : <Empty>{q.isLoading ? "טוען..." : "לא נמצאו חברי הנהלה. בודקים בהגדרות שנבחרו רולי הדרגות והרולים המוחרגים."}</Empty>}
    </Card>
  );
}

function MgmtProfileView({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["mgmt-profile", id], queryFn: () => api<MgmtProfile>(`/mgmt/members/${id}`) });
  if (q.isLoading) return <PageHead title="חבר הנהלה" />;
  if (q.error) return (<><PageHead title="חבר הנהלה" /><Card desc={errText(q.error)} /></>);
  const p = q.data!;
  return (
    <Fragment key={p.discordId}>
      <PageHead title={p.name}
        sub={<>{p.topRoleName ?? "-"} · {p.status === "REMOVED" ? "כבר לא בהנהלה" : "בהנהלה"} · מתועד מאז {day(p.firstSeenAt)} · <DiscordId id={p.discordId} /></>}
        actions={<Link className="btn small" to="/mgmt">→ לרשימה</Link>} />
      <div className="grid-2">
        <div className="stack">
          <MgmtWarningsCard p={p} />
          <CheckinsCard id={p.discordId} />
        </div>
        <div className="stack">
          <Card title="📈 תיעוד דרגה" desc="מתי עבר מרול לרול, לפי הרולים בדיסקורד.">
            {p.history.length ? (
              <ol className="timeline">
                {p.history.map((h, i) => (
                  <li key={i}><span className="dot" /><span>
                    <strong className="rank">{h.toRoleName ?? "יצא מההנהלה"}</strong>
                    <span className="meta"> · {day(h.changedAt)}{h.fromRoleName ? ` · מ-${h.fromRoleName}` : h.toRoleName ? " · נכנס להנהלה" : ""}</span>
                  </span></li>
                ))}
              </ol>
            ) : <Empty>אין עדיין תיעוד.</Empty>}
          </Card>
          <PastWarnings warnings={p.past} showWho />
        </div>
      </div>
    </Fragment>
  );
}

const CHECKIN_KIND: Record<CheckinView["kind"], string> = {
  talks: "🗣️ שיחה", trainings: "🎓 הדרכה", sits: "👀 צפייה בסיט", warnings: "⚠️ אזהרה", mgmtWarnings: "⚠️ אזהרת הנהלה",
  blacklist: "⛔ רשימה שחורה", promote: "⬆️ קידום", demote: "⬇️ הורדה",
};
const CHECKIN_ROLE: Record<CheckinView["role"], string> = { by: "", attended: " · נכח", trainer: " · העביר" };

/** כל ההתפקדויות שהוא מילא או השתתף בהן, מהבוט ומהאתר. רישומים שהוסרו מהאתר לא מופיעים */
function CheckinsCard({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["mgmt-checkins", id], queryFn: () => api<CheckinView[]>(`/mgmt/members/${id}/checkins`) });
  const [kind, setKind] = useState<CheckinView["kind"] | "">("");
  const [days, setDays] = useState(0);
  const inRange = (q.data ?? []).filter((r) => !days || +new Date(r.at) > Date.now() - days * 86_400_000);
  const rows = kind ? inRange.filter((r) => r.kind === kind) : inRange;
  const counts = inRange.reduce<Record<string, number>>((m, r) => ({ ...m, [r.kind]: (m[r.kind] ?? 0) + 1 }), {});
  return (
    <Card title={`📋 ההתפקדויות שלו${q.data ? ` (${rows.length})` : ""}`}
      desc={q.data?.length ? Object.entries(CHECKIN_KIND).filter(([k]) => counts[k]).map(([k, label]) => `${label}: ${counts[k]}`).join(" · ") : undefined}
      actions={q.data?.length ? (
        <div className="inline">
          <select aria-label="טווח זמן" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={0}>מאז ומעולם</option><option value={7}>7 ימים</option><option value={30}>30 ימים</option>
            <option value={90}>90 ימים</option><option value={365}>שנה</option>
          </select>
          <select aria-label="סינון לפי סוג" value={kind} onChange={(e) => setKind(e.target.value as CheckinView["kind"] | "")}>
            <option value="">כל הסוגים</option>
            {Object.entries(CHECKIN_KIND).map(([k, label]) => <option key={k} value={k}>{label} ({counts[k] ?? 0})</option>)}
          </select>
        </div>
      ) : undefined}>
      {q.error ? <Empty>{errText(q.error)}</Empty> : rows.length ? (
        <ul className="rows">
          {rows.map((r, i) => (
            <li className="row" key={`${r.kind}-${r.number ?? i}-${r.at}`}>
              <div className="grow">
                <div className="title">{CHECKIN_KIND[r.kind]}{r.number ? ` #${r.number}` : ""}{CHECKIN_ROLE[r.role]}</div>
                {r.targetNames.length > 0 && <div className="meta">על: {r.targetNames.join(", ")}</div>}
                {r.subject && <div className="meta">{r.subject}</div>}
                <div className="meta">{day(r.at)}</div>
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty>{q.isLoading ? "טוען..." : q.data?.length ? "אין התפקדויות בסינון הזה." : "אין התפקדויות רשומות."}</Empty>}
    </Card>
  );
}

function MgmtWarningsCard({ p }: { p: MgmtProfile }) {
  const act = useAction();
  const [form, setForm] = useState({ reason: "", type: "SINGLE", expiry: "default", days: 30, until: "", text: "" });
  const [remove, setRemove] = useState<MgmtWarningView | null>(null);
  const expiry = form.expiry === "days" ? { days: form.days } : form.expiry === "until" ? { until: form.until } : form.expiry === "never" ? { days: 0 } : form.expiry === "text" ? { expiryText: form.text } : {};
  const can = p.canAct && p.status === "ACTIVE";
  return (
    <Card tone={p.active.length ? "warning" : "success"} title="⚠️ אזהרות פעילות" actions={<Tag>{SCORE[p.score] ?? p.score}</Tag>}>
      {p.active.length ? (
        <ul className="rows">
          {p.active.map((w) => (
            <li className="row" key={w.id}>
              <div className="grow">
                <div className="title">#{w.number} · {WARN_LABEL[w.type]}</div>
                <div className="meta">{w.reason}</div>
                <div className="meta">ניתנה {day(w.issuedAt)} · <strong>{expiryText(w)}</strong></div>
              </div>
              {can && <button className="btn small" onClick={() => setRemove(w)}>הסרה</button>}
            </li>
          ))}
        </ul>
      ) : <Empty>אין אזהרות פעילות.</Empty>}
      {!can && p.status === "ACTIVE" && <p className="hint mt">אפשר לתת ולהסיר אזהרות רק למי שנמוך ממך.</p>}
      {can && <form className="form mt" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => post(`/mgmt/members/${p.discordId}/warnings`, { reason: form.reason, type: form.type, ...expiry }), "האזהרה נרשמה ונשלחה לו הודעה פרטית.")) setForm({ ...form, reason: "", text: "" });
      }}>
        <h3 className="card-title">מתן אזהרה</h3>
        <label className="lbl">סיבה<textarea required maxLength={500} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        <div className="inline">
          <label className="lbl">סוג
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="SINGLE">רגילה</option><option value="DOUBLE">כפולה</option><option value="PRE_REMOVAL">לפני העפה</option>
            </select>
          </label>
          <label className="lbl">תפוגה
            <select value={form.expiry} onChange={(e) => setForm({ ...form, expiry: e.target.value })}>
              <option value="default">לפי ברירת המחדל לסוג</option><option value="days">אחרי מספר ימים</option>
              <option value="until">בתאריך</option><option value="never">ללא תפוגה</option>
              <option value="text">טקסט חופשי (לא יורדת לבד)</option>
            </select>
          </label>
          {form.expiry === "days" && <label className="lbl">ימים<input type="number" min={1} value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} /></label>}
          {form.expiry === "until" && <label className="lbl">עד<input type="date" required min={isoDay(1)} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} /></label>}
          {form.expiry === "text" && <label className="lbl">תאריך תום<input required maxLength={200} placeholder="למשל: החלטה של ..." value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} /></label>}
        </div>
        <p className="hint">הוא מקבל הודעה פרטית. אם השרת השני מחובר, נשלחת גם התפקדות לערוץ אזהרות ההנהלה.</p>
        <div className="btns"><button className="btn primary">מתן אזהרה</button></div>
      </form>}
      <ConfirmDialog open={!!remove} title={`הסרת אזהרה #${remove?.number ?? ""}`} confirm="הסרת האזהרה" reasonLabel="סיבת ההסרה (לא חובה)"
        onClose={() => setRemove(null)} onConfirm={(why) => act(() => post(`/mgmt/warnings/${remove!.id}/remove`, { why: why || undefined }), "האזהרה הוסרה ונשלחה לו הודעה פרטית.")} />
    </Card>
  );
}

function PastWarnings({ warnings, showWho = false }: { warnings: MgmtWarningView[]; showWho?: boolean }) {
  if (!warnings.length) return null;
  return (
    <Card title="🗂️ אזהרות קודמות">
      <ul className="rows">
        {warnings.map((w) => (
          <li className="row" key={w.id}>
            <div className="grow">
              <div className="title">#{w.number} · {WARN_LABEL[w.type]}</div>
              <div className="meta">{w.reason}</div>
              <div className="meta">ניתנה {day(w.issuedAt)}{w.removedAt ? ` · ${w.removeWhy === "expired" ? "ירדה" : "הוסרה"} ${day(w.removedAt)}` : ""}
                {w.removeWhy && w.removeWhy !== "expired" ? ` · ${w.removeWhy}` : ""}
                {showWho && w.removedBy && w.removedBy !== "system" ? <> · הוסרה על ידי <DiscordId id={w.removedBy} /></> : null}</div>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** האזור האישי של חבר הנהלה: האזהרות שלו ומתי כל אחת יורדת */
export function MyMgmtCard() {
  const q = useQuery({ queryKey: ["my-mgmt"], queryFn: () => api<MyMgmt | null>("/me/mgmt") });
  if (!q.data) return null;
  const m = q.data;
  return (
    <>
      <Card tone={m.active.length ? "warning" : "success"} title="⚠️ האזהרות שלי (הנהלה)" actions={<Tag>{SCORE[m.score] ?? m.score}</Tag>}
        desc={m.topRoleName ? `הדרגה שלך: ${m.topRoleName}` : undefined}>
        {m.active.length ? (
          <ul className="rows">
            {m.active.map((w) => (
              <li className="row" key={w.id}>
                <div className="grow">
                  <div className="title">#{w.number} · {WARN_LABEL[w.type]}</div>
                  <div className="meta">{w.reason}</div>
                  <div className="meta">ניתנה {day(w.issuedAt)} · <strong>{expiryText(w)}</strong></div>
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>אין לך אזהרות פעילות. 🎉</Empty>}
      </Card>
      <PastWarnings warnings={m.past} />
    </>
  );
}

import { Fragment, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, patch, post } from "../../lib/api";
import { ACTIVITY, ACTIVITY_ICON, ACTIVITY_TONE, day, daysLeft, isoDay, measured, SCORE } from "../../lib/format";
import type { Activity, StaffProfile } from "../../lib/types";
import { Card, ConfirmDialog, DiscordId, DurationPicker, Empty, errText, Field, LockButton, LockCheck, LockTag, PageHead, Tag, useAction, useCan, useMediaQuery, useStaff, type DurationValue } from "../../ui";
import { TimelineCard } from "../Me";
import { useRanks, useStaffFilter } from "./StaffList";
import { usePromote } from "./promote";
import { BarChart } from "../../charts";

/** עמוד חבר צוות להנהלה: כל הפעולות שיש בבוט, במקום אחד. */
export function StaffProfilePage() {
  const id = useParams().id!;
  const can = useCan();
  const q = useQuery({ queryKey: ["staff-profile", id], queryFn: () => api<StaffProfile>(`/admin/staff/${id}`) });
  if (q.isLoading) return <PageHead title="חבר צוות" actions={<ProfileNav id={id} />} />;
  if (q.error) return (<><PageHead title="חבר צוות" actions={<ProfileNav id={id} />} /><Card desc={errText(q.error)} /></>);
  const p = q.data!;
  const removed = p.status === "REMOVED";
  // key לפי האדם: במעבר בין אנשים כל הטפסים (דרגה, שם וכו') נבנים מחדש עם הערכים שלו
  return (
    <Fragment key={p.discordId}>
      <PageHead title={p.niceName}
        sub={<>{p.rankName} · {removed ? "הוסר מהצוות" : p.status === "ON_LEAVE" ? "🗓️ בהיעדרות" : "פעיל בצוות"} · בצוות מאז {day(p.joinedAt)} · <DiscordId id={p.discordId} /></>}
        actions={<>
          <ProfileNav id={p.discordId} />
          {can("log") && <Link className="btn small" to={`/admin/log?member=${p.discordId}`}>📜 הפעולות שלו ביומן</Link>}
        </>} />
      {removed ? (can("staff.remove") ? <RemovedActions p={p} /> : <Card desc="הוא הוסר מהצוות." />) : (
        <div className="grid-2">
          <div className="stack">
            {(can("staff.rank") || can("staff.edit")) && <Manage p={p} />}
            <WarningsCard p={p} />
            <HoldCard p={p} />
          </div>
          <div className="stack">
            <Summary p={p} />
            <ActivityHistoryCard p={p} />
            <AbsenceCard p={p} />
            <TimelineCard t={p.timeline} />
            {can("message") && <MessageCard p={p} />}
            <NotesCard p={p} />
            {can("staff.remove") && <DangerZone p={p} />}
          </div>
        </div>
      )}
    </Fragment>
  );
}

/**
 * מעבר לחבר הצוות הקודם / הבא לפי הרשימה המסוננת (אותו סינון כמו ברשימה, מהכתובת), וחזרה לרשימה.
 * מקלדת: חיצים ימינה / שמאלה כשלא מקלידים בשדה. ב-RTL "הבא" הוא שמאלה.
 */
function ProfileNav({ id }: { id: string }) {
  const f = useStaffFilter();
  const nav = useNavigate();
  const narrow = !useMediaQuery("(min-width: 1100px)");
  const idx = f.list.findIndex((m) => m.discordId === id);
  const prev = idx > 0 ? f.list[idx - 1] : undefined;
  const next = idx >= 0 && idx < f.list.length - 1 ? f.list[idx + 1] : undefined;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.altKey || e.ctrlKey || e.metaKey || t?.closest("input, textarea, select, [contenteditable], dialog")) return;
      if (e.key === "ArrowLeft" && next) { e.preventDefault(); void nav(f.href(next.discordId)); }
      if (e.key === "ArrowRight" && prev) { e.preventDefault(); void nav(f.href(prev.discordId)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, nav, f]);
  return (
    <div className="profile-nav">
      {narrow && <Link className="btn small" to={f.listHref}>→ לרשימה</Link>}
      {idx >= 0 && <>
        <Link className={`btn small${prev ? "" : " disabled"}`} to={prev ? f.href(prev.discordId) : "#"} aria-disabled={!prev}
          onClick={(e) => { if (!prev) e.preventDefault(); }} title={prev ? `הקודם: ${prev.niceName} (חץ ימינה)` : undefined}>→ הקודם</Link>
        <span className="meta num">{idx + 1} מתוך {f.list.length}</span>
        <Link className={`btn small${next ? "" : " disabled"}`} to={next ? f.href(next.discordId) : "#"} aria-disabled={!next}
          onClick={(e) => { if (!next) e.preventDefault(); }} title={next ? `הבא: ${next.niceName} (חץ שמאלה)` : undefined}>הבא ←</Link>
      </>}
    </div>
  );
}

function Summary({ p }: { p: StaffProfile }) {
  return (
    <Card tone={p.notSlot ? "neutral" : ACTIVITY_TONE[p.activity]} title="מצב">
      <div className="fields">
        <Field name="פעילות">{ACTIVITY_ICON[p.activity]} {ACTIVITY[p.activity]}{p.activityPct !== null ? ` · ${p.activityPct}%` : ""}</Field>
        <Field name="ציון אזהרות">{SCORE[p.score] ?? p.score} ({p.warnings.length} פעילות)</Field>
        {measured(p.numbers, p.minimums).map((x) => (
          <Field key={x.label} name={x.label}><span className="num">{x.value}/{x.min}</span></Field>
        ))}
        {p.notSlot && <Field name="לא סלוט" wide>{p.notSlotReason || "כן"}</Field>}
      </div>
    </Card>
  );
}

/** היסטוריית פעילות לפי שבוע: גרף אחוזים ושורה לכל שבוע (מהחדש לישן). */
function ActivityHistoryCard({ p }: { p: StaffProfile }) {
  const ranks = useRanks();
  const rankName = (k: string) => ranks.data?.find((r) => r.key === k)?.displayName ?? k;
  // השבוע מתחיל בראשון 00:00 בישראל, שזה עדיין שבת בערב ב-UTC: מוסיפים חצי יום כדי להציג את יום ראשון
  const weekLabel = (iso: string) => day(new Date(+new Date(iso) + 12 * 3_600_000));
  const weeks = p.activityWeeks;
  return (
    <Card title="📈 היסטוריית פעילות" desc="לפי הטבלה האחרונה של כל שבוע (מראשון עד שבת).">
      {weeks.length ? (
        <>
          <BarChart data={weeks.map((w) => ({ label: weekLabel(w.weekStart).replace(/^\S+\s/, ""), value: w.onLeave ? 100 : w.pct ?? 0 }))} unit="%" total={false} />
          <ul className="rows mt">
            {[...weeks].reverse().map((w) => (
              <li key={w.weekStart} className="row">
                <div>
                  <div className="title">{w.onLeave ? "🗓️" : ACTIVITY_ICON[w.status]} שבוע {weekLabel(w.weekStart)}</div>
                  <div className="meta">
                    {rankName(w.rankKey)} · {w.onLeave ? "בהיעדרות (נחשב פעיל)" : `${ACTIVITY[w.status]} · ${w.pct ?? 0}%`}
                    {measured(w, { reports: w.minReports, tickets: w.minTickets }).map((x) => ` · ${x.label} ${x.value}/${x.min}`).join("")}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : <Empty>עוד אין היסטוריה. היא מתחילה מהשבוע שבו מועברות הטבלאות הבאות.</Empty>}
    </Card>
  );
}

function Manage({ p }: { p: StaffProfile }) {
  const act = useAction();
  const can = useCan();
  const ranks = useRanks();
  const [rank, setRank] = useState(p.rankKey);
  const [rankDetails, setRankDetails] = useState({ reason: "", notes: "" });
  const [name, setName] = useState(p.niceName);
  const [activity, setActivity] = useState<Activity>(p.activity);
  const [notSlot, setNotSlot] = useState({ on: p.notSlot, reason: p.notSlotReason ?? "" });
  const base = `/admin/staff/${p.discordId}`;
  const { promote, dialog } = usePromote();
  return (
    <Card tone="gold" title="ניהול">
      {dialog}
      {can("staff.rank") && <form className="form" onSubmit={(e) => { e.preventDefault(); void promote(p.discordId, rank, "הדרגה עודכנה. נשלחה לו הודעה פרטית, והרול, הכינוי והחדר יתעדכנו בדיסקורד.", rankDetails).then((ok) => { if (ok) setRankDetails({ reason: "", notes: "" }); }); }}>
        <label className="lbl">דרגה
          <div className="btns">
            <select value={rank} onChange={(e) => setRank(e.target.value)} style={{ flex: 1 }}>
              {ranks.data?.map((r) => <option key={r.key} value={r.key}>{r.displayName}</option>)}
            </select>
            <button className="btn" disabled={rank === p.rankKey}>שינוי דרגה</button>
          </div>
        </label>
        {rank !== p.rankKey && <>
          <label className="lbl">סיבת השינוי<textarea required maxLength={500} value={rankDetails.reason} onChange={(e) => setRankDetails({ ...rankDetails, reason: e.target.value })} /></label>
          <label className="lbl">הערות (אין? לכתוב xxx)<input required maxLength={500} value={rankDetails.notes} onChange={(e) => setRankDetails({ ...rankDetails, notes: e.target.value })} /></label>
        </>}
      </form>}
      {can("staff.edit") && <>
      <form className="form mt" onSubmit={(e) => { e.preventDefault(); void act(() => patch(base, { niceName: name }), "השם עודכן. הכינוי ושם החדר יתעדכנו בדיסקורד."); }}>
        <label className="lbl">שם
          <div className="btns">
            <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} style={{ flex: 1 }} />
            <button className="btn" disabled={!name.trim() || name === p.niceName}>שמירה</button>
          </div>
        </label>
      </form>
      <form className="form mt" onSubmit={(e) => { e.preventDefault(); void act(() => patch(base, { activity }), "סטטוס הפעילות עודכן."); }}>
        <label className="lbl">פעילות
          <div className="btns">
            <select value={activity} onChange={(e) => setActivity(e.target.value as Activity)} style={{ flex: 1 }}>
              {(Object.keys(ACTIVITY) as Activity[]).map((a) => <option key={a} value={a}>{ACTIVITY[a]}</option>)}
            </select>
            <button className="btn" disabled={activity === p.activity}>עדכון</button>
          </div>
        </label>
      </form>
      <form className="form mt" onSubmit={(e) => { e.preventDefault(); void act(() => patch(base, { notSlot: notSlot.on, notSlotReason: notSlot.reason || undefined }), "הסימון עודכן."); }}>
        <label className="check"><input type="checkbox" checked={notSlot.on} onChange={(e) => setNotSlot({ ...notSlot, on: e.target.checked })} /> לא סלוט (לא נספר בפעילות ובזכאות לקידום)</label>
        {notSlot.on && <input placeholder="סיבה (לא חובה)" value={notSlot.reason} maxLength={200} onChange={(e) => setNotSlot({ ...notSlot, reason: e.target.value })} />}
        <div className="btns"><button className="btn small" disabled={notSlot.on === p.notSlot && notSlot.reason === (p.notSlotReason ?? "")}>שמירה</button></div>
      </form>
      </>}
    </Card>
  );
}

function WarningsCard({ p }: { p: StaffProfile }) {
  const act = useAction();
  const can = useCan()("warnings");
  const [form, setForm] = useState({ reason: "", detail: "", notes: "", type: "SINGLE", expiry: "default", days: 30, until: "" });
  const [remove, setRemove] = useState<{ id: string; number: number } | null>(null);
  const expiry = form.expiry === "days" ? { days: form.days } : form.expiry === "until" ? { until: form.until } : form.expiry === "never" ? { days: 0 } : {};
  return (
    <Card tone={p.warnings.length ? "warning" : "success"} title="⚠️ אזהרות" actions={<Tag>{SCORE[p.score] ?? p.score}</Tag>}>
      {p.warnings.length ? (
        <ul className="rows">
          {p.warnings.map((w) => (
            <li className="row" key={w.id}>
              <div className="grow">
                <div className="title">#{w.number} · {w.typeLabel}</div>
                <div className="meta">{w.reason}</div>
                {w.detail && <div className="meta">הסבר: {w.detail}</div>}
                {w.notes && <div className="meta">הערות: {w.notes}</div>}
                <div className="meta">ניתנה {day(w.issuedAt)} · {w.expiresAt ? `בתוקף עד ${day(w.expiresAt)}` : "ללא תפוגה"}</div>
              </div>
              {can && <button className="btn small" onClick={() => setRemove(w)}>הסרה</button>}
            </li>
          ))}
        </ul>
      ) : <Empty>אין אזהרות פעילות.</Empty>}
      {can && <form className="form mt" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => post(`/admin/staff/${p.discordId}/warnings`, { reason: form.reason, detail: form.detail, notes: form.notes, type: form.type, ...expiry }), "האזהרה נרשמה ונשלחה לו הודעה פרטית.")) setForm({ ...form, reason: "", detail: "", notes: "" });
      }}>
        <h3 className="card-title">מתן אזהרה</h3>
        <label className="lbl">סיבה<textarea required maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        <label className="lbl">הסבר מפורט<textarea required maxLength={1000} value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} /></label>
        <label className="lbl">הערות (אין? לכתוב xxx)<input required maxLength={500} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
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
            </select>
          </label>
          {form.expiry === "days" && <label className="lbl">ימים<input type="number" min={1} value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} /></label>}
          {form.expiry === "until" && <label className="lbl">עד<input type="date" required min={isoDay(1)} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} /></label>}
        </div>
        <div className="btns"><button className="btn primary">מתן אזהרה</button></div>
      </form>}
      <ConfirmDialog open={!!remove} title={`הסרת אזהרה #${remove?.number ?? ""}`} confirm="הסרת האזהרה" reasonLabel="סיבת ההסרה (לא חובה)"
        onClose={() => setRemove(null)} onConfirm={(why) => act(() => post(`/admin/warnings/${remove!.id}/remove`, { why: why || undefined }), "האזהרה הוסרה ונשלחה לו הודעה פרטית.")} />
    </Card>
  );
}

function HoldCard({ p }: { p: StaffProfile }) {
  const act = useAction();
  const can = useCan();
  const [d, setD] = useState<DurationValue>({ duration: "2weeks" });
  const [reason, setReason] = useState("");
  const [lift, setLift] = useState(false);
  const [lock, setLock] = useState(false);
  const staff = useStaff();
  const names = Object.fromEntries((staff.data ?? []).map((m) => [m.discordId, m.niceName]));
  if (p.hold) {
    return (
      <Card tone="warning" title={`⏸️ הקידום מעוכב · #${p.hold.number}`} actions={<>
        <LockButton kind="rankholds" discordId={p.discordId} locked={p.hold.locked} />
        {can("rankhold") && <button className="btn small" onClick={() => setLift(true)}>הסרת העיכוב</button>}
      </>}>
        {p.hold.locked && <p><LockTag l={p.hold} names={names} /></p>}
        <div className="fields">
          <Field name="עד">{p.hold.expiresAt ? `${day(p.hold.expiresAt)} · ${daysLeft(p.hold.daysLeft)}` : "לתמיד"}</Field>
          <Field name="מאז">{day(p.hold.createdAt)}</Field>
          <Field name="סיבה" wide>{p.hold.reason}</Field>
        </div>
        <ConfirmDialog open={lift} title="הסרת עיכוב הדרגה" confirm="הסרת העיכוב" reasonLabel="סיבת ההסרה (לא חובה)"
          body={<p>הוא יחזור מיד לחישוב הזכאות לקידום ויקבל הודעה פרטית.</p>}
          onClose={() => setLift(false)} onConfirm={(why) => act(() => post(`/admin/rankholds/${p.discordId}/lift`, { why: why || undefined }), "עיכוב הדרגה הוסר.")} />
      </Card>
    );
  }
  if (!can("rankhold")) return null;
  return (
    <Card tone="neutral" title="⏸️ עיכוב דרגה" desc="חוסם קידום לתקופה. הורדה בדרגה נשארת מותרת. הוא מקבל הודעה פרטית עם הסיבה.">
      <form className="form mt" onSubmit={async (e) => { e.preventDefault(); if (await act(() => post("/admin/rankholds", { discordId: p.discordId, reason, ...d, ...(lock ? { lock } : {}) }), "הקידום עוכב ונשלחה לו הודעה פרטית.")) { setReason(""); setLock(false); } }}>
        <DurationPicker value={d} onChange={setD} />
        <label className="lbl">סיבה<textarea required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <LockCheck kind="rankhold" value={lock} onChange={setLock} />
        <div className="btns"><button className="btn">עיכוב הקידום</button></div>
      </form>
    </Card>
  );
}

function AbsenceCard({ p }: { p: StaffProfile }) {
  const act = useAction();
  const can = useCan()("absences");
  const [form, setForm] = useState({ from: isoDay(), to: isoDay(), reason: "" });
  const now = new Date();
  const current = p.absences.leaves.find((l) => new Date(l.fromDate) <= now);
  return (
    <Card tone="info" title="🗓️ היעדרויות" actions={can && current && <button className="btn small" onClick={() => void act(() => post(`/admin/absences/${p.discordId}/end`), "ההיעדרות הסתיימה, והסטטוס חזר לפעיל.")}>סיום ההיעדרות הנוכחית</button>}>
      {p.absences.leaves.length ? (
        <ul className="rows">{p.absences.leaves.map((l, i) => <li className="row" key={i}><div className="grow"><div className="title">{day(l.fromDate)} עד {day(l.toDate)}</div>{l.reason && <div className="meta">{l.reason}</div>}</div></li>)}</ul>
      ) : <Empty>אין היעדרויות קרובות.</Empty>}
      {p.absences.pending.length > 0 && <p className="hint">יש לו {p.absences.pending.length} בקשות שממתינות לאישור בעמוד ההיעדרויות.</p>}
      {can && <form className="form mt" onSubmit={async (e) => { e.preventDefault(); if (await act(() => post("/admin/absences", { discordId: p.discordId, ...form }), "ההיעדרות נרשמה.")) setForm({ from: isoDay(), to: isoDay(), reason: "" }); }}>
        <h3 className="card-title">רישום היעדרות</h3>
        <div className="inline">
          <label className="lbl">מתאריך<input type="date" required value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
          <label className="lbl">עד (כולל)<input type="date" required min={form.from} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></label>
        </div>
        <input placeholder="סיבה (לא חובה)" maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        <div className="btns"><button className="btn">רישום היעדרות</button></div>
      </form>}
    </Card>
  );
}

/** הודעה פרטית מהאתר: הבוט שולח אותה בדיסקורד, עם השם של מי ששלח. נרשמת ביומן */
function MessageCard({ p }: { p: StaffProfile }) {
  const act = useAction();
  const [text, setText] = useState("");
  return (
    <Card tone="info" title="📨 הודעה פרטית" desc="הבוט שולח לו את ההודעה בפרטי בדיסקורד, עם השם שלך. אם ההודעות הפרטיות שלו חסומות, ערוץ ההתראות יעדכן.">
      <form className="form mt" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => post(`/admin/staff/${p.discordId}/message`, { text }), `ההודעה ל${p.niceName} נשלחה לבוט, ותגיע אליו בעוד כמה שניות.`)) setText("");
      }}>
        <textarea placeholder="מה לכתוב לו?" required maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="btns"><button className="btn small primary">שליחת הודעה</button></div>
      </form>
    </Card>
  );
}

function NotesCard({ p }: { p: StaffProfile }) {
  const act = useAction();
  const can = useCan()("staff.edit");
  const [text, setText] = useState("");
  return (
    <Card tone="neutral" title="📝 הערות הנהלה" desc="רק ההנהלה רואה אותן.">
      {p.notes.length ? <ul className="rows">{p.notes.map((n, i) => <li className="row" key={i}><div className="grow"><div>{n.text}</div><div className="meta">{day(n.createdAt)}</div></div></li>)}</ul> : <Empty>אין הערות.</Empty>}
      {can && <form className="form mt" onSubmit={async (e) => { e.preventDefault(); if (await act(() => post(`/admin/staff/${p.discordId}/notes`, { text }), "ההערה נשמרה.")) setText(""); }}>
        <textarea placeholder="הערה חדשה" required maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="btns"><button className="btn small">שמירת הערה</button></div>
      </form>}
    </Card>
  );
}

function DangerZone({ p }: { p: StaffProfile }) {
  const act = useAction();
  const canBlock = useCan()("blacklist");
  const [open, setOpen] = useState(false);
  const [block, setBlock] = useState(false);
  const [d, setD] = useState<DurationValue>({ duration: "month" });
  const [details, setDetails] = useState({ newRole: "שחקן", notes: "" });
  return (
    <Card tone="danger" title="📤 הסרה מהצוות" desc="כל הרולים יורדים והוא מוצא מהשרת. ההיסטוריה נשמרת. עם חסימה ברשימה השחורה החדר האישי נמחק מיד, ובלי חסימה תופיע כאן ההחלטה על החדר.">
      <div className="btns mt"><button className="btn danger" onClick={() => setOpen(true)}>הסרה מהצוות</button></div>
      <ConfirmDialog open={open} tone="danger" title={`הסרת ${p.niceName} מהצוות`} confirm="הסרה מהצוות"
        reasonLabel="סיבת ההורדה" reasonRequired reasonMax={500}
        body={
          <div className="form">
            <label className="lbl">תפקיד חדש
              <select value={details.newRole} onChange={(e) => setDetails({ ...details, newRole: e.target.value })}>
                <option value="שחקן">שחקן</option><option value="אזרח">אזרח</option>
              </select>
            </label>
            <label className="lbl">הערות (אין? לכתוב xxx)<input required maxLength={500} value={details.notes} onChange={(e) => setDetails({ ...details, notes: e.target.value })} /></label>
            {canBlock && <label className="check"><input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} /> גם לחסום אותו מחזרה לצוות (רשימה שחורה)</label>}
            {block && <DurationPicker value={d} onChange={setD} />}
          </div>
        }
        onClose={() => setOpen(false)}
        onConfirm={(reason) => act(() => post(`/admin/staff/${p.discordId}/remove`, { ...details, reason, ...(block ? { blacklist: d } : {}) }), block ? "הוסר מהצוות ונחסם. הרולים יורדים, הוא יוצא מהשרת והחדר האישי נמחק בעוד כמה שניות." : "הוסר מהצוות. הרולים יורדים והוא יוצא מהשרת בעוד כמה שניות.")}
      />
    </Card>
  );
}

function RemovedActions({ p }: { p: StaffProfile }) {
  const act = useAction();
  const decide = (action: "archive" | "delete" | "keep", ok: string) => void act(() => post(`/admin/staff/${p.discordId}/channel`, { action }), ok);
  return (
    <Card tone="neutral" title="📁 החדר האישי" desc="הוא הוסר מהצוות. מה לעשות עם החדר האישי שלו? ההחלטה מתבצעת בדיסקורד ונרשמת בלוג.">
      <div className="btns mt">
        <button className="btn" onClick={() => decide("archive", "החדר יועבר לארכיון.")}>ארכוב</button>
        <button className="btn danger" onClick={() => decide("delete", "החדר יימחק.")}>מחיקה</button>
        <button className="btn" onClick={() => decide("keep", "החדר יישאר כמו שהוא.")}>להשאיר</button>
      </div>
    </Card>
  );
}

import { Fragment, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, patch, post } from "../../lib/api";
import { day, moment } from "../../lib/format";
import { searchMembers } from "../../lib/memberSearch";
import type { TalkNeed, TalkNeedsData } from "../../lib/types";
import { Card, ConfirmDialog, Empty, errText, PageHead, Tag, useAction, useCan } from "../../ui";

/**
 * "צריכים שיחה": מי שההנהלה צריכה לדבר איתו. אחרי כל איפוס נוספים לבד מי שלא עברו מינימום.
 * החמורים למעלה, אחריהם לפי דרגה, ובסוף מי שעבר שיחה השבוע. כל שינוי מעדכן גם את ההודעה בדיסקורד.
 */
export function TalkNeedsPage() {
  const can = useCan();
  const q = useQuery({ queryKey: ["talk-needs"], queryFn: () => api<TalkNeedsData>("/admin/talk-needs") });
  const act = useAction();
  const [done, setDone] = useState<TalkNeed | null>(null);
  const [cancel, setCancel] = useState<TalkNeed | null>(null);
  const [edit, setEdit] = useState<TalkNeed | null>(null);
  const [remind, setRemind] = useState<TalkNeed | null>(null);
  const [repost, setRepost] = useState(false);
  const d = q.data;
  const serious = d?.open.filter((t) => t.serious) ?? [];
  const rest = d?.open.filter((t) => !t.serious) ?? [];
  const ranks = [...new Map(rest.map((t) => [t.rankName ?? "בלי דרגה", t.rankLevel])).entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  return (
    <>
      <PageHead title="צריכים שיחה"
        sub="מי שצריך שיחה עם ההנהלה. אחרי כל איפוס נוספים לבד כל מי שלא עברו מינימום. החמורים למעלה."
        actions={d?.canEdit && (
          <button className="btn small" disabled={!d.channelSet} title={d.channelSet ? undefined : "קודם בוחרים ערוץ בעמוד ההגדרות"}
            onClick={() => setRepost(true)}>📣 פרסום מחדש בדיסקורד</button>
        )} />
      {!d ? <Card desc={q.isLoading ? "טוען..." : errText(q.error)} /> : (
        <>
          {d.canEdit && !d.channelSet && (
            <Card tone="neutral" desc={<>עוד לא נבחר ערוץ להודעה בדיסקורד, ולכן הרשימה מופיעה רק כאן. בוחרים ערוץ {can("settings") ? <Link to="/admin/settings">בעמוד ההגדרות</Link> : "בעמוד ההגדרות"}.</>} />
          )}
          <div className="grid-2">
            <Card tone={serious.length ? "danger" : d.open.length ? "warning" : "success"} title={`🗣️ ממתינים לשיחה (${d.open.length})`}>
              {!d.open.length ? <Empty>אין כרגע מי שממתין לשיחה.</Empty> : (
                <>
                  {serious.length > 0 && <Group title="🔴 חמורים" items={serious} d={d} onDone={setDone} onCancel={setCancel} onEdit={setEdit} onRemind={setRemind} withRank />}
                  {ranks.map((r) => (
                    <Group key={r} title={r} items={rest.filter((t) => (t.rankName ?? "בלי דרגה") === r)} d={d} onDone={setDone} onCancel={setCancel} onEdit={setEdit} onRemind={setRemind} />
                  ))}
                </>
              )}
            </Card>
            <div className="stack">
              {d.canEdit && <AddCard members={d.members ?? []} />}
              <Card tone="success" title={`✅ עברו שיחה השבוע (${d.done.length})`} desc={`מאז ${day(d.since)}. כל השיחות של אדם מופיעות בעמוד שלו.`}>
                {d.done.length ? (
                  <ul className="rows">
                    {d.done.map((t) => (
                      <li className="row" key={t.id}>
                        <div className="grow">
                          <div className="title"><Person t={t} /> · {t.rankName}</div>
                          <div className="meta">מה יצא: {t.outcome}</div>
                          <div className="meta">{moment(t.doneAt!)} · <bdi>{d.names[t.doneBy!] ?? t.doneBy}</bdi> · {t.doneVia === "discord" ? "בדיסקורד" : "באתר"}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : <Empty>עוד לא התקיימו שיחות השבוע.</Empty>}
              </Card>
            </div>
          </div>
        </>
      )}
      <DoneDialog t={done} onClose={() => setDone(null)} />
      <ConfirmDialog open={!!cancel} tone="danger" title={`ביטול: ${cancel?.niceName ?? ""}`} confirm="ביטול הרשומה"
        body={<p>לרשומה שנוספה בטעות. היא יורדת מהרשימה, ונשמרת במערכת עם הסיבה.</p>}
        reasonLabel="למה מבטלים" reasonRequired reasonMax={300}
        onClose={() => setCancel(null)}
        onConfirm={(why) => act(() => post(`/admin/talk-needs/${cancel!.id}/cancel`, { why }), "הרשומה בוטלה.")} />
      <EditDialog t={edit} onClose={() => setEdit(null)} />
      <RemindDialog t={remind} names={d?.names ?? {}} onClose={() => setRemind(null)} />
      <ConfirmDialog open={repost} tone="info" title="פרסום מחדש בדיסקורד" confirm="פרסום"
        body={<p>הבוט שולח את הרשימה כהודעה חדשה בערוץ שנבחר. ההודעה הקודמת לא נמחקת: רק התפריט שלה יורד. אף אחד לא מקבל התראה.</p>}
        onClose={() => setRepost(false)}
        onConfirm={() => act(() => post("/admin/talk-needs/board"), "ההודעה תפורסם בדיסקורד בעוד כמה שניות.")} />
    </>
  );
}

/** קישור לעמוד חבר הצוות, רק למי שרואה את אזור ההנהלה (לאחראי צוות: רק השם) */
function Person({ t }: { t: TalkNeed }) {
  const can = useCan();
  const name = <bdi>{t.niceName ?? t.discordId}</bdi>;
  return can("view") ? <Link to={`/admin/staff/${t.discordId}`}>{name}</Link> : name;
}

function Group({ title, items, d, withRank, onDone, onCancel, onEdit, onRemind }: {
  title: string; items: TalkNeed[]; d: TalkNeedsData; withRank?: boolean;
  onDone: (t: TalkNeed) => void; onCancel: (t: TalkNeed) => void; onEdit: (t: TalkNeed) => void; onRemind: (t: TalkNeed) => void;
}) {
  return (
    <Fragment>
      <h3 className="rep-head">{title} ({items.length})</h3>
      <ul className="rows">
        {items.map((t) => (
          <li className="row talk-row" key={t.id}>
            <div className="grow">
              <div className="title"><Person t={t} />{withRank && t.rankName ? ` · ${t.rankName}` : ""} {t.serious && <Tag tone="danger">חמור</Tag>}</div>
              <div className="meta">{t.reason}</div>
              {t.plan ? <div className="meta">תוכנית: {t.plan}</div> : d.canEdit && <div className="hint">אין עדיין תוכנית לשיחה.</div>}
              {t.remindAt && <div className="meta">⏰ תזכורת ל<bdi>{d.names[t.remindTo ?? ""] ?? "מי שקבע"}</bdi>: {moment(t.remindAt)}</div>}
              <div className="hint">#{t.number} · {t.weekStart ? "נוסף אוטומטית" : <>נוסף על ידי <bdi>{d.names[t.createdBy] ?? t.createdBy}</bdi></>} · {day(t.createdAt)}</div>
            </div>
            {d.canEdit && (
              <div className="btns">
                <button className="btn small primary" onClick={() => onDone(t)}>הייתה שיחה</button>
                <button className="btn small" onClick={() => onEdit(t)}>עריכה</button>
                <button className="btn small" onClick={() => onRemind(t)}>{t.remindAt ? "⏰ תזכורת" : "⏰ תזכורת לי"}</button>
                <button className="btn small" onClick={() => onCancel(t)}>ביטול</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Fragment>
  );
}

/**
 * השיחה התקיימה: מה יצא ממנה, ומי מההנהלה נכח. נרשמת גם התפקדות שיחה (כמו /talk add),
 * שמופיעה בעמוד ההתפקדויות ונשלחת לשרת השני.
 */
function DoneDialog({ t, onClose }: { t: TalkNeed | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const act = useAction();
  const [outcome, setOutcome] = useState("");
  const [attendees, setAttendees] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (t && !ref.current?.open) { setOutcome(""); setAttendees(""); ref.current?.showModal(); }
    if (!t && ref.current?.open) ref.current.close();
  }, [t]);
  return (
    <dialog ref={ref} className="tone-success" onClose={onClose}>
      <form className="form" method="dialog" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          if (await act(() => post(`/admin/talk-needs/${t!.id}/done`, { outcome, attendees }), "סומן שהשיחה התקיימה, ונרשמה התפקדות שיחה.")) onClose();
        } finally { setBusy(false); }
      }}>
        <h2 className="card-title">הייתה שיחה עם {t?.niceName}</h2>
        <p>הרשומה עוברת ל"עברו שיחה השבוע", ונרשמת גם התפקדות שיחה: בעמוד ההתפקדויות ובשרת השני, כמו /talk add.</p>
        <label className="lbl">מה יצא מהשיחה<textarea value={outcome} onChange={(e) => setOutcome(e.target.value)} required maxLength={1000} /></label>
        <label className="lbl">מי מההנהלה נכח
          <input dir="ltr" value={attendees} onChange={(e) => setAttendees(e.target.value)} maxLength={2000} placeholder="Discord ID או תיוגים, מופרדים ברווח" />
        </label>
        <p className="hint">ריק = רק אתה.</p>
        <div className="btns">
          <button className="btn primary" disabled={busy}>{busy ? "רגע..." : "סימון שהתקיימה"}</button>
          <button type="button" className="btn" onClick={onClose}>ביטול</button>
        </div>
      </form>
    </dialog>
  );
}

/** הוספה ידנית: חבר צוות, סיבה, ואם רוצים גם תוכנית ו"חמור". הרשימה מגיעה עם העמוד, גם למי שאין לו את אזור ההנהלה */
function AddCard({ members }: { members: NonNullable<TalkNeedsData["members"]> }) {
  const act = useAction();
  const [who, setWho] = useState("");
  const [reason, setReason] = useState("");
  const [plan, setPlan] = useState("");
  const [serious, setSerious] = useState(false);
  const [query, setQuery] = useState("");
  const found = searchMembers(members, query);
  return (
    <Card tone="gold" title="➕ הוספה ידנית" desc="למשל אחרי התנהגות לא תקינה. מי שכבר ממתין לא נוסף פעמיים.">
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => post("/admin/talk-needs", { discordId: who, reason, plan, serious }), "נוסף לרשימה.")) {
          setWho(""); setReason(""); setPlan(""); setSerious(false); setQuery("");
        }
      }}>
        <label className="lbl">חיפוש לפי שם או Discord ID
          <input dir="auto" value={query} placeholder="שם, Discord ID או תיוג"
            onChange={(e) => { const r = searchMembers(members, e.target.value); setQuery(e.target.value); setWho(r.pick ?? (r.list.some((m) => m.discordId === who) ? who : "")); }} />
        </label>
        {query.trim() && !found.list.length && <p className="hint">אין חבר צוות שמתאים לחיפוש.</p>}
        <label className="lbl">חבר צוות
          <select value={who} onChange={(e) => setWho(e.target.value)} required>
            <option value="">{query.trim() ? `בחר מתוך ${found.list.length} שנמצאו` : "בחר חבר צוות"}</option>
            {found.list.map((m) => <option key={m.discordId} value={m.discordId}>{m.niceName} · {m.rankName}</option>)}
          </select>
        </label>
        <label className="lbl">סיבה<textarea value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} /></label>
        <label className="lbl">תוכנית לשיחה (לא חובה)<textarea value={plan} onChange={(e) => setPlan(e.target.value)} maxLength={1000} /></label>
        <label className="check"><input type="checkbox" checked={serious} onChange={(e) => setSerious(e.target.checked)} /> חמור (למעלה ברשימה)</label>
        <div className="btns"><button className="btn primary" disabled={!who}>הוספה</button></div>
      </form>
    </Card>
  );
}

/** עריכת הסיבה, התוכנית ו"חמור" */
function EditDialog({ t, onClose }: { t: TalkNeed | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const act = useAction();
  const [reason, setReason] = useState("");
  const [plan, setPlan] = useState("");
  const [serious, setSerious] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (t && !ref.current?.open) { setReason(t.reason); setPlan(t.plan); setSerious(t.serious); ref.current?.showModal(); }
    if (!t && ref.current?.open) ref.current.close();
  }, [t]);
  return (
    <dialog ref={ref} className="tone-info" onClose={onClose}>
      <form className="form" method="dialog" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try { if (await act(() => patch(`/admin/talk-needs/${t!.id}`, { reason, plan, serious }), "נשמר.")) onClose(); } finally { setBusy(false); }
      }}>
        <h2 className="card-title">עריכה: {t?.niceName}</h2>
        <label className="lbl">סיבה<textarea value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} /></label>
        <label className="lbl">תוכנית לשיחה<textarea value={plan} onChange={(e) => setPlan(e.target.value)} maxLength={1000} /></label>
        <label className="check"><input type="checkbox" checked={serious} onChange={(e) => setSerious(e.target.checked)} /> חמור (למעלה ברשימה)</label>
        <div className="btns">
          <button className="btn primary" disabled={busy}>{busy ? "רגע..." : "שמירה"}</button>
          <button type="button" className="btn" onClick={onClose}>ביטול</button>
        </div>
      </form>
    </dialog>
  );
}

/** "שיחות שנדרשו" בעמוד חבר הצוות */
export function TalkNeedsCard({ items }: { items: TalkNeed[] }) {
  const open = items.find((t) => t.status === "OPEN");
  return (
    <Card tone={open ? (open.serious ? "danger" : "warning") : "neutral"} title="🗣️ שיחות שנדרשו"
      actions={<Link className="btn small" to="/admin/talks">לרשימה</Link>}>
      {items.length ? (
        <ul className="rows">
          {items.map((t) => (
            <li className="row" key={t.id}>
              <div className="grow">
                <div className="title">
                  {t.status === "OPEN" ? <Tag tone={t.serious ? "danger" : "warning"}>{t.serious ? "ממתין · חמור" : "ממתין"}</Tag> : <Tag tone="success">התקיימה</Tag>} #{t.number}
                </div>
                <div className="meta">{t.reason}</div>
                {t.plan && <div className="meta">תוכנית: {t.plan}</div>}
                {t.outcome && <div className="meta">מה יצא: {t.outcome}</div>}
                <div className="hint">{day(t.createdAt)}{t.doneAt ? ` · שיחה ב-${day(t.doneAt)}` : ""}</div>
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty>לא נדרשה איתו שיחה.</Empty>}
    </Card>
  );
}

/** ערך לשדה datetime-local: השעה המקומית של הדפדפן, בלי שניות */
const localInput = (d: Date) => new Date(+d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
/** מחר / בעוד X ימים, ב-10:00 בבוקר */
const daysAhead = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(10, 0, 0, 0); return localInput(d); };
const QUICK = [{ label: "מחר", days: 1 }, { label: "בעוד 3 ימים", days: 3 }, { label: "בעוד שבוע", days: 7 }, { label: "בעוד שבועיים", days: 14 }, { label: "בעוד חודש", days: 30 }];

/** תזכורת: בזמן שנבחר הבוט שולח לך הודעה פרטית, אם השיחה עדיין ממתינה */
function RemindDialog({ t, names, onClose }: { t: TalkNeed | null; names: Record<string, string>; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const act = useAction();
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (t && !ref.current?.open) { setAt(t.remindAt ? localInput(new Date(t.remindAt)) : daysAhead(7)); ref.current?.showModal(); }
    if (!t && ref.current?.open) ref.current.close();
  }, [t]);
  const save = async (value: string | null) => {
    setBusy(true);
    try {
      const ok = await act(() => post(`/admin/talk-needs/${t!.id}/remind`, { at: value ? new Date(value).toISOString() : null }),
        value ? `נקבעה תזכורת ל-${new Date(value).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}. הבוט ישלח לך הודעה פרטית.` : "התזכורת בוטלה.");
      if (ok) onClose();
    } finally { setBusy(false); }
  };
  return (
    <dialog ref={ref} className="tone-info" onClose={onClose}>
      <form className="form" method="dialog" onSubmit={(e) => { e.preventDefault(); void save(at); }}>
        <h2 className="card-title">⏰ תזכורת: שיחה עם {t?.niceName}</h2>
        <p>בזמן שתבחר הבוט ישלח לך הודעה פרטית בדיסקורד עם הסיבה והתוכנית. אם השיחה כבר התקיימה או בוטלה, לא תישלח תזכורת.</p>
        {t?.remindAt && t.remindTo && <p className="hint">יש כבר תזכורת ל<bdi>{names[t.remindTo] ?? t.remindTo}</bdi>. שמירה תחליף אותה, והתזכורת תגיע אליך.</p>}
        <div className="chips">
          {QUICK.map((q) => <button key={q.days} type="button" className="chip" aria-pressed={at === daysAhead(q.days)} onClick={() => setAt(daysAhead(q.days))}>{q.label}</button>)}
        </div>
        <label className="lbl">תאריך ושעה<input type="datetime-local" required value={at} min={localInput(new Date())} onChange={(e) => setAt(e.target.value)} /></label>
        <div className="btns">
          <button className="btn primary" disabled={busy || !at}>{busy ? "רגע..." : "שמירת תזכורת"}</button>
          {t?.remindAt && <button type="button" className="btn danger" disabled={busy} onClick={() => void save(null)}>ביטול התזכורת</button>}
          <button type="button" className="btn" onClick={onClose}>סגירה</button>
        </div>
      </form>
    </dialog>
  );
}

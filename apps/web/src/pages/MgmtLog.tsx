import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CopyPreview } from "../discordPreview";
import { api, post } from "../lib/api";
import { day } from "../lib/format";
import { announceMissing, BLOCK_KINDS, blockMissing, emptyAnnounce, emptyEventRecord, EVENT_NAMES, EVENT_NOTICE, eventAnnounceText, eventRecordMissing, eventRecordText, GREETINGS, idsIn, type EventAnnounceForm as AnnounceFields, type EventRecordForm as EventFields, blockText, talkText, TELEPORT_WHERE, teleportItems, teleportMissing, teleportText, trainingText, type BlockForm as BlockFields, type TeleportForm as TeleportFields } from "../lib/records";
import type { StaffRow } from "../lib/types";
import { Card, ConfirmDialog, Empty, MeContext, PageHead, useAction, useCan } from "../ui";

interface Talk {
  id: string; number: number; discordId: string; name: string | null; subject: string; attendeeNames: string[]; notes: string; createdAt: string;
  /** שיחה אישית בסבב: שלושת שדות הסיכום */
  roundId: string | null; raised: string | null; mgmtNotes: string | null; summary: string | null; minChange: string | null; followUp: string | null;
}
interface Training { id: string; number: number; trainerName: string | null; subject: string; traineeNames: string[]; notes: string; createdAt: string }

const PEOPLE_HINT = "תיוגים או מזהי דיסקורד, מופרדים ברווח";

/** שמות להצגת התיוגים בתצוגה המקדימה. רק למי שרואה את רשימת הצוות; לאחרים מוצג ה-ID */
function useNames() {
  const can = useCan();
  const staff = useQuery({ queryKey: ["staff", {}], queryFn: () => api<StaffRow[]>("/admin/staff"), enabled: can("view") });
  return useMemo(() => new Map((staff.data ?? []).map((m) => [m.discordId, m.niceName])), [staff.data]);
}

/** התפקדויות של ההנהלה: שיחות עם חברי צוות והדרכות. גלוי רק להנהלה. */
export function MgmtLogPage() {
  const talks = useQuery({ queryKey: ["mgmt-log", "talks"], queryFn: () => api<Talk[]>("/mgmt-log/talks") });
  const trainings = useQuery({ queryKey: ["mgmt-log", "trainings"], queryFn: () => api<Training[]>("/mgmt-log/trainings") });
  const act = useAction();
  const me = useContext(MeContext);
  // השרת אוכף. כאן רק מסתירים את הכפתור
  const canHide = !!me && (me.owner || me.mgmtAdmin);
  const [hide, setHide] = useState<{ path: string; label: string } | null>(null);
  const [openForm, setOpenForm] = useState<string | null>(null);
  return (
    <>
      <PageHead title="התפקדויות" sub="שיחות, הדרכות, חסימות, שיגורים ואיוונטים של ההנהלה. רק חברי הנהלה רואים את העמוד הזה." />
      <div className="record-btns">
        {RECORDS.map((r) => (
          <button key={r.key} type="button" className="record-btn" onClick={() => setOpenForm(r.key)}>
            <span className="record-icon" aria-hidden>{r.icon}</span>
            <strong>{r.title}</strong>
            <span className="hint">{r.desc}</span>
          </button>
        ))}
      </div>
      {RECORDS.map((r) => (
        <Modal key={r.key} open={openForm === r.key} title={`${r.icon} ${r.title}`} onClose={() => setOpenForm(null)}>
          <r.Form onDone={() => setOpenForm(null)} />
        </Modal>
      ))}
      <div className="grid-2 mt">
        <Card tone="info" title={`🗣️ שיחות${talks.data ? ` (${talks.data.length})` : ""}`}>
          {talks.data?.length ? (
            <ul className="rows">
              {talks.data.map((t) => (
                <li className="row" key={t.id}>
                  <div className="grow">
                    <div className="title">#{t.number} · {t.name ?? t.discordId} · {t.subject}</div>
                    <div className="meta">נכחו: {t.attendeeNames.join(", ")}</div>
                    {t.roundId && t.raised ? (
                      <details>
                        <summary className="meta">{t.summary ?? t.notes}</summary>
                        <div className="meta">דברים שעלו: {t.raised}</div>
                        {t.mgmtNotes && <div className="meta">הערות הנהלה: {t.mgmtNotes}</div>}
                        {t.minChange && <div className="meta">עדכון במינימום: {t.minChange}</div>}
                        {t.followUp && <div className="meta">למעקב: {t.followUp}</div>}
                      </details>
                    ) : <div className="meta">{t.notes}</div>}
                    <div className="meta">{day(t.createdAt)}</div>
                  </div>
                  {canHide && <button className="btn small" onClick={() => setHide({ path: `/mgmt-log/talks/${t.id}/hide`, label: `שיחה #${t.number}` })}>מחיקה</button>}
                </li>
              ))}
            </ul>
          ) : <Empty>{talks.isLoading ? "טוען..." : "עוד לא נרשמו שיחות."}</Empty>}
        </Card>
        <Card tone="info" title={`🎓 הדרכות${trainings.data ? ` (${trainings.data.length})` : ""}`}>
          {trainings.data?.length ? (
            <ul className="rows">
              {trainings.data.map((t) => (
                <li className="row" key={t.id}>
                  <div className="grow">
                    <div className="title">#{t.number} · {t.subject}</div>
                    <div className="meta">העביר: {t.trainerName ?? "-"}</div>
                    <div className="meta">נבחנים: {t.traineeNames.join(", ")}</div>
                    <div className="meta">{t.notes}</div>
                    <div className="meta">{day(t.createdAt)}</div>
                  </div>
                  {canHide && <button className="btn small" onClick={() => setHide({ path: `/mgmt-log/trainings/${t.id}/hide`, label: `הדרכה #${t.number}` })}>מחיקה</button>}
                </li>
              ))}
            </ul>
          ) : <Empty>{trainings.isLoading ? "טוען..." : "עוד לא נרשמו הדרכות."}</Empty>}
        </Card>
      </div>
      <ConfirmDialog open={!!hide} tone="danger" title={`מחיקת ${hide?.label ?? ""} מהאתר`} confirm="מחיקה מהאתר"
        body={<p>הרישום לא יופיע יותר באתר. ההודעה בדיסקורד לא נמחקת, ואותה מוחקים ידנית.</p>}
        onClose={() => setHide(null)}
        onConfirm={() => act(() => post(hide!.path, {}), `${hide!.label} נמחקה מהאתר.`)} />
    </>
  );
}

type TalkFields = { discordId: string; subject: string; attendees: string; notes: string };

/**
 * רישום שיחה. מעמוד השיחות האישיות ("בוצעה שיחה") מגיע עם roundId ושדות ממולאים,
 * והשיחה נספרת בסבב.
 */
export function TalkForm({ onDone, initial, roundId }: { onDone: () => void; initial?: Partial<TalkFields>; roundId?: string }) {
  const act = useAction();
  const names = useNames();
  const empty: TalkFields = { discordId: "", subject: "", attendees: "", notes: "", ...initial };
  const [form, setForm] = useState(empty);
  return (
    <>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => post("/mgmt-log/talks", roundId ? { ...form, roundId } : form), "השיחה נרשמה.")) { setForm(empty); onDone(); }
      }}>
        <label className="lbl">חבר הצוות (Discord ID)
          <input required dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={form.discordId} onChange={(e) => setForm({ ...form, discordId: e.target.value.trim() })} />
        </label>
        <label className="lbl">נושא השיחה<input required maxLength={300} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></label>
        <label className="lbl">חברי ההנהלה שנכחו
          <input required dir="ltr" maxLength={1000} placeholder={PEOPLE_HINT} value={form.attendees} onChange={(e) => setForm({ ...form, attendees: e.target.value })} />
        </label>
        <label className="lbl">הערות (אין? לכתוב xxx)<textarea required maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        <div className="btns"><button className="btn primary">רישום שיחה</button></div>
      </form>
      <CopyPreview what="נוסח השיחה" text={talkText(form)} names={names} />
    </>
  );
}

export function TrainingForm({ onDone }: { onDone: () => void }) {
  const act = useAction();
  const names = useNames();
  const me = useContext(MeContext);
  const empty = { trainerId: "", trainees: "", subject: "", notes: "" };
  const [form, setForm] = useState(empty);
  return (
    <>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const { trainerId, ...rest } = form;
        if (await act(() => post("/mgmt-log/trainings", { ...rest, ...(trainerId ? { trainerId } : {}) }), "ההדרכה נרשמה.")) { setForm(empty); onDone(); }
      }}>
        <label className="lbl">חבר ההנהלה שהעביר (Discord ID. ריק = אתה)
          <input dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={form.trainerId} onChange={(e) => setForm({ ...form, trainerId: e.target.value.trim() })} />
        </label>
        <label className="lbl">הנבחנים
          <input required dir="ltr" maxLength={1500} placeholder={PEOPLE_HINT} value={form.trainees} onChange={(e) => setForm({ ...form, trainees: e.target.value })} />
        </label>
        <label className="lbl">נושא<input required maxLength={300} placeholder="למשל הדרכה לצוות" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></label>
        <label className="lbl">הערות (אין? לכתוב xxx)<textarea required maxLength={500} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        <div className="btns"><button className="btn primary">רישום הדרכה</button></div>
      </form>
      <CopyPreview what="נוסח ההדרכה" text={trainingText(form, me?.user.discordId ?? "")} names={names} />
    </>
  );
}

/** התפקדות חסימה: רק נוסח להעתקה לדיסקורד. לא נשמר באתר ולא נשלח אוטומטית */
function BlockForm(_: { onDone: () => void }) {
  const names = useNames();
  const me = useContext(MeContext);
  const empty: BlockFields = { by: me?.user.discordId ?? "", player: "", kind: "", reason: "" };
  const [form, setForm] = useState(empty);
  return (
    <>
      <p className="hint">ממלאים, בודקים בתצוגה ומעתיקים לערוץ בדיסקורד. החסימה לא נשמרת באתר.</p>
      <div className="form">
        <label className="lbl">תיוג ההנהלה שביצעה (Discord ID)
          <input dir="ltr" maxLength={200} placeholder={PEOPLE_HINT} value={form.by} onChange={(e) => setForm({ ...form, by: e.target.value })} />
        </label>
        <label className="lbl">תיוג השחקן (Discord ID, או שם אם אין)
          <input maxLength={200} value={form.player} onChange={(e) => setForm({ ...form, player: e.target.value })} />
        </label>
        <div className="lbl">סוג החסימה
          <div className="chips" role="group" aria-label="סוג החסימה">
            {BLOCK_KINDS.map((k) => (
              <button key={k} type="button" className="chip" aria-pressed={form.kind === k} onClick={() => setForm({ ...form, kind: k })}>{k}</button>
            ))}
          </div>
        </div>
        <label className="lbl">סיבה מפורטת<textarea maxLength={1000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        <p className="hint">תמונה של החסימה (לא חובה): מצרפים ידנית בדיסקורד אחרי ההדבקה.</p>
        <div className="btns"><button type="button" className="btn" onClick={() => setForm(empty)}>ניקוי הטופס</button></div>
      </div>
      <CopyPreview what="נוסח החסימה" text={blockText(form)} names={names} missing={blockMissing(form)} />
    </>
  );
}

/** התפקדות שיגור: נשלחת לערוץ השיגורים (בשם מי ששלח, כמו שאר ההתפקדויות), או מועתקת ידנית. אף שדה לא חובה */
function TeleportForm({ onDone }: { onDone: () => void }) {
  const names = useNames();
  const me = useContext(MeContext);
  const act = useAction();
  const empty: TeleportFields = { by: me?.user.discordId ?? "", reason: "", detail: "", items: [{ name: "", qty: "" }], to: "", where: "" };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const setItem = (k: number, patch: Partial<TeleportFields["items"][number]>) =>
    setForm({ ...form, items: form.items.map((it, j) => (j === k ? { ...it, ...patch } : it)) });
  const missing = teleportMissing(form);
  const send = async () => {
    const byId = idsIn(form.by)[0];
    setBusy(true);
    const ok = await act(() => post("/mgmt-log/teleports", {
      ...(byId ? { by: byId } : {}), reason: form.reason, detail: form.detail, items: teleportItems(form), to: form.to, where: form.where,
    }), "השיגור נשלח לערוץ השיגורים.");
    setBusy(false);
    if (ok) { setForm(empty); onDone(); }
  };
  return (
    <>
      <p className="hint">אף שדה לא חובה. "שליחה לערוץ" שולחת את ההתפקדות לערוץ השיגורים בשמך, כמו שאר ההתפקדויות.</p>
      <div className="form">
        <label className="lbl">שם ההנהלה ששיגר (Discord ID. ריק = אתה)
          <input dir="ltr" maxLength={200} value={form.by} onChange={(e) => setForm({ ...form, by: e.target.value })} />
        </label>
        <label className="lbl">סיבה<input maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        <label className="lbl">סיבה מפורטת<textarea maxLength={800} value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} /></label>
        <div className="lbl">מה שוגר
          {form.items.map((it, k) => (
            <div className="tp-item" key={k}>
              <input dir="ltr" maxLength={100} placeholder="שם הפריט, למשל radio" aria-label={`פריט ${k + 1}`} value={it.name} onChange={(e) => setItem(k, { name: e.target.value })} />
              <input dir="ltr" inputMode="numeric" maxLength={12} placeholder="כמות" aria-label={`כמות לפריט ${k + 1}`} value={it.qty} onChange={(e) => setItem(k, { qty: e.target.value.replace(/[^\d,.]/g, "") })} />
              {form.items.length > 1 && <button type="button" className="btn small" aria-label={`הסרת פריט ${k + 1}`} onClick={() => setForm({ ...form, items: form.items.filter((_, j) => j !== k) })}>×</button>}
            </div>
          ))}
          {form.items.length < 30 && <button type="button" className="btn small tp-add" onClick={() => setForm({ ...form, items: [...form.items, { name: "", qty: "" }] })}>+ הוספת פריט</button>}
        </div>
        <label className="lbl">למי שוגר (Discord ID או תיוג)
          <input maxLength={100} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} />
        </label>
        <div className="lbl">איפה בוצע ההחזר
          <div className="chips" role="group" aria-label="בחירה מהירה">
            {TELEPORT_WHERE.map((w) => (
              <button key={w} type="button" className="chip" aria-pressed={form.where === w} onClick={() => setForm({ ...form, where: w })}>{w}</button>
            ))}
          </div>
          <input maxLength={200} placeholder="או לכתוב חופשי" value={form.where} onChange={(e) => setForm({ ...form, where: e.target.value })} />
        </div>
        <div className="btns">
          <button type="button" className="btn primary" disabled={busy || missing.length === 6} onClick={() => void send()}>{busy ? "שולח..." : "📨 שליחה לערוץ"}</button>
          <button type="button" className="btn" onClick={() => setForm(empty)}>ניקוי הטופס</button>
        </div>
      </div>
      <CopyPreview what="נוסח השיגור" text={teleportText(form)} names={names} missing={missing} optional />
    </>
  );
}

/** הודעה על איוונט לשחקנים: לפי התבנית של ההנהלה, להעתקה בלבד */
function EventAnnounceForm(_: { onDone: () => void }) {
  const [form, setForm] = useState<AnnounceFields>(emptyAnnounce);
  const set = (patch: Partial<AnnounceFields>) => setForm({ ...form, ...patch });
  const setPrize = (i: number, v: string) => set({ prizes: form.prizes.map((p, j) => (j === i ? v : p)) as AnnounceFields["prizes"] });
  return (
    <>
      <p className="hint">ממלאים ומעתיקים לערוץ ההודעות. לא נשלח אוטומטית.</p>
      <div className="form">
        <div className="lbl">פתיחה
          <div className="chips" role="group" aria-label="פתיחה">
            {GREETINGS.map((g) => <button key={g} type="button" className="chip" aria-pressed={form.greeting === g} onClick={() => set({ greeting: g })}>{g}</button>)}
          </div>
        </div>
        <label className="lbl">באיזו שעה
          <input type="time" dir="ltr" value={form.time} onChange={(e) => set({ time: e.target.value })} />
        </label>
        <div className="lbl">שם האיוונט
          <div className="chips" role="group" aria-label="איוונטים מוכנים">
            {EVENT_NAMES.map((n) => <button key={n} type="button" className="chip" aria-pressed={form.name === n} onClick={() => set({ name: n })}>{n}</button>)}
          </div>
          <input maxLength={100} placeholder="או לכתוב שם אחר" value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div className="lbl">פרסים (ריק = בלי)
          <div className="ev-prizes">
            {(["🥇 ראשון", "🥈 שני", "🥉 שלישי"] as const).map((l, i) => (
              <input key={l} maxLength={40} aria-label={`פרס למקום ${l}`} placeholder={l} value={form.prizes[i]} onChange={(e) => setPrize(i, e.target.value)} />
            ))}
          </div>
        </div>
        <label className="lbl">חוקי האיוונט (חוק בכל שורה)
          <textarea maxLength={1500} rows={4} value={form.rules} onChange={(e) => set({ rules: e.target.value })} />
        </label>
        <label className="check"><input type="checkbox" checked={form.everyone} onChange={(e) => set({ everyone: e.target.checked })} /> תיוג @everyone בסוף</label>
        <div className="btns"><button type="button" className="btn" onClick={() => setForm(emptyAnnounce())}>ניקוי הטופס</button></div>
      </div>
      <CopyPreview what="ההודעה על האיוונט" text={eventAnnounceText(form)} missing={announceMissing(form)} optional />
    </>
  );
}

/** התפקדות על איוונט שההנהלה עשתה: נשלחת לערוץ התפקדות האיוונטים בשם מי ששלח, או מועתקת. אף שדה לא חובה */
function EventRecordForm({ onDone }: { onDone: () => void }) {
  const names = useNames();
  const me = useContext(MeContext);
  const act = useAction();
  const empty = emptyEventRecord(me?.user.discordId ?? "");
  const [form, setForm] = useState<EventFields>(empty);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<EventFields>) => setForm({ ...form, ...patch });
  const missing = eventRecordMissing(form);
  const send = async () => {
    setBusy(true);
    const ok = await act(() => post("/mgmt-log/events", form), "ההתפקדות נשלחה לערוץ התפקדות האיוונטים.");
    setBusy(false);
    if (ok) { setForm(empty); onDone(); }
  };
  const field = (k: keyof EventFields, label: string, max: number, long = false) => (
    <label className="lbl">{label}
      {long ? <textarea maxLength={max} value={form[k]} onChange={(e) => set({ [k]: e.target.value })} />
        : <input maxLength={max} value={form[k]} onChange={(e) => set({ [k]: e.target.value })} />}
    </label>
  );
  return (
    <>
      <p className="hint">אף שדה לא חובה. "שליחה לערוץ" שולחת לערוץ התפקדות האיוונטים בשמך, כמו שאר ההתפקדויות.</p>
      <div className="form">
        <label className="lbl">חברי ההנהלה שנכחו באיוונט
          <input dir="ltr" maxLength={1000} placeholder={PEOPLE_HINT} value={form.attendees} onChange={(e) => set({ attendees: e.target.value })} />
        </label>
        <label className="lbl">חברי הצוות שנכחו באיוונט
          <input dir="ltr" maxLength={1500} placeholder={PEOPLE_HINT} value={form.staff} onChange={(e) => set({ staff: e.target.value })} />
        </label>
        {field("name", "שם האיוונט", 200)}
        {field("summary", "הסבר האיוונט בקצרה", 600, true)}
        {field("teleported", "מה שוגר למטרת האיוונט", 600, true)}
        <div className="ev-times">
          <label className="lbl">שעת התחלה<input type="time" dir="ltr" value={form.start} onChange={(e) => set({ start: e.target.value })} /></label>
          <label className="lbl">שעת סיום<input type="time" dir="ltr" value={form.end} onChange={(e) => set({ end: e.target.value })} /></label>
        </div>
        <div className="lbl">התראה מראש בדיסקורד או ספונטני
          <div className="chips" role="group" aria-label="התראה מראש">
            {EVENT_NOTICE.map((n) => <button key={n} type="button" className="chip" aria-pressed={form.notice === n} onClick={() => set({ notice: n })}>{n}</button>)}
          </div>
          <input maxLength={200} placeholder="או לכתוב חופשי (למשל למי בשרת)" value={form.notice} onChange={(e) => set({ notice: e.target.value })} />
        </div>
        {field("prize", "סכום הפרס שניתן למנצחים (סכום כולל)", 200)}
        <div className="btns">
          <button type="button" className="btn primary" disabled={busy || missing.length === 9} onClick={() => void send()}>{busy ? "שולח..." : "📨 שליחה לערוץ"}</button>
          <button type="button" className="btn" onClick={() => setForm(empty)}>ניקוי הטופס</button>
        </div>
      </div>
      <CopyPreview what="נוסח ההתפקדות" text={eventRecordText(form)} names={names} missing={missing} optional />
    </>
  );
}

/** כל ההתפקדויות בעמוד: כפתור שפותח חלון עם הטופס */
const RECORDS: { key: string; icon: string; title: string; desc: string; Form: (p: { onDone: () => void }) => ReactNode }[] = [
  { key: "talk", icon: "🗣️", title: "רישום שיחה", desc: "נשמר באתר", Form: TalkForm },
  { key: "training", icon: "🎓", title: "רישום הדרכה", desc: "נשמר באתר", Form: TrainingForm },
  { key: "block", icon: "⛔", title: "התפקדות חסימה", desc: "העתקה לדיסקורד", Form: BlockForm },
  { key: "teleport", icon: "🚀", title: "התפקדות שיגורים", desc: "נשלח לערוץ השיגורים", Form: TeleportForm },
  { key: "event-announce", icon: "📢", title: "הודעה על איוונט", desc: "העתקה לדיסקורד", Form: EventAnnounceForm },
  { key: "event-record", icon: "🎉", title: "התפקדות איוונט", desc: "נשלח לערוץ התפקדות האיוונטים", Form: EventRecordForm },
];

/** חלון לטופס. Esc או לחיצה מחוץ לחלון סוגרים, והטיוטה נשמרת עד שסוגרים את העמוד */
export function Modal({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open && ref.current?.open) ref.current.close();
  }, [open]);
  return (
    <dialog ref={ref} className="record-modal" aria-label={title} onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="record-head">
        <h2 className="card-title">{title}</h2>
        <button type="button" className="btn small" aria-label="סגירה" onClick={onClose}>✕</button>
      </div>
      {children}
    </dialog>
  );
}

import { useContext, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../lib/api";
import { parseTraining, TRAINING_FORMAT_HINT } from "../lib/trainingText";
import { CopyPreview } from "../discordPreview";
import { idsIn, trainingText } from "../lib/records";
import { Card, ConfirmDialog, Empty, errText, MeContext, PageHead, useAction } from "../ui";
import { rich } from "./Commands";

interface Chapter { id: string; rankKey: string; position: number; number: number | null; title: string; body: string }
interface Guide { rankKey: string; rankName: string; title: string; about: string; chapters: Chapter[] }

function Body({ text }: { text: string }) {
  const blocks = parseTraining(text);
  if (!blocks.length) return null;
  return (
    <div className="tr-body">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "h3": return <h4 key={i} className="tr-h">{b.text}</h4>;
          case "note": return <div key={i} className="tr-note">📝 {rich(b.text)}</div>;
          case "li": return <div key={i} className="tr-li">{rich(b.text)}</div>;
          case "cmd": return <div key={i} className="tr-cmd"><code className="cmd-code" dir="ltr">{b.text}</code> {rich(b.desc)}</div>;
          case "link": return <p key={i}><Link to={b.to}>← {b.text}</Link></p>;
          default: return <p key={i}>{rich(b.text)}</p>;
        }
      })}
    </div>
  );
}

/** מדריכי ההדרכה, לכל דרגה, למי שמעביר את ההדרכה. רק מנהלים והנהלה */
export function TrainingsPage() {
  const q = useQuery({ queryKey: ["trainings"], queryFn: () => api<{ guides: Guide[]; canEdit: boolean }>("/me/trainings") });
  const [rank, setRank] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const d = q.data;
  const guide = d?.guides.find((g) => g.rankKey === rank) ?? d?.guides[0];

  return (
    <>
      <PageHead title="הדרכות" sub="בוחרים למי מעבירים, רושמים, מקריאים פרק אחרי פרק ומסיימים. ההערות עם 📝 הן למדריך ולא נאמרות לנבחנים."
        actions={d?.canEdit && <button type="button" className={`btn${edit ? " primary" : ""}`} aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? "סיום עריכה" : "עריכה"}</button>} />
      {!d || !guide ? <Card desc={q.isLoading ? "טוען..." : errText(q.error)} /> : (
        <>
          <div className="chips" role="group" aria-label="דרגה">
            {d.guides.map((g) => <button key={g.rankKey} type="button" className="chip" aria-pressed={g.rankKey === guide.rankKey} onClick={() => setRank(g.rankKey)}>{g.rankName}</button>)}
          </div>
          {edit ? (
            <>
              <Card className="mt" tone="gold" title={guide.title}>
                {guide.about && <p className="card-desc">{guide.about}</p>}
                <GuideForm guide={guide} />
              </Card>
              {guide.chapters.map((c, i) => (
                <ChapterCard key={c.id} c={c} edit first={i === 0} last={i === guide.chapters.length - 1} />
              ))}
              {!guide.chapters.length && <Card className="mt"><Empty>אין עדיין פרקים במדריך הזה.</Empty></Card>}
              <NewChapter rankKey={guide.rankKey} />
              <HiddenChapters rankKey={guide.rankKey} />
            </>
          ) : <TrainingWizard key={guide.rankKey} guide={guide} />}
        </>
      )}
    </>
  );
}

type Stage = "welcome" | "report" | "reading" | "done";
type Mode = "solo" | "group";
interface Session {
  stage: Stage;
  mode: Mode;
  form: { trainerId: string; trainees: string; subject: string; notes: string };
  /** מספר ההתפקדות באתר, אם נרשמה מכאן */
  number: number | null;
  done: string[];
}
const MODE_LABEL: Record<Mode, string> = { solo: "הדרכה לאדם אחד", group: "הדרכה לכמה אנשים" };
const STEPS = ["בחירת משתתפים", "רישום הדרכה", "הקראה", "סיום"];
const STAGE_INDEX: Record<Stage, number> = { welcome: 0, report: 1, reading: 2, done: 3 };
const emptySession = (): Session => ({ stage: "welcome", mode: "solo", form: { trainerId: "", trainees: "", subject: "", notes: "" }, number: null, done: [] });

/** ההדרכה שבאמצע: נשמרת רק בדפדפן, לכל דרגה בנפרד, כדי שאפשר יהיה להמשיך אחרי רענון */
const SESSION = (rankKey: string) => `ng-training-session:${rankKey}`;
function loadSession(rankKey: string): Session {
  try {
    const raw = localStorage.getItem(SESSION(rankKey));
    if (raw) return { ...emptySession(), ...(JSON.parse(raw) as Partial<Session>) };
  } catch { /* אחסון פגום או חסום: מתחילים מחדש */ }
  return emptySession();
}
function saveSession(rankKey: string, s: Session) {
  try { localStorage.setItem(SESSION(rankKey), JSON.stringify(s)); } catch { /* בלי אחסון: נשמר רק עד רענון */ }
}

function StepBar({ stage }: { stage: Stage }) {
  const at = STAGE_INDEX[stage];
  return (
    <ol className="tr-steps" aria-label="שלבי ההדרכה">
      {STEPS.map((label, i) => (
        <li key={label} className={i < at ? "is-complete" : undefined} aria-current={i === at ? "step" : undefined}>
          <span aria-hidden="true">{i < at ? "✓" : i + 1}</span>{label}
        </li>
      ))}
    </ol>
  );
}

function TrainingWizard({ guide }: { guide: Guide }) {
  const me = useContext(MeContext);
  const canRecord = !!(me?.owner || me?.mgmtMember || me?.mgmtAdmin);
  const [s, setS] = useState<Session>(() => loadSession(guide.rankKey));
  const update = (patch: Partial<Session>) => setS((prev) => { const next = { ...prev, ...patch }; saveSession(guide.rankKey, next); return next; });
  const top = useRef<HTMLDivElement>(null);
  const go = (stage: Stage, patch: Partial<Session> = {}) => {
    update({ ...patch, stage });
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  const restart = () => { const fresh = emptySession(); saveSession(guide.rankKey, fresh); setS(fresh); };
  const inProgress = s.stage === "welcome" && (s.number != null || s.done.length > 0 || !!s.form.trainees.trim());

  return (
    <div ref={top} className="tr-wizard mt">
      <div className="tr-tabs btns">
        <Link className="btn small" to="/commands">📖 פקודות</Link>
        {s.stage !== "welcome" && <button type="button" className="btn small" onClick={restart}>הדרכה חדשה: יחיד או קבוצה</button>}
      </div>
      <StepBar stage={s.stage} />
      {s.stage === "welcome" && (
        <Card className="tr-intro">
          <span className="tr-eyebrow">{guide.title}</span>
          <h2 className="tr-title">למי מעבירים את ההדרכה?</h2>
          <p className="hint">קודם בוחרים למי מעבירים, ואז ממלאים רישום קצר. אחרי הרישום נפתח הטקסט להקראה.</p>
          <div className="tr-choices">
            <button type="button" className="tr-choice" onClick={() => go("report", { mode: "solo", number: null, done: [] })}>
              <span className="tr-choice-icon" aria-hidden="true">👤</span>
              <span><strong>{MODE_LABEL.solo}</strong><small>משתתף אחד או משתתפת אחת</small></span>
            </button>
            <button type="button" className="tr-choice" onClick={() => go("report", { mode: "group", number: null, done: [] })}>
              <span className="tr-choice-icon" aria-hidden="true">👥</span>
              <span><strong>{MODE_LABEL.group}</strong><small>שני משתתפים או יותר</small></span>
            </button>
          </div>
          {inProgress && (
            <div className="btns mt">
              <button type="button" className="btn primary" onClick={() => go(s.number != null || s.done.length ? "reading" : "report")}>המשך ההדרכה שהתחלת ({MODE_LABEL[s.mode]})</button>
            </div>
          )}
          {guide.about && <p className="card-desc mt">{guide.about}</p>}
        </Card>
      )}
      {s.stage === "report" && <ReportStep guide={guide} s={s} canRecord={canRecord} update={update} go={go} />}
      {s.stage === "reading" && <ReadingStep guide={guide} s={s} update={update} go={go} />}
      {s.stage === "done" && (
        <Card className="tr-intro tr-completed">
          <span className="tr-eyebrow">✓ הדרכה הושלמה</span>
          <h2 className="tr-title">כל הכבוד, סיימנו את ההדרכה!</h2>
          <p>{s.mode === "solo" ? "בהצלחה בתפקיד החדש בצוות NEW GAMERS!" : "בהצלחה לכולכם בתפקיד בצוות NEW GAMERS!"}</p>
          <p className="hint">
            {s.number != null ? `ההדרכה נרשמה באתר (#${s.number}). אם צריך גם בדיסקורד, אפשר להעתיק מכאן.` : "ההדרכה לא נרשמה באתר מכאן. אפשר להעתיק את הנוסח לדיסקורד, או לרשום ב-/training add."}
          </p>
          <details className="tr-registration">
            <summary>התפקדות ההדרכה · נוסח להעתקה</summary>
            <CopyPreview what="נוסח ההדרכה" text={trainingText(s.form, me?.user.discordId ?? "")} optional />
          </details>
          <div className="btns mt">
            <button type="button" className="btn" onClick={() => { const d = document.querySelector<HTMLDetailsElement>(".tr-registration"); if (d) d.open = true; window.print(); }}>הדפסת הרישום</button>
            <button type="button" className="btn primary" onClick={restart}>התחלת הדרכה חדשה</button>
          </div>
        </Card>
      )}
    </div>
  );
}

function ReportStep({ guide, s, canRecord, update, go }: {
  guide: Guide; s: Session; canRecord: boolean;
  update: (p: Partial<Session>) => void; go: (stage: Stage, p?: Partial<Session>) => void;
}) {
  const act = useAction();
  const [error, setError] = useState("");
  const f = s.form;
  const set = (patch: Partial<Session["form"]>) => update({ form: { ...f, ...patch } });
  const check = (): boolean => {
    const ids = idsIn(f.trainees);
    if (s.mode === "solo" && ids.length !== 1) { setError("בהדרכה לאדם אחד מזינים תיוג או מזהה אחד בלבד."); return false; }
    if (s.mode === "group" && ids.length < 2) { setError("בהדרכה קבוצתית צריך לפחות שני נבחנים שונים."); return false; }
    if (!f.subject.trim()) { setError("יש למלא נושא להדרכה."); return false; }
    setError("");
    return true;
  };
  const submit = async () => {
    if (!check()) return;
    if (!canRecord) { go("reading"); return; }
    const notes = f.notes.trim() || "xxx";
    let num: number | null = null;
    const ok = await act(async () => {
      num = (await post<{ number: number }>("/mgmt-log/trainings", { trainees: f.trainees, subject: f.subject, notes, ...(f.trainerId.trim() ? { trainerId: f.trainerId.trim() } : {}) })).number;
    }, "ההדרכה נרשמה. אפשר להתחיל להקריא.");
    if (ok) go("reading", { number: num, form: { ...f, notes } });
  };
  return (
    <Card className="tr-intro">
      <span className="tr-eyebrow">{MODE_LABEL[s.mode]} · {guide.title}</span>
      <h2 className="tr-title">רישום הדרכה</h2>
      <p className="hint">{canRecord ? "לחיצה על ״רישום הדרכה״ שומרת את ההתפקדות באתר ופותחת את הטקסט להקראה." : "הרישום עצמו נעשה ב-/training add. כאן ממלאים כדי שיהיה נוסח מוכן להעתקה בסוף."}</p>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="lbl">חבר ההנהלה שהעביר (Discord ID. ריק = אתה)
          <input dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={f.trainerId} onChange={(e) => set({ trainerId: e.target.value.trim() })} />
        </label>
        <label className="lbl">{s.mode === "solo" ? "הנבחן או הנבחנת" : "הנבחנים"}
          <input required dir="ltr" maxLength={1500} placeholder={s.mode === "solo" ? "תיוג או מזהה דיסקורד" : "תיוגים או מזהי דיסקורד, מופרדים ברווח"} value={f.trainees} onChange={(e) => set({ trainees: e.target.value })} />
        </label>
        <label className="lbl">נושא<input required maxLength={300} placeholder="למשל הדרכת הלפר לצוות" value={f.subject} onChange={(e) => set({ subject: e.target.value })} /></label>
        <label className="lbl">הערות (ריק = xxx)<textarea maxLength={500} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        {error && <p className="hint tr-err" role="alert">{error}</p>}
        <div className="btns">
          <button className="btn primary">{canRecord ? "רישום הדרכה" : "המשך להקראה"}</button>
          {canRecord && <button type="button" className="btn" onClick={() => { if (check()) go("reading"); }}>דילוג, ארשום אחר כך</button>}
          <button type="button" className="btn" onClick={() => go("welcome")}>חזרה לבחירת משתתפים</button>
        </div>
      </form>
    </Card>
  );
}

function ReadingStep({ guide, s, update, go }: { guide: Guide; s: Session; update: (p: Partial<Session>) => void; go: (stage: Stage) => void }) {
  const chapters = guide.chapters;
  const done = new Set(s.done);
  const passed = chapters.filter((c) => done.has(c.id)).length;
  const pct = chapters.length ? Math.round((100 * passed) / chapters.length) : 0;
  const toggle = (id: string) => update({ done: done.has(id) ? s.done.filter((x) => x !== id) : [...s.done, id] });
  const jump = (id: string) => {
    const el = document.getElementById(`tr-lesson-${id}`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const label = (c: Chapter) => `${c.number != null ? `פרק ${c.number} · ` : ""}${c.title}`;
  return (
    <>
      <Card className="tr-intro">
        <span className="tr-eyebrow">תסריט להקראה · {MODE_LABEL[s.mode]}{s.number != null ? ` · נרשמה #${s.number}` : ""}</span>
        <h2 className="tr-title">{guide.title}</h2>
        <p className="hint">מקריאים את הפרקים לפי הסדר. אפשר לסמן פרק אחרי שקראת אותו, או ללחוץ על שמו ברשימה כדי לקפוץ אליו. ההערות עם 📝 הן בשבילך, לא צריך להקריא אותן.</p>
      </Card>
      <div className="tr-lecture mt">
        <aside className="card tr-toc" aria-label="תוכן ההדרכה">
          <div className="tr-stat">{passed} מתוך {chapters.length} פרקים · {pct}%</div>
          <progress max={chapters.length || 1} value={passed} aria-label="התקדמות בהדרכה" />
          <nav className="tr-toc-list">
            {chapters.map((c) => (
              <button key={c.id} type="button" className={`tr-toc-item${done.has(c.id) ? " is-done" : ""}`} onClick={() => jump(c.id)}>
                <span aria-hidden="true">{done.has(c.id) ? "✓" : "•"}</span>{label(c)}
              </button>
            ))}
          </nav>
          <button type="button" className="btn small" disabled={!passed} onClick={() => update({ done: [] })}>איפוס התקדמות</button>
        </aside>
        <div className="tr-lessons">
          {chapters.map((c, i) => (
            <section key={c.id} id={`tr-lesson-${c.id}`} tabIndex={-1} className={`card tr-chapter${done.has(c.id) ? " done" : ""}`}>
              <h3 className="card-title">{i === 0 ? "▶ " : ""}{label(c)}</h3>
              <Body text={c.body} />
              <div className="btns">
                <button type="button" className={`btn small${done.has(c.id) ? " primary" : ""}`} aria-pressed={done.has(c.id)} onClick={() => toggle(c.id)}>
                  {done.has(c.id) ? "✓ סומן כהושלם" : "סמן כהושלם"}
                </button>
              </div>
            </section>
          ))}
          {!chapters.length && <Card><Empty>אין עדיין פרקים במדריך הזה.</Empty></Card>}
          <Card title="סיום ההקראה">
            <p className="hint">״סיום ההדרכה״ רק מסיים את התסריט בדפדפן הזה. הוא לא שולח הודעה לדיסקורד ולא משנה דרגה.</p>
            <div className="btns"><button type="button" className="btn primary" onClick={() => go("done")}>סיום ההדרכה</button></div>
          </Card>
        </div>
      </div>
    </>
  );
}

function ChapterCard({ c, edit, first, last }: { c: Chapter; edit: boolean; first: boolean; last: boolean }) {
  const [editing, setEditing] = useState(false);
  const [hide, setHide] = useState(false);
  const act = useAction();
  const title = `${c.number != null ? `פרק ${c.number} · ` : ""}${c.title}`;
  return (
    <Card className="mt tr-chapter" title={title}
      actions={edit && !editing && (
        <>
          <button type="button" className="btn small" onClick={() => setEditing(true)}>עריכה</button>
          <button type="button" className="btn small" aria-label="למעלה" disabled={first} onClick={() => void act(() => post(`/admin/content/chapters/${c.id}/move`, { dir: -1 }), "הסדר עודכן")}>↑</button>
          <button type="button" className="btn small" aria-label="למטה" disabled={last} onClick={() => void act(() => post(`/admin/content/chapters/${c.id}/move`, { dir: 1 }), "הסדר עודכן")}>↓</button>
          <button type="button" className="btn small" onClick={() => setHide(true)}>הסרה</button>
        </>
      )}>
      {editing ? <ChapterForm chapter={c} onDone={() => setEditing(false)} /> : <Body text={c.body} />}
      <ConfirmDialog open={hide} title="הסרת פרק" confirm="הסרה"
        body={<p>הפרק "{c.title}" לא יופיע יותר במדריך. הוא נשמר במערכת, ואפשר להחזיר אותו מ"פרקים שהוסרו".</p>}
        onClose={() => setHide(false)}
        onConfirm={() => act(() => post(`/admin/content/chapters/${c.id}/hide`), "הפרק הוסר מהמדריך")} />
    </Card>
  );
}

function ChapterForm({ chapter, onDone }: { chapter: Omit<Chapter, "id" | "position"> & { id?: string }; onDone: () => void }) {
  const [number, setNumber] = useState(chapter.number?.toString() ?? "");
  const [title, setTitle] = useState(chapter.title);
  const [body, setBody] = useState(chapter.body);
  const act = useAction();
  const save = async () => {
    const payload = { rankKey: chapter.rankKey, number: number.trim() ? Number(number) : null, title, body };
    if (await act(() => post(chapter.id ? `/admin/content/chapters/${chapter.id}` : "/admin/content/chapters", payload), chapter.id ? "הפרק עודכן" : "הפרק נוסף")) onDone();
  };
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="inline">
        <label className="lbl">מספר הפרק (ריק: פתיחה או סיום)<input type="number" min={0} max={999} value={number} onChange={(e) => setNumber(e.target.value)} /></label>
        <label className="lbl">כותרת<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      </div>
      <label className="lbl">התוכן
        <textarea rows={12} maxLength={10_000} value={body} onChange={(e) => setBody(e.target.value)} />
        <span className="hint">{TRAINING_FORMAT_HINT}</span>
      </label>
      {body.trim() && <div className="tr-preview"><span className="hint">כך זה ייראה:</span><Body text={body} /></div>}
      <div className="btns"><button className="btn primary">{chapter.id ? "שמירה" : "הוספה"}</button><button type="button" className="btn" onClick={onDone}>ביטול</button></div>
    </form>
  );
}

function GuideForm({ guide }: { guide: Guide }) {
  const [title, setTitle] = useState(guide.title);
  const [about, setAbout] = useState(guide.about);
  const act = useAction();
  useEffect(() => { setTitle(guide.title); setAbout(guide.about); }, [guide.rankKey, guide.title, guide.about]);
  return (
    <form className="form mt" onSubmit={(e) => { e.preventDefault(); void act(() => post(`/admin/content/guides/${guide.rankKey}`, { title, about }), "המדריך עודכן"); }}>
      <label className="lbl">כותרת המדריך<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="lbl">הסבר קצר<textarea maxLength={1000} value={about} onChange={(e) => setAbout(e.target.value)} /></label>
      <div className="btns"><button className="btn primary small">שמירת המדריך</button></div>
    </form>
  );
}

function NewChapter({ rankKey }: { rankKey: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="mt" title="➕ פרק חדש">
      {open ? <ChapterForm chapter={{ rankKey, number: null, title: "", body: "" }} onDone={() => setOpen(false)} />
        : <button type="button" className="btn primary small" onClick={() => setOpen(true)}>הוספת פרק בסוף המדריך</button>}
    </Card>
  );
}

function HiddenChapters({ rankKey }: { rankKey: string }) {
  const q = useQuery({ queryKey: ["content-hidden"], queryFn: () => api<{ chapters: Chapter[] }>("/admin/content/hidden") });
  const act = useAction();
  const rows = q.data?.chapters.filter((c) => c.rankKey === rankKey) ?? [];
  if (!rows.length) return null;
  return (
    <Card className="mt" title={`🙈 פרקים שהוסרו (${rows.length})`} desc="נשמרים במערכת. אפשר להחזיר כל אחד.">
      <ul className="rows">
        {rows.map((c) => (
          <li key={c.id} className="row">
            <div className="grow title">{c.title}</div>
            <button type="button" className="btn small" onClick={() => void act(() => post(`/admin/content/chapters/${c.id}/restore`), "הפרק חזר למדריך")}>החזרה</button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

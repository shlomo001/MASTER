import { useContext, useEffect, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { api, post } from "../lib/api";
import { CopyPreview } from "../discordPreview";
import { idsIn, trainingText } from "../lib/records";
import type { Cmd, CommandsData } from "../lib/commands";
import { Card, Empty, errText, MeContext, PageHead, RANK_COLORS, useAction, useToast } from "../ui";
import { CmdCode, rich } from "./Commands";
import { TrainingForm } from "./MgmtLog";
import { Body, ChapterCard, Field, GuideForm, type Guide, Help, HiddenChapters, NewChapter, StepBar, type Chapter } from "./guideParts";

/** מסלולי ההדרכה: קודם בוחרים דרגה, ואז אשף ההדרכה של אותה דרגה. רק מנהלים והנהלה */
export function TrainingsPage() {
  const q = useQuery({ queryKey: ["trainings"], queryFn: () => api<{ guides: Guide[]; canEdit: boolean }>("/me/trainings") });
  const me = useContext(MeContext);
  const canRecord = !!(me?.owner || me?.mgmtMember || me?.mgmtAdmin);
  const [params, setParams] = useSearchParams();
  const [edit, setEdit] = useState(false);
  const d = q.data;
  const guide = d?.guides.find((g) => g.rankKey === params.get("rank"));
  const editBtn = d?.canEdit && guide && (
    <button type="button" className={`btn${edit ? " primary" : ""}`} aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? "סיום עריכה" : "עריכת הפרקים"}</button>
  );
  useEffect(() => { document.title = guide ? `${guide.rankName} · הדרכות` : "הדרכות"; }, [guide]);

  if (!d) return (<><PageHead title="הדרכות" sub="מסלולי הדרכה לצוות NEW GAMERS" /><Card desc={q.isLoading ? "טוען..." : errText(q.error)} /></>);

  if (!guide) return (
    <>
      <PageHead title="הדרכות" sub="מסלולי הדרכה לצוות NEW GAMERS" />
      <Card>
        <h2 className="tr-h2">כל הכבוד על הצטרפותך לצוות השרת NEW GAMERS!</h2>
        <p className="hint">כדי להתחיל, בחר את הדרגה שאליה המשתתפים מצטרפים. במסך הבא תבחר בין אדם אחד לקבוצה.</p>
      </Card>
      <div className="tr-rank-grid mt">
        {d.guides.map((g, i) => (
          <section key={g.rankKey} className="card tr-rank-card">
            <span className="role-tag" style={{ "--role": RANK_COLORS[i % RANK_COLORS.length] } as CSSProperties}><i aria-hidden="true" />{g.rankName}</span>
            <h2 className="tr-h2">{g.title}</h2>
            <p className="hint">{g.chapters.length} חלקים להקראה</p>
            <div className="btns">
              <button type="button" className="btn" onClick={() => setParams({ rank: g.rankKey })}>פתח הדרכת {g.rankName}</button>
              <Help label={`הדרכת ${g.rankName}`} text={`פותח את ההדרכה לדרגת ${g.rankName}. לא נשמר רישום עד מילוי הטופס.`} />
            </div>
          </section>
        ))}
      </div>
      {canRecord && (
        <details className="tr-manual mt">
          <summary>רישומי הדרכות ידניים</summary>
          <p className="hint">כאן אפשר לתעד הדרכה שכבר התקיימה, בלי לעבור על הטקסט להקראה.</p>
          <Card><TrainingForm onDone={() => undefined} /></Card>
        </details>
      )}
    </>
  );

  return (
    <>
      <PageHead title={guide.rankName} sub={guide.title} actions={editBtn} />
      {edit ? (
        <>
          <div className="btns tr-course-tabs"><button type="button" className="btn" onClick={() => setParams({})}>← כל ההדרכות</button></div>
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
      ) : <TrainingWizard key={guide.rankKey} guide={guide} canRecord={canRecord} />}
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

/** נוסח ההתפקדות להעתקה, בתוך "פתח וסגור" */
function Registration({ s }: { s: Session }) {
  const me = useContext(MeContext);
  return (
    <details className="tr-registration">
      <summary>התפקדות ההדרכה · נוסח להעתקה</summary>
      <p className="hint">זה הרישום שאפשר לשתף בדיסקורד. הכפתור מעתיק אותו בלבד.</p>
      <CopyPreview what="נוסח ההדרכה" text={trainingText(s.form, me?.user.discordId ?? "")} optional />
    </details>
  );
}

function TrainingWizard({ guide, canRecord }: { guide: Guide; canRecord: boolean }) {
  const [s, setS] = useState<Session>(() => loadSession(guide.rankKey));
  const [tab, setTab] = useState<"course" | "commands">("course");
  const update = (patch: Partial<Session>) => setS((prev) => { const next = { ...prev, ...patch }; saveSession(guide.rankKey, next); return next; });
  const top = useRef<HTMLDivElement>(null);
  const go = (stage: Stage, patch: Partial<Session> = {}) => {
    setTab("course");
    update({ ...patch, stage });
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  const restart = () => { const fresh = emptySession(); saveSession(guide.rankKey, fresh); setS(fresh); setTab("course"); };
  const resumable = s.stage === "welcome" && (s.number != null || s.done.length > 0);
  const commands = useQuery({ queryKey: ["commands"], queryFn: () => api<CommandsData>("/me/commands") });
  const rankCmds = (commands.data?.commands ?? []).filter((c) => c.section === "game" && c.rankKey === guide.rankKey);

  return (
    <div ref={top} className="tr-workflow">
      <div className="tr-course-tabs" role="group" aria-label="תצוגה">
        <button type="button" className="btn" aria-pressed={tab === "course"} onClick={() => setTab("course")}>הדרכת {guide.rankName}</button>
        <button type="button" className="btn" aria-pressed={tab === "commands"} onClick={() => setTab("commands")}>פקודות הדרגה ({rankCmds.length})</button>
        {(tab === "commands" || s.stage !== "welcome") && <button type="button" className="btn tr-restart" onClick={restart}>הדרכה חדשה: יחיד או קבוצה</button>}
      </div>

      {tab === "commands" ? (
        <RankCommands guide={guide} rows={rankCmds} data={commands.data} loading={commands.isLoading} />
      ) : (
        <>
          <StepBar steps={STEPS} at={STAGE_INDEX[s.stage]} label="שלבי ההדרכה" />
          {s.stage === "welcome" && (
            <section className="card tr-intro">
              <span className="tr-eyebrow">{guide.title}</span>
              <h2>למי מעבירים את ההדרכה?</h2>
              <p className="hint">כל הכבוד על ההצטרפות לצוות NEW GAMERS! קודם בוחרים למי מעבירים את ההדרכה, ואז ממלאים רישום קצר. אחרי הרישום ייפתח הטקסט להקראה.</p>
              <div className="tr-choices">
                <div className="tr-choice-wrap">
                  <button type="button" className="tr-choice" onClick={() => go("report", { mode: "solo", number: null, done: [] })}>
                    <span className="tr-choice-icon" aria-hidden="true">👤</span>
                    <span><strong>{MODE_LABEL.solo}</strong><small>משתתף אחד או משתתפת אחת</small></span>
                  </button>
                  <Help label={MODE_LABEL.solo} text="מזינים תיוג או מזהה של אדם אחד בדיסקורד." />
                </div>
                <div className="tr-choice-wrap">
                  <button type="button" className="tr-choice" onClick={() => go("report", { mode: "group", number: null, done: [] })}>
                    <span className="tr-choice-icon" aria-hidden="true">👥</span>
                    <span><strong>{MODE_LABEL.group}</strong><small>שני משתתפים או יותר</small></span>
                  </button>
                  <Help label={MODE_LABEL.group} text="מזינים תיוגים או מזהים של כל המשתתפים בטופס אחד. הטקסט להקראה פונה לקבוצה." />
                </div>
              </div>
              {resumable && <div className="btns"><button type="button" className="btn" onClick={() => go("reading")}>המשך הדרכה שנרשמה</button></div>}
            </section>
          )}
          {s.stage === "report" && <ReportStep guide={guide} s={s} canRecord={canRecord} update={update} go={go} />}
          {s.stage === "reading" && <ReadingStep guide={guide} s={s} update={update} go={go} />}
          {s.stage === "done" && canRecord && s.number == null && <ReportStep guide={guide} s={s} canRecord update={update} go={go} after />}
          {s.stage === "done" && (
            <section className="card tr-intro tr-completed">
              <span className="tr-eyebrow">✓ הדרכה הושלמה</span>
              <h2>כל הכבוד, סיימנו את ההדרכה!</h2>
              <p>{s.mode === "solo" ? "בהצלחה בתפקיד החדש שלך בצוות NEW GAMERS!" : "בהצלחה לכולכם בתפקיד בצוות NEW GAMERS!"}</p>
              <p className="hint">
                {s.number != null
                  ? `ההדרכה נרשמה באתר (#${s.number}) וסומנה כהושלמה. אם צריך לדווח בדיסקורד, פתח את ההתפקדות, העתק והדבק אותה בחדר המתאים.`
                  : canRecord
                    ? "ההדרכה עוד לא נרשמה באתר. מלא את ההתפקדות בטופס למעלה כדי לרשום אותה."
                    : "ההדרכה סומנה כהושלמה. היא לא נרשמה באתר מכאן: אפשר להעתיק את ההתפקדות לדיסקורד, או לרשום אותה ב-/training add."}
              </p>
              <Registration s={s} />
              <div className="btns">
                <button type="button" className="btn" onClick={() => { const el = top.current?.querySelector<HTMLDetailsElement>(".tr-registration"); if (el) el.open = true; window.print(); }}>הדפס רישום</button>
                <button type="button" className="btn" onClick={restart}>התחל הדרכה חדשה</button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function RankCommands({ guide, rows, data, loading }: { guide: Guide; rows: Cmd[]; data?: CommandsData; loading: boolean }) {
  const toast = useToast();
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast("success", "התחביר הועתק."); }
    catch { toast("danger", "לא הצלחתי להעתיק. אפשר לסמן ולהעתיק ידנית."); }
  };
  return (
    <>
      <Card title={`פקודות לדרגת ${guide.rankName}`}>
        <p className="hint">{loading ? "טוען..." : `${rows.length} פקודות`} · <Link to="/commands">לכל הפקודות</Link></p>
      </Card>
      <div className="tr-cmd-grid mt">
        {rows.map((c) => (
          <section key={c.id} className="card tr-cmd-card">
            <p className="hint">{guide.rankName}{c.group ? ` · ${c.group}` : ""}</p>
            <div className="tr-cmd-box">{data && <CmdCode cmd={c.cmd} params={data.params} />}</div>
            <p>{rich(c.description)}</p>
            {c.note && <p className="hint">{rich(c.note)}</p>}
            <div className="btns"><button type="button" className="btn" onClick={() => void copy(c.cmd.replace(/\{(\w+)\??\}/g, "$1"))}>העתק תחביר</button></div>
          </section>
        ))}
      </div>
      {!loading && !rows.length && <Card className="mt"><Empty>אין פקודות לדרגה הזו.</Empty></Card>}
    </>
  );
}

/** after: ההדרכה כבר הסתיימה בלי רישום (דילגו). הטופס מופיע במסך הסיום ונשאר בו */
function ReportStep({ guide, s, canRecord, update, go, after = false }: {
  guide: Guide; s: Session; canRecord: boolean; after?: boolean;
  update: (p: Partial<Session>) => void; go: (stage: Stage, p?: Partial<Session>) => void;
}) {
  const act = useAction();
  const [error, setError] = useState("");
  const f = s.form;
  const set = (patch: Partial<Session["form"]>) => { setError(""); update({ form: { ...f, ...patch } }); };
  const who = s.mode === "solo" ? "הנבחן" : "הנבחנים";
  const submit = async () => {
    const ids = idsIn(f.trainees);
    if (f.trainerId.trim() && !/^\d{17,20}$/.test(f.trainerId.trim())) { setError("הזן Discord ID תקין של מי שהעביר את ההדרכה."); return; }
    if (!ids.length) { setError("הזן מזהי Discord או תיוגים תקינים, מופרדים ברווח."); return; }
    if (s.mode === "solo" && ids.length !== 1) { setError("בהדרכה אישית מזינים מזהה אחד בלבד."); return; }
    if (s.mode === "group" && ids.length < 2) { setError("בהדרכה קבוצתית צריך לפחות שני נבחנים שונים."); return; }
    if (!f.subject.trim()) { setError("יש למלא נושא להדרכה."); return; }
    setError("");
    const notes = f.notes.trim() || "xxx";
    if (!canRecord) { go("reading", { form: { ...f, notes } }); return; }
    let num: number | null = null;
    const ok = await act(async () => {
      num = (await post<{ number: number }>("/mgmt-log/trainings", { trainees: f.trainees, subject: f.subject, notes, ...(f.trainerId.trim() ? { trainerId: f.trainerId.trim() } : {}) })).number;
    }, after ? "ההדרכה נרשמה." : "ההדרכה נרשמה. אפשר להתחיל להקריא.");
    if (ok) go(after ? "done" : "reading", { number: num, form: { ...f, notes } });
  };
  return (
    <section className="card tr-report">
      <h2>{after ? "רישום ההדרכה שהסתיימה" : "רישום הדרכה"}</h2>
      <p className="hint">{MODE_LABEL[s.mode]} · {guide.title}</p>
      <p className="hint">{after ? "דילגת על הרישום בתחילת ההדרכה. מלא את ההתפקדות כדי לשמור אותה באתר." : canRecord ? "לחיצה על ״רישום הדרכה״ שומרת את ההתפקדות באתר ופותחת את הטקסט להקראה. לא נשלחת הודעה לדיסקורד." : "הרישום עצמו נעשה ב-/training add. כאן ממלאים כדי שיהיה נוסח מוכן להעתקה."}</p>
      <form className="tr-form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label="חבר ההנהלה שהעביר" help="אם העברת את ההדרכה אפשר להשאיר ריק. אם מישהו אחר מעביר, הדבק את מזהה הדיסקורד שלו.">
          <input dir="ltr" inputMode="numeric" maxLength={20} autoComplete="off" value={f.trainerId} onChange={(e) => set({ trainerId: e.target.value.trim() })} />
        </Field>
        <Field label={who} help={s.mode === "solo" ? "הדבק תיוג אחד או מזהה אחד מדיסקורד. שם תצוגה לבדו לא מספיק." : "הדבק תיוגים או מזהים של לפחות שני אנשים שונים. הפרד ביניהם ברווח."}>
          <input dir="ltr" maxLength={1500} autoComplete="off" placeholder={s.mode === "solo" ? "תיוג או מזהה דיסקורד" : "תיוגים או מזהי דיסקורד, מופרדים ברווח"} value={f.trainees} onChange={(e) => set({ trainees: e.target.value })} />
        </Field>
        <Field label="נושא" help="כתוב בקצרה על מה ההדרכה. לדוגמה: הדרכת הלפר לצוות.">
          <input maxLength={300} placeholder="למשל הדרכה לצוות" value={f.subject} onChange={(e) => set({ subject: e.target.value })} />
        </Field>
        <Field label="הערות" help="אפשר להוסיף משהו שחשוב לזכור. אם משאירים ריק, נכתב xxx באופן אוטומטי.">
          <textarea rows={3} maxLength={500} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        <div className="btns">
          <button type="submit" className="btn tr-submit">רישום הדרכה</button>
          {canRecord && !after && <button type="button" className="btn" onClick={() => go("reading", { number: null })}>דילוג, ארשום אחר כך</button>}
          {!after && <button type="button" className="btn" onClick={() => go(s.number != null ? "reading" : "welcome")}>{s.number != null ? "חזרה להדרכה" : "חזרה לבחירת משתתפים"}</button>}
        </div>
        {error && <p className="tr-err" role="alert">{error}</p>}
      </form>
    </section>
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
  const label = (c: Chapter) => `${c.number != null ? `${c.number}. ` : ""}${c.title}`;
  return (
    <>
      <section className="card">
        <h2 className="tr-h2">{guide.title}</h2>
        <p className="hint">תסריט להקראה · {MODE_LABEL[s.mode]}{s.number != null ? ` · נרשמה באתר #${s.number}` : ""}</p>
        <p className="hint">הקרא את החלקים לפי הסדר. אפשר לסמן חלק אחרי שקראת אותו, או ללחוץ על שמו ברשימה כדי לקפוץ אליו. ההערות עם 📝 נועדו לעזור לך, ולא חייבים להקריא אותן.</p>
        <Registration s={s} />
        <div className="btns"><button type="button" className="btn" onClick={() => go("report")}>ערוך את הרישום</button></div>
      </section>
      <div className="tr-lecture">
        <aside className="card tr-toc" aria-label="תוכן ההדרכה">
          <p className="tr-stat" role="status">{passed} מתוך {chapters.length} חלקים · {pct}%</p>
          <progress max={chapters.length || 1} value={passed} aria-label="התקדמות בהדרכה" />
          {chapters.map((c) => (
            <button key={c.id} type="button" className={`btn${done.has(c.id) ? " is-done" : ""}`} onClick={() => jump(c.id)}>{label(c)}</button>
          ))}
          <button type="button" className="btn" disabled={!passed} onClick={() => update({ done: [] })}>איפוס התקדמות</button>
        </aside>
        <div className="tr-lessons">
          {chapters.map((c, i) => (
            <section key={c.id} id={`tr-lesson-${c.id}`} tabIndex={-1} className="card">
              <h2 className="tr-h2">{i === 0 ? "▶ " : ""}{label(c)}</h2>
              <Body text={c.body} />
              <div className="btns">
                <button type="button" className="btn" aria-pressed={done.has(c.id)} onClick={() => toggle(c.id)}>
                  {done.has(c.id) ? "✓ סומן כהושלם" : "סמן כהושלם"}
                </button>
              </div>
            </section>
          ))}
          {!chapters.length && <Card><Empty>אין עדיין פרקים במדריך הזה.</Empty></Card>}
          <section className="card">
            <h2 className="tr-h2">סיום ההקראה</h2>
            <p className="hint">״סיום ההדרכה״ מסמן את ההדרכה כהושלמה בדפדפן הזה. הוא לא שולח הודעה לדיסקורד ולא מעדכן את הדרגה של המשתתפים.</p>
            <div className="btns">
              <button type="button" className="btn primary" onClick={() => go("done")}>סיום ההדרכה</button>
              <Help label="סיום ההדרכה" text="אחרי הסיום אפשר להעתיק את ההתפקדות ולהדביק אותה בעצמך בחדר המתאים בדיסקורד." />
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

import { useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyPreview, DiscordPreview } from "../discordPreview";
import { api, post } from "../lib/api";
import { ACTIVITY, ACTIVITY_TONE, day, weekLabel } from "../lib/format";
import { talkSummaryText, type TalkSummaryForm } from "../lib/records";
import { answerKey, autoSummary, hasNotes, mergeAuto, type AutoFields } from "../lib/talkAnswers";
import { Card, ConfirmDialog, Empty, errText, MeContext, PageHead, RANK_COLORS, Tabs, Tag, useAction, useToast } from "../ui";
import { Modal, TalkForm } from "./MgmtLog";
import { Body, ChapterCard, Field, GuideForm, Help, HiddenChapters, NewChapter, StepBar, type Chapter, type Guide } from "./guideParts";

/**
 * שיחות אישיות לצוות: לוח התקדמות, אשף שיחה (כמו ההדרכות) עם התפקדות וסיכום, מעקב הסבב וניהול סבבים.
 * השרת אוכף מי רואה ורושם מה. כאן רק מציגים את מה שהוא מחזיר.
 */

type Mode = "RANKS" | "MANUAL" | "GENERAL";
interface Round { id: string; number: number; title: string; startsAt: string | null; dueAt: string | null; mode: Mode; closedAt: string | null }
interface RoundsData { rounds: Round[]; canManage: boolean; isOwner: boolean; canEditGuide: boolean; guide: Guide }
interface Member {
  discordId: string; niceName: string; rankKey: string; rankName: string; rankLevel: number; onLeave: boolean; interviewerIds: string[]; bucket: string;
  /** שויך ידנית, ולא דרך הקבוצה של הדרגה */
  manual: boolean;
  /** מי באמצע שיחה איתו עכשיו */
  claim: { by: string; startedAt: string } | null;
  talk: { id: string; number: number; by: string; createdAt: string; followUp: string | null; followUpDoneAt: string | null } | null;
}
interface Bucket { key: string; name: string; interviewerIds: string[]; room: string; done: number; total: number; pct: number }
interface Progress {
  round: Round & { groups: { id: string; name: string; rankKeys: string[]; interviewerIds: string[]; room: string }[] };
  canManage: boolean;
  totals: { done: number; total: number; pct: number };
  buckets: Bucket[];
  members: Member[];
  mine: string[];
  names: Record<string, string>;
  /** למנהל סבבים בסבב פתוח: לאן אפשר להעביר. שרת ישן (לפני ההעלאה) לא מחזיר את זה */
  mgmt?: Person[];
}
interface Person { discordId: string; name: string }

const MODE_LABEL: Record<Mode, string> = { RANKS: "לפי דרגות", MANUAL: "ידנית", GENERAL: "כללית" };
const nameOf = (names: Record<string, string>, id: string) => names[id] ?? id;
const peopleOf = (names: Record<string, string>, ids: string[]) => ids.map((id) => nameOf(names, id)).join(", ");
const bucketLabel = (b: Bucket, names: Record<string, string>) => b.name || peopleOf(names, b.interviewerIds);
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
/** "🔒 בשיחה עם רביד מ-18:40" */
const claimLine = (c: { by: string; startedAt: string }, names: Record<string, string>, meId?: string) =>
  `🔒 ${c.by === meId ? "בשיחה איתך" : `בשיחה עם ${nameOf(names, c.by)}`} מ-${timeOf(c.startedAt)}`;
const claimUrl = (roundId: string, staffId: string, what: "claim" | "release") => `/mgmt-log/rounds/${roundId}/${what}/${staffId}`;
/** מי אחראי על חבר הצוות: מנהל רואה את כל האחראים, ומראיין שחולק עם עוד אחד רואה עם מי */
const responsibleLine = (ids: string[], meId: string | undefined, canManage: boolean, names: Record<string, string>) => {
  const others = ids.filter((id) => id !== meId);
  if (!others.length) return null;
  if (others.length < ids.length) return ` · יחד עם: ${peopleOf(names, others)}`;
  return canManage ? ` · אחראי: ${peopleOf(names, ids)}` : null;
};

export function TalksPage() {
  const q = useQuery({ queryKey: ["talk-rounds"], queryFn: () => api<RoundsData>("/mgmt-log/rounds") });
  const [tab, setTab] = useState<"talks" | "track" | "guide" | "manage">("talks");
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => { document.title = "שיחות אישיות"; }, []);
  const d = q.data;
  if (!d) return (<><PageHead title="שיחות אישיות" sub="שיחה אישית עם כל חבר צוות, והתפקדות עם סיכום" /><Card desc={q.isLoading ? "טוען..." : errText(q.error)} /></>);

  const open = d.rounds.filter((r) => !r.closedAt);
  const round = d.rounds.find((r) => r.id === picked) ?? open[0] ?? d.rounds[0] ?? null;
  const tabs = [
    { key: "talks" as const, label: "שיחות" },
    { key: "track" as const, label: "מעקב הסבב" },
    ...(d.canEditGuide ? [{ key: "guide" as const, label: "עריכת המדריך" }] : []),
    ...(d.canManage ? [{ key: "manage" as const, label: "ניהול סבבים" }] : []),
  ];
  const sub = round ? `${round.title}${round.dueAt ? ` · עד ${day(round.dueAt)}` : ""}${round.closedAt ? " · סגור" : ""}` : "שיחה אישית עם כל חבר צוות, והתפקדות עם סיכום";
  return (
    <>
      <PageHead title="שיחות אישיות" sub={sub}
        actions={d.rounds.length > 1 && (
          <label className="lbl">סבב
            <select value={round?.id ?? ""} onChange={(e) => setPicked(e.target.value)}>
              {d.rounds.map((r) => <option key={r.id} value={r.id}>#{r.number} · {r.title}{r.closedAt ? " (סגור)" : ""}</option>)}
            </select>
          </label>
        )} />
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="שיחות אישיות" />
      {tab === "guide" && <GuideEditor guide={d.guide} />}
      {tab === "manage" && <ManageRounds rounds={d.rounds} isOwner={d.isOwner} onSaved={(id) => { setPicked(id); setTab("talks"); }} />}
      {(tab === "talks" || tab === "track") && (round
        ? <RoundView key={round.id} round={round} guide={d.guide} tab={tab} />
        : <Card className="mt"><Empty>{d.canManage ? "עוד אין סבב שיחות. פותחים סבב בלשונית \"ניהול סבבים\"." : "עוד אין סבב שיחות פתוח."}</Empty></Card>)}
    </>
  );
}

function RoundView({ round, guide, tab }: { round: Round; guide: Guide; tab: "talks" | "track" }) {
  const p = useQuery({ queryKey: ["talk-progress", round.id], queryFn: () => api<Progress>(`/mgmt-log/rounds/${round.id}/progress`) });
  if (!p.data) return <Card className="mt" desc={p.isLoading ? "טוען..." : errText(p.error)} />;
  return (
    <>
      <Leaderboard p={p.data} />
      {tab === "talks" ? <TalkWizard p={p.data} guide={guide} /> : <Tracking p={p.data} />}
    </>
  );
}

/** הדירוג בכניסה: מי הספיק יותר, באחוזים. המוביל ראשון */
function Leaderboard({ p }: { p: Progress }) {
  const { totals, buckets, names } = p;
  return (
    <Card className="mt" tone="gold" title="🏆 מי הספיק יותר"
      desc={`${totals.done} מתוך ${totals.total} עברו שיחה (${totals.pct}%)${p.round.mode === "GENERAL" ? " · בחלוקה כללית: כמה שיחות כל אחד רשם" : ""}`}>
      {buckets.length ? (
        <ol className="rows">
          {buckets.map((b, i) => (
            <li key={b.key} className="row">
              <div className="grow">
                <div className="title">
                  {i === 0 && b.done > 0 ? "👑 " : `${i + 1}. `}{bucketLabel(b, names)}
                  {b.name && <span className="hint"> · {peopleOf(names, b.interviewerIds)}</span>}
                  {i === 0 && b.done > 0 && <> <Tag tone="gold">מוביל</Tag></>}
                </div>
                <div className="track">
                  <div className="track-bar" role="progressbar" aria-valuenow={b.pct} aria-valuemin={0} aria-valuemax={100} aria-label={bucketLabel(b, names)}>
                    <div className="track-fill" style={{ width: `${b.pct}%` }} />
                  </div>
                  <div className="track-legend"><span>{b.done} מתוך {b.total}</span><span className="num">{b.pct}%</span></div>
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : <Empty>עוד לא נרשמו שיחות בסבב.</Empty>}
    </Card>
  );
}

// ---------- אשף השיחה ----------

type Stage = "pick" | "prep" | "reading" | "report" | "done";
const STEPS = ["בחירת חבר צוות", "לפני השיחה", "הקראה", "סיכום ושליחה", "סיום"];
const STAGE_INDEX: Record<Stage, number> = { pick: 0, prep: 1, reading: 2, report: 3, done: 4 };
type RoomResult = "queued" | "no_room" | "off";
interface Session {
  stage: Stage;
  member: { discordId: string; niceName: string } | null;
  done: string[];
  checks: boolean[];
  /** מה שנכתב בזמן השיחה: תשובה לכל שאלה (פרק#מספר שאלה), והערות לחלק בלי שאלות */
  answers: Record<string, string>;
  notes: Record<string, string>;
  /** מה שמולא אוטומטית בסיכום בפעם האחרונה. שדה שערכו ידנית לא נדרס */
  auto: AutoFields;
  form: Required<TalkSummaryForm> & { followUp: string; attendees: string };
  sendToRoom: boolean;
  number: number | null;
  room: RoomResult | null;
}
const emptyForm = () => ({ raised: "", mgmtNotes: "", summary: "", minChange: "", followUp: "", attendees: "" });
const emptySession = (): Session => ({
  stage: "pick", member: null, done: [], checks: [false, false, false], answers: {}, notes: {},
  auto: { raised: "", mgmtNotes: "", summary: "" }, form: emptyForm(), sendToRoom: true, number: null, room: null,
});
/** שיחה שבאמצע נשמרת רק בדפדפן, לכל סבב בנפרד, כדי שרענון לא ימחק אותה */
const SESSION = (roundId: string) => `ng-talk-session:${roundId}`;
function loadSession(roundId: string): Session {
  try {
    const raw = localStorage.getItem(SESSION(roundId));
    if (raw) return { ...emptySession(), ...(JSON.parse(raw) as Partial<Session>) };
  } catch { /* אחסון פגום או חסום: מתחילים מחדש */ }
  return emptySession();
}
function saveSession(roundId: string, s: Session) {
  try { localStorage.setItem(SESSION(roundId), JSON.stringify(s)); } catch { /* בלי אחסון: נשמר רק עד רענון */ }
}

function TalkWizard({ p, guide }: { p: Progress; guide: Guide }) {
  const roundId = p.round.id;
  const [s, setS] = useState<Session>(() => loadSession(roundId));
  const qc = useQueryClient();
  /** השיחה נפתחה מחדש (רענון), אבל בינתיים מישהו אחר התחיל איתו שיחה */
  const [lost, setLost] = useState("");
  const update = (patch: Partial<Session>) => setS((prev) => { const next = { ...prev, ...patch }; saveSession(roundId, next); return next; });
  const top = useRef<HTMLDivElement>(null);
  const inTalk = (x: Session) => !!x.member && x.stage !== "pick" && x.stage !== "done";
  /** יציאה משיחה שלא נרשמה: משחררים את חבר הצוות לשאר ההנהלה */
  const release = () => {
    if (!inTalk(s) || !s.member) return;
    void post(claimUrl(roundId, s.member.discordId, "release"), {}).catch(() => undefined)
      .finally(() => void qc.invalidateQueries({ queryKey: ["talk-progress", roundId] }));
  };
  const go = (stage: Stage, patch: Partial<Session> = {}) => {
    if (stage === "pick") { release(); setLost(""); }
    update({ ...patch, stage });
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  const restart = () => { release(); setLost(""); const fresh = emptySession(); saveSession(roundId, fresh); setS(fresh); };
  // שיחה שבאמצע (אחרי רענון): מחדשים את הנעילה, כדי שלא תפוג באמצע
  useEffect(() => {
    if (!inTalk(s) || !s.member) return;
    void post(claimUrl(roundId, s.member.discordId, "claim"), {}).catch((e: unknown) => setLost(errText(e)));
  }, []); // רק בכניסה לעמוד
  return (
    <div ref={top} className="tr-workflow mt">
      {s.stage !== "pick" && (
        <div className="tr-course-tabs" role="group" aria-label="השיחה">
          <button type="button" className="btn tr-restart" onClick={restart}>שיחה אחרת</button>
        </div>
      )}
      <StepBar steps={STEPS} at={STAGE_INDEX[s.stage]} label="שלבי השיחה" />
      {lost && inTalk(s) && <Card tone="warning" title="⚠️ שים לב" desc={`${lost}. כדאי לבדוק עם ההנהלה לפני שממשיכים.`} />}
      {s.stage === "pick" && <PickStep p={p} onPick={(m) => go("prep", { ...emptySession(), member: m })} />}
      {s.member && s.stage === "prep" && <PrepStep roundId={roundId} member={s.member} s={s} update={update} go={go} />}
      {s.member && s.stage === "reading" && <ReadingStep guide={guide} name={s.member.niceName} s={s} update={update} go={go} />}
      {s.member && s.stage === "report" && <ReportStep roundId={roundId} member={s.member} s={s} update={update} go={go} />}
      {s.member && s.stage === "done" && (
        <section className="card tr-intro tr-completed">
          <span className="tr-eyebrow">✓ השיחה נרשמה{s.number != null ? ` (#${s.number})` : ""}</span>
          <h2>{s.room === "queued" ? `הסיכום נשלח לחדר האישי של ${s.member.niceName}` : `סיכום לחדר האישי של ${s.member.niceName}`}</h2>
          <p className="hint">
            ההתפקדות נשמרה באתר ונשלחה לערוץ השיחות בשרת השני.{" "}
            {s.room === "queued" ? "הבוט כותב את הסיכום בחדר האישי בעוד כמה שניות, עם תיוג של חבר הצוות. אם זה לא יצליח, תגיע התראה להנהלה."
              : s.room === "no_room" ? "לחבר הצוות אין חדר אישי במערכת, ולכן הסיכום לא נשלח. אפשר להעתיק אותו ולהדביק ידנית."
              : "את הסיכום מעתיקים ומדביקים בחדר האישי של חבר הצוות."}
          </p>
          <CopyPreview what="הסיכום" text={talkSummaryText(s.member.niceName, s.form)} optional />
          <div className="btns"><button type="button" className="btn primary" onClick={restart}>לשיחה הבאה</button></div>
        </section>
      )}
    </div>
  );
}

/** מי מחכה לשיחה. מנהל סבבים רואה את כולם, ויכול לסנן רק את שלו */
function PickStep({ p, onPick }: { p: Progress; onPick: (m: { discordId: string; niceName: string }) => void }) {
  const me = useContext(MeContext);
  const toast = useToast();
  const act = useAction();
  const qc = useQueryClient();
  const meId = me?.user.discordId;
  /** "שיחה": קודם תופסים את חבר הצוות, כדי שאף אחד אחר לא יתחיל איתו במקביל */
  const start = async (m: Member) => {
    try {
      await post(claimUrl(p.round.id, m.discordId, "claim"), {});
      onPick({ discordId: m.discordId, niceName: m.niceName });
    } catch (e) {
      toast("danger", errText(e));
      await qc.invalidateQueries({ queryKey: ["talk-progress", p.round.id] });
    }
  };
  /** "בוצעה שיחה": חלון רישום השיחה (כמו בעמוד ההתפקדויות), עם חבר הצוות והאחראים כבר ממולאים */
  const [record, setRecord] = useState<Member | null>(null);
  const mineOnly = p.mine.length > 0 && p.canManage;
  const [onlyMine, setOnlyMine] = useState(mineOnly);
  const [showDone, setShowDone] = useState(false);
  const rows = p.members
    .filter((m) => !onlyMine || p.mine.includes(m.discordId))
    .filter((m) => showDone || !m.talk);
  const left = p.members.filter((m) => !m.talk && (!onlyMine || p.mine.includes(m.discordId))).length;
  const closed = !!p.round.closedAt;
  return (
    <section className="card tr-intro">
      <span className="tr-eyebrow">{p.round.title}</span>
      <h2>עם מי השיחה?</h2>
      <p className="hint">{closed ? "הסבב סגור. אפשר רק לצפות." : left ? `נשארו ${left} שיחות${onlyMine || !p.canManage ? " באחריותך" : ""}.` : "כל השיחות באחריותך נרשמו. כל הכבוד!"}</p>
      <div className="btns">
        {mineOnly && <button type="button" className="btn small" aria-pressed={onlyMine} onClick={() => setOnlyMine(!onlyMine)}>רק השיוך שלי</button>}
        <button type="button" className="btn small" aria-pressed={showDone} onClick={() => setShowDone(!showDone)}>להציג גם מי שכבר דיבר</button>
      </div>
      {rows.length ? (
        <ul className="rows mt">
          {rows.map((m) => (
            <li key={m.discordId} className="row">
              <div className="grow">
                <div className="title">{m.niceName} <RankBadge m={m} /></div>
                <div className="meta">
                  {m.talk ? `✓ שיחה #${m.talk.number} · ${nameOf(p.names, m.talk.by)} · ${day(m.talk.createdAt)}` : m.onLeave ? "בהיעדרות" : "עוד לא דיבר"}
                  {responsibleLine(m.interviewerIds, meId, p.canManage, p.names)}
                </div>
                {m.claim && <div className="meta talk-claim">{claimLine(m.claim, p.names, meId)}</div>}
              </div>
              {!m.talk && !closed && (
                <div className="btns">
                  {m.claim && m.claim.by !== meId ? (
                    p.canManage && (
                      <button type="button" className="btn small" title="למשל כששיחה נתקעה או ננטשה"
                        onClick={() => void act(() => post(claimUrl(p.round.id, m.discordId, "release"), {}), `${m.niceName} שוחרר`)}>שחרור</button>
                    )
                  ) : (
                    <>
                      <button type="button" className="btn small primary" onClick={() => void start(m)}>{m.claim ? "המשך שיחה" : "שיחה"}</button>
                      <button type="button" className="btn small" title="השיחה כבר התקיימה: חלון רישום השיחה" onClick={() => setRecord(m)}>בוצעה שיחה</button>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : <Empty>{p.members.length ? "אין כאן אף אחד שמחכה לשיחה." : "לא שויכו אליך חברי צוות בסבב הזה."}</Empty>}
      <Modal open={!!record} title="🗣️ רישום שיחה" onClose={() => setRecord(null)}>
        {record && (
          <TalkForm key={record.discordId} roundId={p.round.id} onDone={() => setRecord(null)} initial={{
            discordId: record.discordId,
            subject: p.round.title,
            attendees: (record.interviewerIds.length ? record.interviewerIds : me ? [me.user.discordId] : []).join(" "),
          }} />
        )}
      </Modal>
    </section>
  );
}

const RankBadge = ({ m }: { m: Member }) => (
  <span className="role-tag" style={{ "--role": RANK_COLORS[m.rankLevel % RANK_COLORS.length] } as CSSProperties}><i aria-hidden="true" />{m.rankName}</span>
);

interface Prep {
  niceName: string; rankName: string; activity: keyof typeof ACTIVITY; activityPct: number | null; personalChannelId: string | null; guildId: string;
  minimum: { reports: number; tickets: number };
  weeks: { weekStart: string; pct: number | null; onLeave: boolean; reports: number; tickets: number; minReports: number; minTickets: number }[];
  warnings: { number: number; reason: string; issuedAt: string; expiresAt: string | null }[];
  leaves: { fromDate: string; toDate: string }[];
  talks: { number: number; subject: string; summary: string; by: string; createdAt: string }[];
  needs: { number: number; reason: string; plan: string; serious: boolean }[];
  names: Record<string, string>;
}
const PREP_CHECKS = ["תיאמתי שעת הגעה בחדר האישי", "עברתי על הפעילות, המינימום, האזהרות, החדר האישי והשיחות הקודמות", "העברתי אותו מחדר ההמתנה לחדר נפרד"];

function PrepStep({ roundId, member, s, update, go }: {
  roundId: string; member: { discordId: string; niceName: string }; s: Session;
  update: (p: Partial<Session>) => void; go: (stage: Stage, p?: Partial<Session>) => void;
}) {
  const q = useQuery({ queryKey: ["talk-prep", roundId, member.discordId], queryFn: () => api<Prep>(`/mgmt-log/rounds/${roundId}/prep/${member.discordId}`) });
  const d = q.data;
  const room = d?.personalChannelId && d.guildId ? `https://discord.com/channels/${d.guildId}/${d.personalChannelId}` : null;
  return (
    <section className="card tr-report">
      <h2>לפני השיחה עם {member.niceName}</h2>
      {!d ? <p className="hint">{q.isLoading ? "טוען..." : errText(q.error)}</p> : (
        <>
          <p className="hint">{d.rankName}{room && <> · <a href={room} target="_blank" rel="noreferrer">לחדר האישי ↗</a></>}</p>
          <div className="stat-tiles mt">
            <div className={`stat-tile tone-${ACTIVITY_TONE[d.activity]}`}>
              <span className="stat-label">פעילות</span>
              <strong className="stat-value">{d.activityPct != null ? `${d.activityPct}%` : ACTIVITY[d.activity]}</strong>
              <small>מינימום: {d.minimum.reports} רפורטים · {d.minimum.tickets} טיקטים</small>
            </div>
            <div className={`stat-tile tone-${d.warnings.length ? "warning" : "success"}`}>
              <span className="stat-label">אזהרות פעילות</span>
              <strong className="stat-value">{d.warnings.length}</strong>
            </div>
            <div className="stat-tile tone-info">
              <span className="stat-label">שיחות קודמות</span>
              <strong className="stat-value">{d.talks.length}</strong>
              {d.talks[0] && <small>אחרונה: {day(d.talks[0].createdAt)}</small>}
            </div>
            <div className={`stat-tile tone-${d.needs.length ? "danger" : "neutral"}`}>
              <span className="stat-label">צריכים שיחה</span>
              <strong className="stat-value">{d.needs.length ? "כן" : "לא"}</strong>
            </div>
          </div>
          {d.weeks.length > 0 && (
            <details className="tr-registration mt" open>
              <summary>השבועות האחרונים</summary>
              <ul className="rows">
                {d.weeks.map((w) => (
                  <li key={w.weekStart} className="row">
                    <div className="grow title">{weekLabel(w.weekStart)}</div>
                    <span className="meta">{w.onLeave ? "היעדרות" : `${w.reports}/${w.minReports} רפורטים · ${w.tickets}/${w.minTickets} טיקטים${w.pct != null ? ` · ${w.pct}%` : ""}`}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {d.warnings.length > 0 && (
            <details className="tr-registration mt">
              <summary>אזהרות פעילות ({d.warnings.length})</summary>
              <ul className="rows">{d.warnings.map((w) => <li key={w.number} className="row"><div className="grow">#{w.number} · {w.reason}</div><span className="meta">{day(w.issuedAt)}</span></li>)}</ul>
            </details>
          )}
          {d.talks.length > 0 && (
            <details className="tr-registration mt">
              <summary>שיחות קודמות ({d.talks.length})</summary>
              <ul className="rows">
                {d.talks.map((t) => (
                  <li key={t.number} className="row"><div className="grow"><div className="title">#{t.number} · {t.subject}</div><div className="meta">{t.summary}</div></div><span className="meta">{nameOf(d.names, t.by)} · {day(t.createdAt)}</span></li>
                ))}
              </ul>
            </details>
          )}
          {d.needs.length > 0 && (
            <details className="tr-registration mt" open>
              <summary>ברשימת "צריכים שיחה"</summary>
              <ul className="rows">{d.needs.map((n) => <li key={n.number} className="row"><div className="grow"><div className="title">{n.serious ? "⚠️ " : ""}{n.reason}</div>{n.plan && <div className="meta">תוכנית: {n.plan}</div>}</div></li>)}</ul>
            </details>
          )}
          {d.leaves.length > 0 && <p className="hint mt">היעדרות: {d.leaves.map((l) => `${day(l.fromDate)} עד ${day(l.toDate)}`).join(" · ")}</p>}
        </>
      )}
      <div className="form mt">
        {PREP_CHECKS.map((label, i) => (
          <label key={label} className="inline">
            <input type="checkbox" checked={!!s.checks[i]} onChange={(e) => update({ checks: PREP_CHECKS.map((_, j) => (j === i ? e.target.checked : !!s.checks[j])) })} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <div className="btns mt">
        <button type="button" className="btn primary" onClick={() => go("reading")}>מתחילים את השיחה</button>
        <Help label="מתחילים את השיחה" text="הסימונים כאן רק עוזרים לזכור. הם לא נשמרים באתר." />
        <button type="button" className="btn" onClick={() => go("pick", { member: null })}>חזרה לבחירה</button>
      </div>
    </section>
  );
}

function ReadingStep({ guide, name, s, update, go }: { guide: Guide; name: string; s: Session; update: (p: Partial<Session>) => void; go: (stage: Stage, p?: Partial<Session>) => void }) {
  const chapters = guide.chapters;
  const done = new Set(s.done);
  const passed = chapters.filter((c) => done.has(c.id)).length;
  const pct = chapters.length ? Math.round((100 * passed) / chapters.length) : 0;
  const toggle = (id: string) => update({ done: done.has(id) ? s.done.filter((x) => x !== id) : [...s.done, id] });
  const jump = (id: string) => {
    const el = document.getElementById(`talk-lesson-${id}`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const label = (c: Chapter) => `${c.number != null ? `${c.number}. ` : ""}${c.title}`;
  return (
    <>
      <section className="card">
        <h2 className="tr-h2">{guide.title} · {name}</h2>
        {guide.about && <p className="hint">{guide.about}</p>}
        <p className="hint">הקרא את החלקים לפי הסדר. ההערות עם 📝 נועדו לך, ולא חייבים להקריא אותן. מתחת לכל שאלה יש מקום לכתוב את התשובה, והכול מתאסף לסיכום בסוף.</p>
      </section>
      <div className="tr-lecture">
        <aside className="card tr-toc" aria-label="תוכן השיחה">
          <p className="tr-stat" role="status">{passed} מתוך {chapters.length} חלקים · {pct}%</p>
          <progress max={chapters.length || 1} value={passed} aria-label="התקדמות בשיחה" />
          {chapters.map((c) => (
            <button key={c.id} type="button" className={`btn${done.has(c.id) ? " is-done" : ""}`} onClick={() => jump(c.id)}>{label(c)}</button>
          ))}
        </aside>
        <div className="tr-lessons">
          {chapters.map((c, i) => (
            <section key={c.id} id={`talk-lesson-${c.id}`} tabIndex={-1} className="card">
              <h2 className="tr-h2">{i === 0 ? "▶ " : ""}{label(c)}</h2>
              <Body text={c.body} name={name} afterItem={(n, q) => (
                <textarea className="talk-answer" rows={2} placeholder="התשובה שלו..." aria-label={`התשובה: ${q}`}
                  value={s.answers[answerKey(c.id, n)] ?? ""}
                  onChange={(e) => update({ answers: { ...s.answers, [answerKey(c.id, n)]: e.target.value } })} />
              )} />
              {hasNotes(c, name) && (
                <label className="tr-field talk-notes">
                  <span className="tr-field-top">מה עלה בחלק הזה</span>
                  <textarea rows={3} placeholder="לא חובה. נכנס לסיכום בסוף."
                    value={s.notes[c.id] ?? ""} onChange={(e) => update({ notes: { ...s.notes, [c.id]: e.target.value } })} />
                </label>
              )}
              <div className="btns">
                <button type="button" className="btn" aria-pressed={done.has(c.id)} onClick={() => toggle(c.id)}>{done.has(c.id) ? "✓ סומן כהושלם" : "סמן כהושלם"}</button>
              </div>
            </section>
          ))}
          {!chapters.length && <Card><Empty>אין עדיין פרקים במדריך השיחה.</Empty></Card>}
          <section className="card">
            <h2 className="tr-h2">סיום השיחה</h2>
            <p className="hint">בשלב הבא מקבלים סיכום מוכן ממה שכתבת, עורכים או מוסיפים, ושולחים לחדר האישי. ההתפקדות נרשמת יחד עם השליחה.</p>
            <div className="btns">
              <button type="button" className="btn primary" onClick={() => {
                const next = autoSummary(chapters, name, s.answers, s.notes);
                go("report", { form: { ...s.form, ...mergeAuto(s.form, s.auto, next) }, auto: next });
              }}>לסיכום ושליחה</button>
              <button type="button" className="btn" onClick={() => go("prep")}>חזרה להכנה</button>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

function ReportStep({ roundId, member, s, update, go }: {
  roundId: string; member: { discordId: string; niceName: string }; s: Session;
  update: (p: Partial<Session>) => void; go: (stage: Stage, p?: Partial<Session>) => void;
}) {
  const act = useAction();
  const [error, setError] = useState("");
  const [minOn, setMinOn] = useState(!!s.form.minChange);
  // אותה בקשה כמו בשלב ההכנה (כבר בזיכרון): יש לו חדר אישי?
  const prep = useQuery({ queryKey: ["talk-prep", roundId, member.discordId], queryFn: () => api<Prep>(`/mgmt-log/rounds/${roundId}/prep/${member.discordId}`) });
  const hasRoom = prep.data ? !!prep.data.personalChannelId : null;
  const send = s.sendToRoom && hasRoom !== false;
  const f = s.form;
  const set = (patch: Partial<Session["form"]>) => { setError(""); update({ form: { ...f, ...patch } }); };
  const room = { ...f, minChange: minOn ? f.minChange : "" };
  const submit = async () => {
    if (!f.raised.trim()) { setError("צריך למלא את הדברים שעלו בשיחה."); return; }
    if (!f.summary.trim()) { setError("צריך למלא סיכום."); return; }
    const res: { number: number; room: RoomResult }[] = [];
    const ok = await act(async () => {
      res.push(await post<{ number: number; room: RoomResult }>(`/mgmt-log/rounds/${roundId}/talks`, {
        discordId: member.discordId, raised: f.raised, mgmtNotes: f.mgmtNotes, summary: f.summary,
        minChange: room.minChange, followUp: f.followUp, attendees: f.attendees, sendToRoom: send,
      }));
    }, send ? "השיחה נרשמה, והסיכום נשלח לחדר האישי." : "השיחה נרשמה.");
    if (ok && res[0]) go("done", { number: res[0].number, room: res[0].room, form: room });
  };
  return (
    <section className="card tr-report">
      <h2>סיכום ושליחה · {member.niceName}</h2>
      <p className="hint">מה שכתבת בזמן השיחה כבר כאן. אפשר לערוך ולהוסיף. בלחיצה אחת השיחה נרשמת (התפקדות לערוץ השיחות בשרת השני, אתה נרשם כמי שנכח) והסיכום נשלח לחדר האישי.</p>
      <form className="tr-form" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label="דברים שעלו בשיחה" help="התשובות שכתבת לשאלות. אפשר לערוך, לקצר ולהוסיף.">
          <textarea rows={6} value={f.raised} onChange={(e) => set({ raised: e.target.value })} />
        </Field>
        <Field label="הערות הנהלה" help="חוות הדעת שנתת: נקודות לשימור ולשיפור. אפשר להשאיר ריק.">
          <textarea rows={3} value={f.mgmtNotes} onChange={(e) => set({ mgmtNotes: e.target.value })} />
        </Field>
        <Field label="סיכום" help="ההחלטות שהתקבלו והציפיות ממנו להמשך. זה גם מה שמופיע בשיחות קודמות.">
          <textarea rows={3} value={f.summary} onChange={(e) => set({ summary: e.target.value })} />
        </Field>
        <label className="inline"><input type="checkbox" checked={minOn} onChange={(e) => setMinOn(e.target.checked)} /><span>היה עדכון במינימום</span></label>
        {minOn && (
          <Field label="מה השתנה במינימום" help="בקצרה, למשל: מינימום טיקטים ירד ל-20 לשבועיים.">
            <input value={f.minChange} onChange={(e) => set({ minChange: e.target.value })} />
          </Field>
        )}
        <Field label="נושא לטיפול ומעקב" help="משהו שעלה ודורש טיפול. הוא יופיע במעקב הסבב עד שמסמנים שטופל. לא נשלח לחדר. אפשר להשאיר ריק.">
          <input value={f.followUp} onChange={(e) => set({ followUp: e.target.value })} />
        </Field>
        <Field label="עוד חברי הנהלה שנכחו" help="לא חובה. תיוגים או מזהי דיסקורד, מופרדים ברווח.">
          <input dir="ltr" maxLength={1000} autoComplete="off" value={f.attendees} onChange={(e) => set({ attendees: e.target.value })} />
        </Field>
        <div className="copy-preview">
          <span className="hint">כך זה יישלח לחדר האישי:</span>
          <DiscordPreview text={talkSummaryText(member.niceName, room)} />
        </div>
        <label className="inline">
          <input type="checkbox" checked={send} disabled={hasRoom === false} onChange={(e) => update({ sendToRoom: e.target.checked })} />
          <span>{hasRoom === false ? "אין לו חדר אישי במערכת. הסיכום יוצג להעתקה" : `לשלוח את הסיכום לחדר האישי של ${member.niceName}`}</span>
        </label>
        <div className="btns">
          <button type="submit" className="btn tr-submit">{send ? "התפקדות ושליחה לחדר" : "רישום השיחה"}</button>
          <button type="button" className="btn" onClick={() => go("reading")}>חזרה לשיחה</button>
        </div>
        {error && <p className="tr-err" role="alert">{error}</p>}
      </form>
    </section>
  );
}

// ---------- מעקב הסבב ----------

const DRAG = "application/x-ng-talk-member";

function Tracking({ p }: { p: Progress }) {
  const act = useAction();
  const me = useContext(MeContext)?.user.discordId;
  const [onlyLeft, setOnlyLeft] = useState(false);
  const [close, setClose] = useState(false);
  const [moving, setMoving] = useState<Member | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const open = !p.round.closedAt;
  // העברה באמצע סבב: רק מנהל סבבים, ולא בחלוקה כללית (שם כולם רואים את כולם)
  const mgmt = p.mgmt ?? [];
  // בלי רשימה מהשרת (שרת שעוד לא עודכן): אין העברה, רק תצוגה
  const canMove = p.canManage && open && p.round.mode !== "GENERAL" && mgmt.length > 0;
  const groups = useMemo(() => {
    const out = new Map<string, Member[]>();
    for (const m of p.members) if (!onlyLeft || !m.talk) out.set(m.bucket, [...(out.get(m.bucket) ?? []), m]);
    return out;
  }, [p.members, onlyLeft]);
  const bucketName = (key: string) => {
    const b = p.buckets.find((x) => x.key === key);
    if (b) return bucketLabel(b, p.names);
    const g = p.round.groups.find((x) => `g:${x.id}` === key);
    return g?.name ?? (key.startsWith("i:") ? peopleOf(p.names, key.slice(2).split("+")) : "כל הצוות");
  };
  /** האחראים של טור: של הקבוצה, או מי שבשם הטור */
  const bucketIds = (key: string) =>
    p.round.groups.find((x) => `g:${x.id}` === key)?.interviewerIds ?? p.buckets.find((x) => x.key === key)?.interviewerIds ?? (key.startsWith("i:") ? key.slice(2).split("+") : []);
  const transfer = (m: Member, ids: string[]) => act(
    () => post(`/mgmt-log/rounds/${p.round.id}/transfer`, { staffDiscordId: m.discordId, interviewerIds: ids }),
    ids.length ? `${m.niceName} עבר לאחריות ${peopleOf(p.names, ids)}` : `${m.niceName} חזר לקבוצה של הדרגה`,
  );
  const movable = (m: Member) => canMove && !m.talk;
  /** מקום שאפשר לגרור אליו חבר צוות: טור של קבוצה או אחראי, או שם של חבר הנהלה */
  const dropZone = (key: string, ids: string[]) => (canMove ? {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setOver(key);
    },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === key ? null : o)); },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(null);
      const m = p.members.find((x) => x.discordId === e.dataTransfer.getData(DRAG));
      if (m && !sameIds(m.interviewerIds, ids)) void transfer(m, ids);
    },
  } : {});
  return (
    <>
      <div className="btns mt">
        <button type="button" className="btn small" aria-pressed={onlyLeft} onClick={() => setOnlyLeft(!onlyLeft)}>רק מי שלא דיבר</button>
        {p.canManage && open && <button type="button" className="btn small" onClick={() => setClose(true)}>סגירת הסבב</button>}
      </div>
      {canMove && (
        <Card className="mt" title="🔀 העברה לחבר הנהלה אחר"
          desc={`גוררים חבר צוות לטבלה אחרת, או לשם של חבר הנהלה כאן (גם למי שעוד אין לו אף אחד). אפשר גם בכפתור "העברה" ליד כל אחד.`}>
          <div className="talk-targets">
            {mgmt.map((x) => (
              <div key={x.discordId} className={`talk-target${over === `t:${x.discordId}` ? " talk-drop-over" : ""}`} {...dropZone(`t:${x.discordId}`, [x.discordId])}>
                {x.name}
              </div>
            ))}
          </div>
        </Card>
      )}
      {[...groups].map(([key, rows]) => (
        <div key={key} className={`talk-drop${over === key ? " talk-drop-over" : ""}`} {...dropZone(key, bucketIds(key))}>
          <Card className="mt" title={bucketName(key)}>
            <ul className="rows">
              {rows.map((m) => (
                <li key={m.discordId} className={`row${movable(m) ? " talk-drag" : ""}`} draggable={movable(m)}
                  title={movable(m) ? "אפשר לגרור לטבלה אחרת" : undefined}
                  onDragStart={movable(m) ? (e) => { e.dataTransfer.setData(DRAG, m.discordId); e.dataTransfer.effectAllowed = "move"; } : undefined}>
                  <div className="grow">
                    <div className="title">{m.talk ? "✓ " : ""}{m.niceName} <RankBadge m={m} /></div>
                    <div className="meta">
                      {m.talk ? `שיחה #${m.talk.number} · ${nameOf(p.names, m.talk.by)} · ${day(m.talk.createdAt)}` : m.onLeave ? "בהיעדרות, לא נספר" : "עוד לא דיבר"}
                      {p.canManage && !m.talk && m.interviewerIds.length > 0 && ` · אחראי: ${peopleOf(p.names, m.interviewerIds)}`}
                      {m.manual && p.round.mode === "RANKS" && " · שיוך ידני"}
                    </div>
                    {m.claim && <div className="meta talk-claim">{claimLine(m.claim, p.names, me)}</div>}
                    {m.talk?.followUp && <div className="meta">{m.talk.followUpDoneAt ? "✓ טופל: " : "📌 למעקב: "}{m.talk.followUp}</div>}
                  </div>
                  <div className="btns">
                    {m.claim && p.canManage && open && (
                      <button type="button" className="btn small" title="למשל כששיחה נתקעה או ננטשה"
                        onClick={() => void act(() => post(claimUrl(p.round.id, m.discordId, "release"), {}), `${m.niceName} שוחרר`)}>שחרור</button>
                    )}
                    {movable(m) && <button type="button" className="btn small" onClick={() => setMoving(m)}>העברה</button>}
                    {m.talk?.followUp && !m.talk.followUpDoneAt && (
                      <button type="button" className="btn small" onClick={() => void act(() => post(`/mgmt-log/talks/${m.talk!.id}/follow-up-done`), "סומן שטופל")}>טופל</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ))}
      {!groups.size && <Card className="mt"><Empty>{onlyLeft ? "כולם כבר דיברו." : "אין לך חברי צוות בסבב הזה."}</Empty></Card>}
      <Modal open={!!moving} title={moving ? `העברה של ${moving.niceName}` : "העברה"} onClose={() => setMoving(null)}>
        {moving && <TransferForm key={moving.discordId} p={p} m={moving} onSave={async (ids) => { if (await transfer(moving, ids)) setMoving(null); }} />}
      </Modal>
      <ConfirmDialog open={close} title="סגירת הסבב" confirm="סגירה"
        body={<p>אחרי הסגירה אי אפשר לרשום עוד שיחות בסבב הזה או לשנות אותו. השיחות שנרשמו נשמרות.</p>}
        onClose={() => setClose(false)}
        onConfirm={() => act(() => post(`/mgmt-log/rounds/${p.round.id}/close`), "הסבב נסגר")} />
    </>
  );
}

/** חלון ההעברה: מסמנים אחראי אחד או יותר. אפשר להחליף, או להוסיף עוד אחד בלי להוריד את הקיים */
function TransferForm({ p, m, onSave }: { p: Progress; m: Member; onSave: (ids: string[]) => Promise<void> }) {
  const [ids, setIds] = useState<string[]>(m.interviewerIds);
  const hasGroup = p.round.mode === "RANKS" && p.round.groups.some((g) => g.rankKeys.includes(m.rankKey));
  return (
    <form className="tr-form" onSubmit={(e) => { e.preventDefault(); if (ids.length) void onSave(ids); }}>
      <p className="hint">
        {m.interviewerIds.length ? `עכשיו באחריות: ${peopleOf(p.names, m.interviewerIds)}.` : "עוד אין לו אחראי."}{" "}
        כל מי שמסומן רואה אותו ויכול לעשות איתו את השיחה. מי שמתחיל ראשון תופס אותו, והשאר לא יכולים במקביל.
      </p>
      {m.claim && <p className="hint talk-claim">{claimLine(m.claim, p.names)}. אפשר להעביר רק אם מי שבשיחה איתו נשאר מסומן.</p>}
      <PeoplePicker options={p.mgmt ?? []} names={p.names} value={ids} onChange={setIds} label={`האחראים של ${m.niceName}`} />
      <div className="btns mt">
        <button className="btn primary" disabled={!ids.length || sameIds(ids, m.interviewerIds)}>שמירה</button>
        {hasGroup && m.manual && (
          <button type="button" className="btn" title="מבטל את השיוך הידני" onClick={() => void onSave([])}>חזרה לקבוצה של הדרגה</button>
        )}
      </div>
    </form>
  );
}

/** בחירת אחראים מרשימת ההנהלה, בתיבות סימון. מי שכבר נבחר ולא ברשימה נשאר, ואפשר להוריד אותו */
function PeoplePicker({ options, names, value, onChange, label }: {
  options: Person[]; names?: Record<string, string>; value: string[]; onChange: (ids: string[]) => void; label: string;
}) {
  const extra = value.filter((id) => !options.some((o) => o.discordId === id)).map((id) => ({ discordId: id, name: `${names?.[id] ?? id} (לא ברשימת ההנהלה)` }));
  return (
    <div className="talk-people" role="group" aria-label={label}>
      {[...options, ...extra].map((o) => (
        <label key={o.discordId} className="inline talk-person">
          <input type="checkbox" checked={value.includes(o.discordId)}
            onChange={(e) => onChange(e.target.checked ? [...value, o.discordId] : value.filter((x) => x !== o.discordId))} />
          <span>{o.name}</span>
        </label>
      ))}
      {!options.length && !extra.length && <span className="hint">אין חברי הנהלה ברשימה.</span>}
    </div>
  );
}

// ---------- עריכת המדריך ----------

function GuideEditor({ guide }: { guide: Guide }) {
  return (
    <>
      <Card className="mt" tone="gold" title={guide.title} desc="הטקסט שמוקרא בשיחה. (שם) מוחלף בשם של חבר הצוות.">
        <GuideForm guide={guide} />
      </Card>
      {guide.chapters.map((c, i) => <ChapterCard key={c.id} c={c} edit first={i === 0} last={i === guide.chapters.length - 1} />)}
      {!guide.chapters.length && <Card className="mt"><Empty>אין עדיין פרקים במדריך השיחה.</Empty></Card>}
      <NewChapter rankKey={guide.rankKey} />
      <HiddenChapters rankKey={guide.rankKey} />
    </>
  );
}

// ---------- ניהול סבבים ----------

interface Options { ranks: { key: string; displayName: string }[]; staff: { discordId: string; niceName: string; rankKey: string }[]; mgmt: Person[] }
interface FullRound extends Round {
  groups: { name: string; rankKeys: string[]; interviewerIds: string[]; room: string }[];
  assignments: (Partial<AssignmentDraft> & { staffDiscordId: string; interviewerId?: string; secondInterviewerId?: string | null })[];
  names: Record<string, string>;
}
/** שיוך ידני: אחראי אחד או יותר מההנהלה */
interface AssignmentDraft { staffDiscordId: string; interviewerIds: string[] }
interface GroupDraft { name: string; rankKeys: string[]; interviewerIds: string[]; room: string }
interface Draft { title: string; startsAt: string; dueAt: string; mode: Mode; groups: GroupDraft[]; assignments: AssignmentDraft[] }

/** קבוצות ברירת המחדל, כמו בהודעה של ההנהלה */
const defaultGroups = (): GroupDraft[] => [
  { name: "אדמינים וסניור אדמינים", rankKeys: ["senior_admin", "admin"], interviewerIds: [], room: "Staff Voice 1" },
  { name: "מודרייטורים", rankKeys: ["moderator"], interviewerIds: [], room: "Staff Voice 2" },
  { name: "הלפרים", rankKeys: ["helper"], interviewerIds: [], room: "Staff Voice 3" },
];
const emptyDraft = (): Draft => ({ title: "שיחות אישיות לצוות", startsAt: "", dueAt: "", mode: "RANKS", groups: defaultGroups(), assignments: [] });
/** תאריך ושעה מקומיים לשדה datetime-local, ובחזרה */
const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);

function ManageRounds({ rounds, isOwner, onSaved }: { rounds: Round[]; isOwner: boolean; onSaved: (id: string) => void }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const open = rounds.filter((r) => !r.closedAt);
  return (
    <>
      <Card className="mt" title="סבבי שיחות" actions={editing === null && <button type="button" className="btn small primary" onClick={() => setEditing("new")}>סבב חדש</button>}>
        {rounds.length ? (
          <ul className="rows">
            {rounds.map((r) => (
              <li key={r.id} className="row">
                <div className="grow">
                  <div className="title">#{r.number} · {r.title}</div>
                  <div className="meta">חלוקה {MODE_LABEL[r.mode]}{r.dueAt ? ` · עד ${day(r.dueAt)}` : ""}{r.closedAt ? ` · נסגר ${day(r.closedAt)}` : ""}</div>
                </div>
                {!r.closedAt && editing === null && <button type="button" className="btn small" onClick={() => setEditing(r.id)}>עריכה</button>}
              </li>
            ))}
          </ul>
        ) : <Empty>עוד אין סבבים.</Empty>}
        {open.length > 1 && <p className="hint">יש יותר מסבב פתוח אחד. בעמוד השיחות מוצג הסבב הפתוח החדש ביותר, ואפשר לבחור אחר למעלה.</p>}
      </Card>
      {editing && <RoundForm id={editing === "new" ? null : editing} onDone={(id) => { setEditing(null); if (id) onSaved(id); }} />}
      {isOwner && <TalkManagers />}
    </>
  );
}

function RoundForm({ id, onDone }: { id: string | null; onDone: (id: string | null) => void }) {
  const opts = useQuery({ queryKey: ["talk-round-options"], queryFn: () => api<Options>("/mgmt-log/round-options") });
  const full = useQuery({ queryKey: ["talk-round", id], queryFn: () => api<FullRound>(`/mgmt-log/rounds/${id}`), enabled: !!id });
  const [draft, setDraft] = useState<Draft | null>(id ? null : emptyDraft());
  const act = useAction();
  useEffect(() => {
    const r = full.data;
    if (!r || draft) return;
    setDraft({
      title: r.title, startsAt: toLocal(r.startsAt), dueAt: toLocal(r.dueAt), mode: r.mode,
      groups: r.groups.length ? r.groups.map(({ name, rankKeys, interviewerIds, room }) => ({ name, rankKeys, interviewerIds, room })) : defaultGroups(),
      // שרת ישן מחזיר אחראי + אחראי שני במקום רשימה
      assignments: r.assignments.map((a) => ({ staffDiscordId: a.staffDiscordId, interviewerIds: a.interviewerIds ?? [a.interviewerId, a.secondInterviewerId].filter((x): x is string => !!x) })),
    });
  }, [full.data, draft]);
  const o = opts.data;
  if (!draft || !o) return <Card className="mt" desc={opts.isLoading || full.isLoading ? "טוען..." : errText(opts.error ?? full.error)} />;
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const setGroup = (i: number, patch: Partial<GroupDraft>) => set({ groups: draft.groups.map((g, j) => (j === i ? { ...g, ...patch } : g)) });
  const setAssignment = (i: number, patch: Partial<AssignmentDraft>) => set({ assignments: draft.assignments.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const save = async () => {
    const payload = {
      title: draft.title, startsAt: fromLocal(draft.startsAt), dueAt: fromLocal(draft.dueAt), mode: draft.mode,
      groups: draft.mode === "RANKS" ? draft.groups : [],
      assignments: draft.mode === "GENERAL" ? [] : draft.assignments.filter((a) => a.staffDiscordId && a.interviewerIds.length),
    };
    let saved: string | null = null;
    const ok = await act(async () => {
      saved = (await post<{ id: string }>(id ? `/mgmt-log/rounds/${id}` : "/mgmt-log/rounds", payload)).id;
    }, id ? "הסבב עודכן" : "הסבב נפתח");
    if (ok) onDone(saved);
  };
  const names = full.data?.names;
  return (
    <Card className="mt" tone="gold" title={id ? "עריכת סבב" : "סבב חדש"}>
      <form className="tr-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="כותרת" help="מופיעה בעמוד, ובהתפקדות של כל שיחה כנושא השיחה.">
          <input required maxLength={120} value={draft.title} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <div className="inline">
          <Field label="מתחילים" help="לא חובה. רק להצגה.">
            <input type="datetime-local" value={draft.startsAt} onChange={(e) => set({ startsAt: e.target.value })} />
          </Field>
          <Field label="דדליין" help="עד מתי לסיים את כל השיחות. לא חובה.">
            <input type="datetime-local" value={draft.dueAt} onChange={(e) => set({ dueAt: e.target.value })} />
          </Field>
        </div>
        <div className="tr-choices" role="radiogroup" aria-label="שיטת החלוקה">
          {(["RANKS", "MANUAL", "GENERAL"] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={draft.mode === m} className="tr-choice" onClick={() => set({ mode: m })}>
              <span className="tr-choice-icon" aria-hidden="true">{m === "RANKS" ? "🎖️" : m === "MANUAL" ? "✍️" : "👥"}</span>
              <span>
                <strong>חלוקה {MODE_LABEL[m]}</strong>
                <small>{m === "RANKS" ? "כל קבוצת דרגות מקבלת אחראים. אפשר לשייך גם אנשים מסוימים לאחראי אחר" : m === "MANUAL" ? "משייכים רק חלק מהצוות, כל אחד לאחראי אחד או יותר מההנהלה" : "כל ההנהלה רואה את כל הצוות"}</small>
              </span>
            </button>
          ))}
        </div>

        {draft.mode === "RANKS" && draft.groups.map((g, i) => (
          <fieldset key={i} className="card mt">
            <legend>קבוצה {i + 1}</legend>
            <div className="inline">
              <Field label="שם הקבוצה" help="למשל: מודרייטורים."><input required maxLength={60} value={g.name} onChange={(e) => setGroup(i, { name: e.target.value })} /></Field>
              <Field label="חדר המתנה" help="למשל: Staff Voice 2. לא חובה."><input maxLength={80} value={g.room} onChange={(e) => setGroup(i, { room: e.target.value })} /></Field>
            </div>
            <div className="btns" role="group" aria-label="דרגות בקבוצה">
              {o.ranks.map((r) => (
                <label key={r.key} className="inline">
                  <input type="checkbox" checked={g.rankKeys.includes(r.key)}
                    onChange={(e) => setGroup(i, { rankKeys: e.target.checked ? [...g.rankKeys, r.key] : g.rankKeys.filter((k) => k !== r.key) })} />
                  <span>{r.displayName}</span>
                </label>
              ))}
            </div>
            <Field label="אחראים" help="אפשר לסמן כמה חברי הנהלה. כולם רואים את כל הדרגות בקבוצה, ומי שמתחיל שיחה ראשון תופס את חבר הצוות.">
              <PeoplePicker options={o.mgmt} names={names} value={g.interviewerIds} onChange={(ids) => setGroup(i, { interviewerIds: ids })} label={`האחראים של ${g.name || `קבוצה ${i + 1}`}`} />
            </Field>
            <div className="btns"><button type="button" className="btn small" onClick={() => set({ groups: draft.groups.filter((_, j) => j !== i) })}>הסרת הקבוצה</button></div>
          </fieldset>
        ))}
        {draft.mode === "RANKS" && <div className="btns"><button type="button" className="btn small" onClick={() => set({ groups: [...draft.groups, { name: "", rankKeys: [], interviewerIds: [], room: "" }] })}>הוספת קבוצה</button></div>}

        {draft.mode !== "GENERAL" && (
          <fieldset className="card mt">
            <legend>{draft.mode === "MANUAL" ? "השיוך" : "שיוך ידני (גובר על הקבוצה)"}</legend>
            {draft.assignments.map((a, i) => (
              <div key={i} className="inline">
                <label className="lbl">חבר צוות
                  <select value={a.staffDiscordId} onChange={(e) => setAssignment(i, { staffDiscordId: e.target.value })}>
                    <option value="">בחר חבר צוות</option>
                    {o.staff.map((s) => <option key={s.discordId} value={s.discordId}>{s.niceName}</option>)}
                  </select>
                </label>
                <div className="grow">
                  <span className="lbl">אחראים</span>
                  <PeoplePicker options={o.mgmt} names={names} value={a.interviewerIds} onChange={(ids) => setAssignment(i, { interviewerIds: ids })} label="האחראים בשיוך" />
                </div>
                <div className="btns" style={{ alignSelf: "end" }}>
                  <button type="button" className="btn small" aria-label="הסרת השיוך" onClick={() => set({ assignments: draft.assignments.filter((_, j) => j !== i) })}>✕</button>
                </div>
              </div>
            ))}
            <div className="btns"><button type="button" className="btn small" onClick={() => set({ assignments: [...draft.assignments, { staffDiscordId: "", interviewerIds: [] }] })}>הוספת שיוך</button></div>
          </fieldset>
        )}

        <div className="btns mt">
          <button className="btn primary">{id ? "שמירת הסבב" : "פתיחת הסבב"}</button>
          <button type="button" className="btn" onClick={() => onDone(null)}>ביטול</button>
        </div>
      </form>
    </Card>
  );
}

/** הרשאת ניהול סבבים: רק הבעלים רואים ומשנים */
function TalkManagers() {
  const [grantId, setGrantId] = useState("");
  const q = useQuery({ queryKey: ["talk-managers"], queryFn: () => api<{ discordId: string; name: string; topRoleName: string | null; talksManager: boolean }[]>("/mgmt-log/talk-managers") });
  const act = useAction();
  return (
    <Card className="mt" title="🔐 מי מנהל סבבים" desc="מי שמסומן יכול לפתוח סבב, לחלק את הצוות, לראות את כל השיחות ולסגור סבב. הבעלים תמיד יכולים.">
      {q.data?.length ? (
        <ul className="rows">
          {q.data.map((m) => (
            <li key={m.discordId} className="row">
              <label className="inline grow">
                <input type="checkbox" checked={m.talksManager}
                  onChange={(e) => void act(() => post(`/mgmt-log/talk-managers/${m.discordId}`, { on: e.target.checked }), e.target.checked ? `${m.name} מנהל סבבים` : `ההרשאה של ${m.name} הוסרה`)} />
                <span>{m.name}{m.topRoleName && <span className="hint"> · {m.topRoleName}</span>}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : <Empty>{q.isLoading ? "טוען..." : "אין חברי הנהלה פעילים."}</Empty>}
      <form className="inline mt" onSubmit={(e) => {
        e.preventDefault();
        void act(async () => {
          const r = await post<{ name: string }>(`/mgmt-log/talk-managers/${grantId}`, { on: true });
          setGrantId("");
          return r;
        }, "ההרשאה ניתנה. הוא מסומן ברשימה");
      }}>
        <label className="lbl">מתן הרשאה לפי מזהה דיסקורד
          <input dir="ltr" inputMode="numeric" pattern="\d{17,20}" maxLength={20} required autoComplete="off" placeholder="מזהה דיסקורד של חבר הנהלה"
            value={grantId} onChange={(e) => setGrantId(e.target.value.trim())} />
        </label>
        <div className="btns" style={{ alignSelf: "end" }}><button className="btn primary small">מתן הרשאה</button></div>
      </form>
      <p className="hint">אפשר לתת רק לחבר הנהלה פעיל, כלומר למי שמופיע ברשימה למעלה.</p>
    </Card>
  );
}

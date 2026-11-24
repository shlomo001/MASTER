import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, post } from "../../lib/api";
import { answerToDiscord, parseAnswer, parseInline, tableToDiscord, type AnswerBlock, type Inline } from "../../lib/answer";
import { Card, errText, PageHead, Tag, useToast } from "../../ui";

/**
 * עוזר ה-AI: שואלים בעברית על הנתונים, והוא עונה מהמסד. הוא רק קורא, ואף פעם לא משנה כלום.
 * כל אחד רואה רק את מי שבדרגה נמוכה ממנו (נאכף במסד, לא כאן).
 * התשובה נבנית ברקע בשרת, והעמוד שואל מה התקדם, כדי שתשובה ארוכה תעבור גם בטלפון ודרך Netlify.
 */
interface Status {
  available: boolean; problem: string | null; model: string; modelLabel: string; sees: string;
  today: number; dailyPerUser: number; budgetLeft: boolean;
  spend: { usd: number; questions: number; monthlyUsd: number } | null;
}
interface Step { purpose: string; sql: string; rows?: number; truncated?: boolean; error?: string }
interface JobState { version: number; text: string; steps: Step[]; done: boolean; error: string | null; note: string | null; costUsd: number }
interface Turn { question: string; jobId?: string; state: JobState | null; sendError?: string }

const SAVED = "ng-assistant-turns";
const EXAMPLES = [
  "כמה זמן כל אחד בצוות? מהוותיק לחדש",
  "מי לא עבר את המינימום בשבועיים האחרונים?",
  "מי זכאי לקידום עכשיו, ומי קרוב?",
  "כמה אזהרות ניתנו החודש, ומי נתן הכי הרבה?",
  "מי בהיעדרות עכשיו, ועד מתי?",
  "מי לא עבר מינימום 3 שבועות ברצף?",
];

const loadTurns = (): Turn[] => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SAVED) ?? "[]") as Turn[];
    // שאלה שלא הספיקה להישלח לפני שהעמוד נסגר
    return saved.map((t) => (t.jobId || t.state?.done || t.sendError ? t : { ...t, sendError: "השאלה לא נשלחה. אפשר לשאול שוב." }));
  } catch { return []; }
};

export function AssistantPage() {
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => api<Status>("/admin/ai/status") });
  const [turns, setTurns] = useState<Turn[]>(loadTurns);
  const [input, setInput] = useState("");
  const alive = useRef(true);
  const following = useRef(new Set<string>());
  const end = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();
  const busy = turns.some((t) => !t.sendError && !t.state?.done);

  useEffect(() => { try { sessionStorage.setItem(SAVED, JSON.stringify(turns.slice(-20))); } catch { /* בלי אחסון: לא נורא */ } }, [turns]);
  useEffect(() => () => { alive.current = false; }, []);

  const update = (index: number, patch: Partial<Turn>) => setTurns((ts) => ts.map((t, i) => (i === index ? { ...t, ...patch } : t)));

  async function follow(index: number, id: string) {
    if (following.current.has(id)) return;
    following.current.add(id);
    let v = -1;
    let fails = 0;
    try {
      while (alive.current) {
        try {
          const s = await api<JobState>(`/admin/ai/jobs/${id}?v=${v}`);
          fails = 0;
          update(index, { state: s });
          v = s.version;
          if (s.done) return;
        } catch (e) {
          if (e instanceof ApiError && e.status === 404) { update(index, { sendError: e.message }); return; }
          if (++fails > 5) { update(index, { sendError: "החיבור לשרת נקטע. אפשר לשאול שוב." }); return; }
          await new Promise((r) => setTimeout(r, 1_500));
        }
      }
    } finally {
      following.current.delete(id);
      void qc.invalidateQueries({ queryKey: ["ai-status"] });
    }
  }

  // חזרה לעמוד באמצע תשובה: ממשיכים לעקוב (רק בטעינה הראשונה)
  useEffect(() => {
    turns.forEach((t, i) => { if (t.jobId && !t.state?.done && !t.sendError) void follow(i, t.jobId); });
  }, []);

  async function ask(raw: string) {
    const question = raw.trim();
    if (!question || busy) return;
    const history = turns.filter((t) => t.state?.done && !t.state.error && t.state.text.trim())
      .slice(-6).map((t) => ({ question: t.question.slice(0, 1_000), answer: t.state!.text.slice(0, 8_000) }));
    const index = turns.length;
    setTurns((ts) => [...ts, { question, state: null }]);
    setInput("");
    setTimeout(() => end.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 50);
    try {
      const { id } = await post<{ id: string }>("/admin/ai/ask", { question, history });
      update(index, { jobId: id });
      await follow(index, id);
    } catch (e) {
      update(index, { sendError: errText(e) });
      void qc.invalidateQueries({ queryKey: ["ai-status"] });
    }
  }

  const s = status.data;
  return (
    <>
      <PageHead title="עוזר AI" sub="שואלים בעברית על הנתונים במערכת, והעוזר עונה מהמסד. הוא רק קורא, ואף פעם לא משנה כלום." />
      {s && (
        <Card tone={s.available ? "info" : "warning"}>
          <div className="flags">
            <Tag tone="info">👁️ רואה: {s.sees}</Tag>
            <Tag tone={s.today >= s.dailyPerUser ? "danger" : "neutral"}>היום: {s.today} מתוך {s.dailyPerUser} שאלות</Tag>
            {s.spend && <Tag tone={s.budgetLeft ? "neutral" : "danger"}>החודש: ${s.spend.usd.toFixed(2)} מתוך ${s.spend.monthlyUsd} ({s.spend.questions} שאלות)</Tag>}
            {s.spend && <Tag>{s.modelLabel}</Tag>}
          </div>
          {!s.available && <p className="error-text mt">העוזר לא זמין: {s.problem}</p>}
          {s.available && !s.budgetLeft && <p className="error-text mt">התקציב החודשי נגמר. הוא יתחדש ב-1 לחודש.</p>}
        </Card>
      )}
      {status.error && <Card className="mt" desc={errText(status.error)} />}

      {!turns.length && (
        <Card className="mt" title="דוגמאות" desc="אפשר לשאול כל דבר על הצוות: ותק, פעילות, אזהרות, היעדרויות, קידומים, צפיות בסיטים ועוד.">
          <div className="chips">
            {EXAMPLES.map((q) => <button key={q} type="button" className="chip" disabled={busy || !s?.available} onClick={() => void ask(q)}>{q}</button>)}
          </div>
        </Card>
      )}

      <div className="ai-turns">
        {turns.map((t, i) => <TurnView key={i} t={t} showCost={!!s?.spend} onStop={() => t.jobId && void post(`/admin/ai/jobs/${t.jobId}/cancel`).catch(() => undefined)} />)}
        <div ref={end} />
      </div>

      <Card className="mt ai-composer">
        <form className="form" onSubmit={(e) => { e.preventDefault(); void ask(input); }}>
          <label className="lbl">השאלה
            <textarea value={input} maxLength={1_000} rows={3} placeholder="למשל: כמה זמן orin בצוות, ומה הייתה הפעילות שלו בחודש האחרון?"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(input); } }} />
          </label>
          <div className="btns">
            <button className="btn primary" disabled={busy || !input.trim() || !s?.available}>{busy ? "עונה..." : "שליחה"}</button>
            {turns.length > 0 && <button type="button" className="btn small" disabled={busy} onClick={() => setTurns([])}>שיחה חדשה</button>}
            <span className="hint">Enter לשליחה, Shift+Enter לשורה חדשה. שאלת המשך זוכרת את השאלות הקודמות בשיחה.</span>
          </div>
        </form>
      </Card>
    </>
  );
}

function TurnView({ t, showCost, onStop }: { t: Turn; showCost: boolean; onStop: () => void }) {
  const toast = useToast();
  const st = t.state;
  const running = !t.sendError && !st?.done;
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); toast("success", `${what} הועתק. מדביקים בדיסקורד.`); }
    catch { toast("danger", "לא הצלחתי להעתיק. אפשר לסמן את הטקסט ולהעתיק ידנית."); }
  };
  const lastStep = st?.steps.at(-1);
  return (
    <div className="ai-turn">
      <div className="ai-q" dir="auto">{t.question}</div>
      <Card className="ai-a">
        {t.sendError && <p className="error-text">{t.sendError}</p>}
        {st?.text ? <AnswerView text={st.text} onCopyTable={(txt) => void copy(txt, "הטבלה")} /> : running && (
          <p className="hint" role="status">{lastStep ? `🔎 ${lastStep.purpose || "בודק בנתונים"}...` : "חושב..."}</p>
        )}
        {running && st?.text && lastStep && !lastStep.rows && !lastStep.error && <p className="hint mt" role="status">🔎 {lastStep.purpose || "בודק בנתונים"}...</p>}
        {st?.note && <p className="hint mt" style={{ color: "var(--warning)" }}>{st.note}</p>}
        {st?.error && <p className="error-text mt">{st.error}</p>}
        <div className="btns mt">
          {running && <button type="button" className="btn small" onClick={onStop}>עצירה</button>}
          {st?.done && st.text && <button type="button" className="btn small" onClick={() => void copy(answerToDiscord(st.text), "התשובה")}>העתקה לדיסקורד</button>}
          {st?.done && showCost && st.costUsd > 0 && <span className="hint">עלות: ${st.costUsd.toFixed(3)}</span>}
        </div>
        {!!st?.steps.length && (
          <details className="ai-how mt">
            <summary>איך הגעתי לזה ({st.steps.length} {st.steps.length === 1 ? "שאילתה" : "שאילתות"})</summary>
            {st.steps.map((x, i) => (
              <div key={i} className="ai-step">
                <div>{x.purpose || "שאילתה"} <span className="hint">{x.error ? "· נחסמה או נכשלה, ותוקנה" : x.rows !== undefined ? `· ${x.rows}${x.truncated ? "+" : ""} שורות` : "· רצה..."}</span></div>
                <pre dir="ltr" className="ai-sql">{x.sql}</pre>
                {x.error && <p className="hint" dir="ltr">{x.error}</p>}
              </div>
            ))}
          </details>
        )}
      </Card>
    </div>
  );
}

function AnswerView({ text, onCopyTable }: { text: string; onCopyTable: (discordText: string) => void }) {
  const blocks = useMemo(() => parseAnswer(text), [text]);
  // רשימות: פריטים רצופים באותה רשימה
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[] } | null = null;
  const flush = () => {
    if (!list) return;
    out.push(list.ordered ? <ol key={out.length}>{list.items}</ol> : <ul key={out.length}>{list.items}</ul>);
    list = null;
  };
  blocks.forEach((b: AnswerBlock, i) => {
    if (b.kind === "li") {
      const ordered = !!b.num;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push(<li key={i}><Parts parts={b.parts} /></li>);
      return;
    }
    flush();
    if (b.kind === "h") out.push(<h3 key={i} className="ai-h"><Parts parts={b.parts} /></h3>);
    else if (b.kind === "p") out.push(<p key={i}><Parts parts={b.parts} /></p>);
    else if (b.kind === "table") out.push(
      <div key={i} className="ai-table-box">
        <div className="ai-scroll">
          <table className="ai-table">
            <thead><tr>{b.head.map((h, j) => <th key={j}><Parts parts={parseInline(h)} /></th>)}</tr></thead>
            <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} dir="auto"><Parts parts={parseInline(c)} /></td>)}</tr>)}</tbody>
          </table>
        </div>
        <button type="button" className="linklike hint" onClick={() => onCopyTable(tableToDiscord(b.head, b.rows))}>העתקת הטבלה לדיסקורד ({b.rows.length} שורות)</button>
      </div>,
    );
    else out.push(<div key={i} className="ai-gap" />);
  });
  flush();
  return <div className="ai-answer">{out}</div>;
}

const Parts = ({ parts }: { parts: Inline[] }) => (
  <>{parts.map((p, i) => <Fragment key={i}>{p.t === "b" ? <strong><bdi>{p.v}</bdi></strong> : p.t === "code" ? <code dir="ltr">{p.v}</code> : p.v}</Fragment>)}</>
);

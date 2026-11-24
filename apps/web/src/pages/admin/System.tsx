import { useQuery } from "@tanstack/react-query";
import { api, post } from "../../lib/api";
import { moment, relative } from "../../lib/format";
import type { Notice } from "../../lib/types";
import { Card, Empty, Field, PageHead, Tag, useAction, useCan } from "../../ui";
import { ReportCard } from "./WeeklyReport";

export interface Status {
  bot: { alive: boolean; instance: string | null; leaseUntil: string | null };
  queue: { pending: number; failed: { id: string; kind: string; error: string | null; createdAt: string }[] };
  logs: { waiting: number; lastPostedAt: string | null };
  /** עוזר ה-AI. חסר בשרת בגרסה ישנה */
  ai?: { configured: boolean; enabled: boolean; model: string; monthlyUsd: number; usd: number; questions: number };
}

const KIND: Record<string, string> = {
  sync_member: "סנכרון כינוי, רול וחדר", dm: "הודעה פרטית", alert: "התראה להנהלה", report: "דוח לערוץ",
  expel_member: "הסרה מהשרת", channel_decision: "החלטה על חדר", post_leave_request: "בקשת היעדרות לערוץ",
  refresh_leave_request: "עדכון כרטיס בקשה", import_message: "קליטת טבלה",
};

/** מצב המערכת: האם הבוט פועל, פעולות שממתינות או נכשלו, הדוח השבועי וסנכרון. */
export function SystemPage() {
  const status = useQuery({ queryKey: ["status"], queryFn: () => api<Status>("/admin/status"), refetchInterval: 15_000 });
  const report = useQuery({ queryKey: ["report"], queryFn: () => api<Notice>("/admin/report") });
  const act = useAction();
  const can = useCan()("maintenance");
  const s = status.data;
  return (
    <>
      <PageHead title="מצב המערכת" />
      <div className="grid-2">
        <Card tone={!s ? "neutral" : s.bot.alive ? "success" : "danger"} title={s ? (s.bot.alive ? "🟢 הבוט פועל" : "🔴 הבוט לא פועל") : "טוען..."}
          desc={s && !s.bot.alive ? "פעולות מהאתר נשמרות ויתבצעו כשהבוט יחזור לפעול." : undefined}>
          {s && (
            <div className="fields">
              <Field name="שרת">{s.bot.instance ?? "-"}</Field>
              <Field name="פעולות שממתינות לבוט"><span className="num">{s.queue.pending}</span></Field>
              <Field name="לוגים שממתינים לשליחה"><span className="num">{s.logs.waiting}</span></Field>
              <Field name="לוג אחרון נשלח">{s.logs.lastPostedAt ? relative(s.logs.lastPostedAt) : "-"}</Field>
            </div>
          )}
        </Card>
        <Card tone={s?.queue.failed.length ? "danger" : "success"} title="פעולות שנכשלו"
          desc="פעולה נוסה שוב במרווחים הולכים וגדלים, במשך כשעה. אם עדיין לא הצליחה, היא נעצרת ונשלחת לערוץ השגיאות. אפשר לנסות שוב מכאן.">
          {s?.queue.failed.length ? (
            <ul className="rows">
              {s.queue.failed.map((f) => (
                <li className="row" key={f.id}>
                  <div className="grow">
                    <div className="title">{KIND[f.kind] ?? f.kind} <Tag tone="danger">נכשל</Tag></div>
                    <div className="meta">{f.error ?? "-"} · {moment(f.createdAt)}</div>
                  </div>
                  {can && <button className="btn small" onClick={() => void act(() => post(`/admin/queue/${f.id}/retry`), "הפעולה תנוסה שוב בעוד כמה שניות.")}>נסה שוב</button>}
                </li>
              ))}
            </ul>
          ) : <Empty>אין פעולות שנכשלו.</Empty>}
        </Card>
      </div>

      {s?.ai && (
        <Card className="mt" tone={!s.ai.configured ? "neutral" : s.ai.usd >= s.ai.monthlyUsd ? "danger" : "info"} title="🤖 עוזר AI"
          desc={!s.ai.configured ? "לא מוגדר בשרת: חסרים ANTHROPIC_API_KEY או AI_DATABASE_URL ב-.env." : "התקרה מתאפסת ב-1 לחודש. ההגדרות (תקרה, מודל, מגבלה יומית) בעמוד ההגדרות."}>
          <div className="fields">
            <Field name="החודש">
              <span className="num">${s.ai.usd.toFixed(2)}</span> מתוך <span className="num">${s.ai.monthlyUsd}</span>
              <span className="bar-track" style={{ display: "block", marginTop: 6 }}>
                <span className={`bar-fill ${s.ai.usd >= s.ai.monthlyUsd * 0.8 ? "danger" : "success"}`} style={{ width: `${Math.min(100, s.ai.monthlyUsd ? (s.ai.usd / s.ai.monthlyUsd) * 100 : 100)}%` }} />
              </span>
            </Field>
            <Field name="שאלות החודש"><span className="num">{s.ai.questions}</span></Field>
            <Field name="מצב">{!s.ai.configured ? "לא מוגדר" : s.ai.enabled ? "פעיל" : "כבוי בהגדרות"}</Field>
            <Field name="מודל"><span dir="ltr">{s.ai.model}</span></Field>
          </div>
        </Card>
      )}

      {can && <Card className="mt" tone="gold" title="פעולות"
        desc="סנכרון מעדכן לכל חברי הצוות כינוי, רולים וחדר לפי המערכת. ייבוא של מי שכבר מחזיק רול דרגה ולא רשום נעשה ב-/sync בדיסקורד.">
        <div className="btns mt">
          <button className="btn" onClick={() => void act(() => post("/admin/sync"), "הסנכרון נשלח לבוט.")}>סנכרון כל הצוות</button>
          <button className="btn" onClick={() => void act(() => post("/admin/report/send"), "הדוח נשלח לערוץ הדוחות.")}>שליחת הדוח השבועי לדיסקורד</button>
        </div>
      </Card>}

      <div className="mt">{report.data && <ReportCard n={report.data} />}</div>
    </>
  );
}

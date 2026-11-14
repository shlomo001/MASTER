import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { day } from "../../lib/format";
import type { Notice, Waiting } from "../../lib/types";
import { Card, Empty, Field, PageHead, Tag, useStaff } from "../../ui";
import type { AbsencesData } from "./Absences";
import type { Status } from "./System";
import { ReportCard } from "./WeeklyReport";

/** "מה מחכה לך": מה דורש טיפול, ומה נגמר בשבוע הקרוב. כל שורה מקשרת לעמוד שלה */
function WaitingCard({ w }: { w: Waiting | undefined }) {
  if (!w) return <Card title="⏳ מה מחכה לך" desc="טוען..." />;
  const busy = w.talks.open + w.holdsEnding.length + w.warningsExpiring.length + w.promoEligible;
  return (
    <Card tone={w.talks.serious ? "danger" : busy ? "warning" : "success"} title="⏳ מה מחכה לך">
      <ul className="rows">
        <li className="row">
          <div className="grow">
            <Link className="title" to="/admin/talks">🗣️ ממתינים לשיחה: <span className="num">{w.talks.open}</span></Link>
            {w.talks.serious > 0 && <div className="meta">מתוכם חמורים: <span className="num">{w.talks.serious}</span></div>}
          </div>
        </li>
        <li className="row">
          <div className="grow">
            <Link className="title" to="/admin/rankholds">⏸️ עיכובי דרגה שנגמרים בשבוע הקרוב: <span className="num">{w.holdsEnding.length}</span></Link>
            {w.holdsEnding.slice(0, 5).map((h) => <div className="meta" key={h.number}><bdi>{h.niceName}</bdi> · {day(h.expiresAt)}</div>)}
          </div>
        </li>
        <li className="row">
          <div className="grow">
            <Link className="title" to="/admin/warnings">⚠️ אזהרות שיורדות בשבוע הקרוב: <span className="num">{w.warningsExpiring.length}</span></Link>
            {w.warningsExpiring.slice(0, 5).map((x) => <div className="meta" key={x.number}><bdi>{x.niceName}</bdi> · {x.typeLabel} · {day(x.expiresAt)}</div>)}
          </div>
        </li>
        <li className="row">
          <div className="grow">
            <Link className="title" to="/admin/promo">⬆️ זכאים לקידום: <span className="num">{w.promoEligible}</span></Link>
          </div>
        </li>
      </ul>
    </Card>
  );
}

/** סקירה להנהלה: מה דורש טיפול עכשיו, והדוח השבועי. מצב המערכת: רק לבעלים. */
export function Overview({ owner }: { owner: boolean }) {
  const staff = useStaff();
  const report = useQuery({ queryKey: ["report"], queryFn: () => api<Notice>("/admin/report") });
  const absences = useQuery({ queryKey: ["absences"], queryFn: () => api<AbsencesData>("/admin/absences") });
  const status = useQuery({ queryKey: ["status"], queryFn: () => api<Status>("/admin/status"), refetchInterval: 30_000, enabled: owner });
  const waiting = useQuery({ queryKey: ["waiting"], queryFn: () => api<Waiting>("/admin/waiting") });
  const pending = absences.data?.pending ?? [];
  return (
    <>
      <PageHead title="סקירה" sub={`${staff.data?.length ?? "…"} חברי צוות`} />
      <div className="grid-2">
        <Card tone={pending.length ? "warning" : "success"} title="📝 בקשות היעדרות שממתינות"
          actions={<Link className="btn small" to="/admin/absences">לכל ההיעדרויות</Link>}>
          {pending.length ? (
            <ul className="rows">
              {pending.slice(0, 5).map((r) => (
                <li className="row" key={r.id}>
                  <div className="grow">
                    <div className="title">#{r.number} · {r.niceName}</div>
                    <div className="meta">{day(r.fromDate)} עד {day(r.toDate)} · {r.reason}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : <Empty>אין בקשות שממתינות לאישור.</Empty>}
        </Card>
        <WaitingCard w={waiting.data} />
      </div>
      <div className={owner ? "mt" : undefined}>
        {owner && <Card tone={status.data?.bot.alive === false ? "danger" : "success"} title="🩺 מצב המערכת"
          actions={<Link className="btn small" to="/admin/system">פרטים</Link>}>
          {status.data ? (
            <div className="fields">
              <Field name="הבוט">{status.data.bot.alive ? "פועל" : "לא פועל"}</Field>
              <Field name="פעולות שממתינות לבוט"><span className="num">{status.data.queue.pending}</span></Field>
              <Field name="פעולות שנכשלו">{status.data.queue.failed.length ? <Tag tone="danger">{status.data.queue.failed.length}</Tag> : "אין"}</Field>
            </div>
          ) : <Empty>טוען...</Empty>}
        </Card>}
      </div>
      <div className="mt">
        {report.data ? <ReportCard n={report.data} /> : <Card title="📊 דוח שבועי" desc="טוען..." />}
      </div>
    </>
  );
}

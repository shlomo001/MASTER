import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { day } from "../../lib/format";
import type { Notice } from "../../lib/types";
import { Card, Empty, Field, NoticeCard, PageHead, Tag, useStaff } from "../../ui";
import type { AbsencesData } from "./Absences";
import type { Status } from "./System";

/** סקירה להנהלה: מה דורש טיפול עכשיו, והדוח השבועי. מצב המערכת: רק לבעלים. */
export function Overview({ owner }: { owner: boolean }) {
  const staff = useStaff();
  const report = useQuery({ queryKey: ["report"], queryFn: () => api<Notice>("/admin/report") });
  const absences = useQuery({ queryKey: ["absences"], queryFn: () => api<AbsencesData>("/admin/absences") });
  const status = useQuery({ queryKey: ["status"], queryFn: () => api<Status>("/admin/status"), refetchInterval: 30_000, enabled: owner });
  const names = Object.fromEntries((staff.data ?? []).map((m) => [m.discordId, m.niceName]));
  const pending = absences.data?.pending ?? [];
  return (
    <>
      <PageHead title="סקירה" sub={`${staff.data?.length ?? "…"} חברי צוות`} />
      <div className={owner ? "grid-2" : undefined}>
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
        {report.data ? <NoticeCard n={report.data} names={names} /> : <Card title="📊 דוח שבועי" desc="טוען..." />}
      </div>
    </>
  );
}

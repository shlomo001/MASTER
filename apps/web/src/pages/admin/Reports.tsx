import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { day } from "../../lib/format";
import type { Notice, ReportListItem, Stats } from "../../lib/types";
import { BarChart } from "../../charts";
import { Card, Empty, PageHead, useStaff } from "../../ui";
import { ReportCard } from "./WeeklyReport";

const short = (d: string) => new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" }).format(new Date(d));

/** מה קרה בכל שבוע (מיומן הפעולות), הפעילות של הצוות לאורך זמן, וארכיון הדוחות השבועיים */
export function ReportsPage() {
  const [weeks, setWeeks] = useState(12);
  const stats = useQuery({ queryKey: ["stats", weeks], queryFn: () => api<Stats>(`/admin/stats?weeks=${weeks}`) });
  const reports = useQuery({ queryKey: ["reports"], queryFn: () => api<ReportListItem[]>("/admin/reports") });
  const s = stats.data;
  const week = (key: keyof Stats["weeks"][number]) => (s?.weeks ?? []).map((w) => ({ label: `שבוע מ-${short(w.start)}`, value: w[key] as number }));
  const series = (xs: { at: string; total: number }[]) => xs.map((x) => ({ label: short(x.at), value: x.total }));
  return (
    <>
      <PageHead title="דוחות וגרפים" sub="מה קרה בצוות לאורך זמן, וכל הדוחות השבועיים שנשלחו."
        actions={
          <div className="chips" role="group" aria-label="תקופה">
            {[4, 12, 26].map((n) => <button key={n} type="button" className="chip" aria-pressed={weeks === n} onClick={() => setWeeks(n)}>{n} שבועות</button>)}
          </div>
        } />
      <p className="hint">הנתונים נלקחים מיומן הפעולות של הבוט, כך שהגרפים מתמלאים עם הזמן.</p>
      <div className="grid-3 mt">
        <Card title="📥 הצטרפו לצוות"><BarChart data={week("joins")} unit="הצטרפו" /></Card>
        <Card title="📤 הוסרו מהצוות"><BarChart data={week("removals")} unit="הוסרו" /></Card>
        <Card title="⬆️ קידומים"><BarChart data={week("promotions")} unit="קידומים" /></Card>
        <Card title="⚠️ אזהרות שניתנו"><BarChart data={week("warnings")} unit="אזהרות" /></Card>
        <Card title="🗓️ היעדרויות שנרשמו"><BarChart data={week("leaves")} unit="היעדרויות" /></Card>
        <Card title="⛔ חסימות ברשימה השחורה"><BarChart data={week("blacklist")} unit="חסימות" /></Card>
      </div>
      <div className="grid-2 mt">
        <Card title="📝 דוחות של הצוות, לפי טבלת פעילות" desc="סך הדוחות של חברי הצוות בכל טבלה שנקלטה.">
          <BarChart data={series(s?.activity.reports ?? [])} unit="דוחות" />
        </Card>
        <Card title="🎫 טיקטים של הצוות, לפי טבלת פעילות" desc="סך הטיקטים של חברי הצוות בכל טבלה שנקלטה.">
          <BarChart data={series(s?.activity.tickets ?? [])} unit="טיקטים" />
        </Card>
      </div>
      {s && s.team.length > 1 && (
        <div className="grid-3 mt">
          <Card title="👥 גודל הצוות, לפי הדוחות"><BarChart data={s.team.map((t) => ({ label: short(t.at), value: t.staff }))} unit="חברי צוות" /></Card>
          <Card title="🟢 פעילים"><BarChart data={s.team.map((t) => ({ label: short(t.at), value: t.active }))} unit="פעילים" /></Card>
          <Card title="🔴 לא פעילים"><BarChart data={s.team.map((t) => ({ label: short(t.at), value: t.inactive }))} unit="לא פעילים" /></Card>
        </div>
      )}
      <Card className="mt" tone="gold" title={`📚 ארכיון הדוחות השבועיים${reports.data ? ` (${reports.data.length})` : ""}`}
        desc="כל דוח שנשלח לערוץ הדוחות נשמר כאן, עם מספרי הצוות באותו יום.">
        {reports.data?.length ? (
          <ul className="rows">{reports.data.map((r) => <ReportRow key={r.id} r={r} />)}</ul>
        ) : <Empty>{reports.isLoading ? "טוען..." : "עוד לא נשלח דוח מאז שהארכיון נוסף. הדוח הבא שיישלח יישמר כאן."}</Empty>}
      </Card>
    </>
  );
}

function ReportRow({ r }: { r: ReportListItem }) {
  const [open, setOpen] = useState(false);
  const staff = useStaff();
  const full = useQuery({ queryKey: ["report", r.id], enabled: open, queryFn: () => api<{ notice: Notice }>(`/admin/reports/${r.id}`) });
  const names = Object.fromEntries((staff.data ?? []).map((m) => [m.discordId, m.niceName]));
  const sender = r.sentBy === "system" ? "נשלח אוטומטית" : `נשלח על ידי ${names[r.sentBy] ?? r.sentBy}`;
  return (
    <li className="row report-row">
      <div className="grow">
        <button type="button" className="linklike title" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "▾" : "▸"} דוח {day(r.createdAt)}
        </button>
        <div className="meta">
          {sender} · {r.stats.staff} בצוות · {r.stats.active} פעילים · {r.stats.inactive} לא פעילים · {r.stats.warnings} אזהרות פעילות · {r.stats.promo} זכאים לקידום
        </div>
        {open && <div className="mt">{full.data ? <ReportCard n={full.data.notice} /> : <Empty>טוען...</Empty>}</div>}
      </div>
    </li>
  );
}

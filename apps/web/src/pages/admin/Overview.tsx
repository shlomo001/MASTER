import { useContext, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { day } from "../../lib/format";
import type { Notice, Waiting } from "../../lib/types";
import { Card, Empty, Field, FavoriteStar, MeContext, Tag, useStaff } from "../../ui";
import { NavIcon } from "../../icons";
import { useFavorites, useNavPages } from "../../lib/favorites";
import type { AbsencesData } from "./Absences";
import type { Status } from "./System";
import { ReportCard } from "./WeeklyReport";

const greeting = (h: number) => (h < 5 ? "לילה טוב" : h < 12 ? "בוקר טוב" : h < 17 ? "אחר הצהריים טובים" : h < 21 ? "ערב טוב" : "לילה טוב");

/** פתיח של עמוד הבית: ברכה, קיצורי דרך, מספרים חשובים ומועדפים (תצוגה בלבד, מאותם נתונים) */
function Welcome({ staffCount, pending, w }: { staffCount: number | undefined; pending: number; w: Waiting | undefined }) {
  const me = useContext(MeContext);
  const pages = useNavPages();
  const favs = useFavorites().map((to) => pages.find((p) => p.to === to)).filter((p) => !!p);
  useEffect(() => { document.title = "סקירה · ניהול צוות New Gamers"; }, []);
  const now = new Date();
  const name = me?.user.name ?? "";
  const quick = [
    { to: "/admin/absences", title: "אישור היעדרויות", desc: "בקשות שמחכות לטיפול" },
    { to: "/records", title: "רישום התפקדות", desc: "שיחה, הדרכה, חסימה, שיגור" },
    { to: "/admin/lists", title: "בניית רשימת צוות", desc: "בחר מי יופיע והפק רשימה להעתקה" },
  ].filter((q) => pages.some((p) => p.to === q.to));
  const pills = [
    { to: "/admin/absences", label: "בקשות היעדרות", n: pending, tone: "info" },
    { to: "/admin/talks", label: "ממתינים לשיחה", n: w?.talks.open, tone: "warning" },
    { to: "/admin/promo", label: "זכאים לקידום", n: w?.promoEligible, tone: "purple" },
  ].filter((p) => pages.some((x) => x.to === p.to));
  return (
    <>
      <header className="page-head welcome">
        <div className="welcome-row">
          <span className="welcome-ring">{me?.user.avatar ? <img src={me.user.avatar} alt="" /> : name.slice(0, 1)}</span>
          <div>
            <h1 className="page-title"><em>{greeting(now.getHours())}</em>, <bdi>{name}</bdi></h1>
            <p className="page-sub">{now.toLocaleDateString("he-IL", { weekday: "long", day: "numeric", month: "long" })} · {staffCount ?? "…"} חברי צוות</p>
            <div className="btns welcome-actions">
              <Link className="btn primary" to="/me">לעמוד שלי</Link>
              {pages.some((p) => p.to === "/admin/staff") && <Link className="btn" to="/admin/staff">לכל הצוות</Link>}
            </div>
          </div>
        </div>
        <FavoriteStar />
      </header>
      {quick.length > 0 && <>
        <h2 className="sec-title"><span className="sec-mark" aria-hidden="true">!</span>מה בא לעשות?</h2>
        <div className="launch-grid">
          {quick.map((q) => (
            <Link key={q.to} className="launch" to={q.to}>
              <span className="launch-icon"><NavIcon to={q.to} /></span>
              <strong>{q.title}</strong>
              <small>{q.desc}</small>
            </Link>
          ))}
        </div>
      </>}
      {pills.length > 0 && <div className="pill-row">
        {pills.map((p) => (
          <Link key={p.to} className={`count-pill tone-${p.tone}`} to={p.to}>
            <span>{p.label}</span><b className="num">{p.n ?? "…"}</b>
          </Link>
        ))}
      </div>}
      {favs.length > 0 && <>
        <h2 className="sec-title">הקיצורים שלך</h2>
        <div className="launch-grid">
          {favs.map((f) => (
            <Link key={f!.to} className="launch" to={f!.to}>
              <span className="launch-icon"><NavIcon to={f!.to} /></span>
              <strong>{f!.label}</strong>
            </Link>
          ))}
        </div>
      </>}
    </>
  );
}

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
      <Welcome staffCount={staff.data?.length} pending={pending.length} w={waiting.data} />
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

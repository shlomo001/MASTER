import { useContext, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../lib/api";
import { ACTIVITY, ACTIVITY_ICON, ACTIVITY_TONE, day, daysLeft, isoDay, measured, SCORE, weekLabel } from "../lib/format";
import type { MyProfile, SitHistory, Timeline } from "../lib/types";
import { BarChart } from "../charts";
import { Card, ConfirmDialog, Empty, errText, Field, MeContext, PageHead, Tag, useToast } from "../ui";
import { MyMgmtCard } from "./Mgmt";

/** העמוד האישי: רק הנתונים של מי שמחובר (ה-API לא מחזיר שום דבר אחר). */
export function MePage() {
  const me = useContext(MeContext);
  // חבר הנהלה שאינו בצוות: רק האזהרות שלו כהנהלה
  if (me && me.staff === false) {
    return (
      <>
        <PageHead title="העמוד שלי" />
        {me.mgmtMember ? <div className="stack"><MyMgmtCard /></div> : <Card tone="neutral" desc="אין כאן מידע עליך כרגע." />}
      </>
    );
  }
  return <StaffMePage mgmt={!!me?.mgmtMember} />;
}

function StaffMePage({ mgmt }: { mgmt: boolean }) {
  const q = useQuery({ queryKey: ["my-profile"], queryFn: () => api<MyProfile>("/me/profile") });
  if (q.isLoading) return <PageHead title="העמוד שלי" />;
  if (q.error) return (<><PageHead title="העמוד שלי" /><Card tone="neutral" desc={errText(q.error)} /></>);
  const p = q.data!;
  return (
    <>
      <RankHero p={p} />
      {mgmt && <div className="stack mt"><MyMgmtCard /></div>}
      {p.hold && (
        <Card tone="warning" title="⏸️ הקידום שלך מעוכב" className="mt">
          <div className="fields">
            <Field name="עד">{p.hold.expiresAt ? <>{day(p.hold.expiresAt)} · {daysLeft(p.hold.daysLeft)}</> : "עד להודעה חדשה"}</Field>
            <Field name="סיבה" wide>{p.hold.reason}</Field>
          </div>
        </Card>
      )}
      <div className="grid-2" style={{ marginTop: 16 }}>
        <Absences p={p} />
        <div className="stack">
          <Warnings p={p} />
          <ActivityCard p={p} />
          <SitsCard sits={p.sits} />
          <TimelineCard t={p.timeline} />
        </div>
      </div>
    </>
  );
}

function RankHero({ p }: { p: MyProfile }) {
  const { promo } = p.timeline;
  const pct = promo.minDays ? Math.min(100, Math.round((promo.daysInRank / promo.minDays) * 100)) : 100;
  const status = !promo.nextRankName
    ? "הגעת לדרגה הגבוהה ביותר"
    : p.hold ? "הקידום מעוכב"
    : promo.daysLeft ? `עוד ${promo.daysLeft} ימים עד זמן המינימום לדרגת ${promo.nextRankName}`
    : promo.blockers.length ? `עבר זמן המינימום לדרגת ${promo.nextRankName}`
    : `זכאי לקידום לדרגת ${promo.nextRankName}`;
  return (
    <section className="hero" aria-label="הדרגה שלך">
      <img src="/brand.gif" alt="" />
      <div>
        <div className="hero-rank">{p.rankName}</div>
        <div className="hero-name">{p.niceName}</div>
        <div className="hero-meta">בצוות מאז {day(p.joinedAt)} · {promo.daysInRank} ימים בדרגה</div>
      </div>
      {promo.nextRankName && (
        <div className="track">
          <div className="track-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="הדרך לקידום הבא">
            <div className={`track-fill ${p.hold ? "held" : ""}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="track-legend">
            <span>{status}</span>
            {promo.blockers.length > 0 && <span>מה חוסם: {promo.blockers.join(" · ")}</span>}
            {promo.note && <span>⚠️ {promo.note}</span>}
          </div>
        </div>
      )}
    </section>
  );
}

function Absences({ p }: { p: MyProfile }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ from: isoDay(1), to: isoDay(1), reason: "" });
  const [cancel, setCancel] = useState<{ id: string; number: number } | null>(null);
  const send = useMutation({
    mutationFn: () => post<{ number: number; text: string }>("/me/absences", form),
    onSuccess: (r) => {
      toast("success", `בקשת היעדרות #${r.number} נשלחה להנהלה: ${r.text}. תקבל הודעה פרטית על ההחלטה.`);
      setForm({ from: isoDay(1), to: isoDay(1), reason: "" });
      void qc.invalidateQueries({ queryKey: ["my-profile"] });
    },
    onError: (e) => toast("danger", errText(e)),
  });
  return (
    <Card tone="info" title="🗓️ היעדרויות">
      <form className="form" onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
        <div className="inline">
          <label className="lbl">מתאריך<input type="date" required value={form.from} min={isoDay(-2)} onChange={(e) => setForm({ ...form, from: e.target.value, to: form.to < e.target.value ? e.target.value : form.to })} /></label>
          <label className="lbl">עד תאריך (כולל)<input type="date" required value={form.to} min={form.from} onChange={(e) => setForm({ ...form, to: e.target.value })} /></label>
        </div>
        <label className="lbl">סיבה<textarea required maxLength={300} value={form.reason} placeholder="למשל מילואים, טיול, מבחנים" onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
        <div className="btns"><button className="btn primary" disabled={send.isPending}>{send.isPending ? "שולח..." : "שליחת בקשת היעדרות"}</button></div>
        <p className="hint">הבקשה מגיעה להנהלה בדיסקורד לאישור. אפשר לבקש עד יומיים אחורה, ועד 60 ימים.</p>
      </form>

      <h3 className="card-title" style={{ marginTop: 20 }}>בקשות שממתינות</h3>
      {p.absences.pending.length ? (
        <ul className="rows">
          {p.absences.pending.map((r) => (
            <li className="row" key={r.id}>
              <div className="grow">
                <div className="title">#{r.number} · {day(r.fromDate)} עד {day(r.toDate)}</div>
                <div className="meta">{r.reason}</div>
              </div>
              <button className="btn small danger" onClick={() => setCancel(r)}>ביטול</button>
            </li>
          ))}
        </ul>
      ) : <Empty>אין בקשות שממתינות לאישור.</Empty>}

      <h3 className="card-title" style={{ marginTop: 20 }}>היעדרויות מאושרות</h3>
      {p.absences.leaves.length ? (
        <ul className="rows">
          {p.absences.leaves.map((l, i) => (
            <li className="row" key={i}>
              <div className="grow">
                <div className="title">{day(l.fromDate)} עד {day(l.toDate)} {new Date(l.fromDate) <= new Date() && <Tag tone="info">עכשיו</Tag>}</div>
                {l.reason && <div className="meta">{l.reason}</div>}
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty>אין היעדרויות קרובות.</Empty>}

      <ConfirmDialog
        open={!!cancel} tone="danger" title={`ביטול בקשה #${cancel?.number ?? ""}`} confirm="ביטול הבקשה"
        body={<p>הבקשה תסומן כמבוטלת גם בערוץ הבקשות בדיסקורד, וההנהלה לא תוכל לאשר אותה.</p>}
        onClose={() => setCancel(null)}
        onConfirm={async () => {
          try {
            await post(`/me/absences/${cancel!.id}/cancel`);
            toast("success", `בקשה #${cancel!.number} בוטלה.`);
            await qc.invalidateQueries({ queryKey: ["my-profile"] });
          } catch (e) { toast("danger", errText(e)); }
        }}
      />
    </Card>
  );
}

function Warnings({ p }: { p: MyProfile }) {
  const tone = p.score === 0 ? "success" : p.score >= 3 ? "danger" : "warning";
  return (
    <Card tone={tone} title="⚠️ אזהרות" actions={<Tag tone={tone}>ציון: {SCORE[p.score] ?? p.score}</Tag>}>
      {p.warnings.length ? (
        <ul className="rows">
          {p.warnings.map((w) => (
            <li className="row" key={w.id}>
              <div className="grow">
                <div className="title">#{w.number} · {w.typeLabel}</div>
                <div className="meta">{w.reason}</div>
                <div className="meta">ניתנה {day(w.issuedAt)} · {w.expiresAt ? `בתוקף עד ${day(w.expiresAt)}` : "ללא תפוגה"}</div>
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty>אין לך אזהרות פעילות.</Empty>}
    </Card>
  );
}

function ActivityCard({ p }: { p: MyProfile }) {
  const n = p.numbers;
  return (
    <Card tone={p.notSlot ? "neutral" : ACTIVITY_TONE[p.activity]} title="📈 פעילות שבועית">
      <div className="fields">
        <Field name="סטטוס">{p.notSlot ? "לא סלוט (לא נספר)" : `${ACTIVITY_ICON[p.activity]} ${ACTIVITY[p.activity]}`}</Field>
        <Field name="אחוז">{p.activityPct !== null ? <span className="num">{p.activityPct}%</span> : "-"}</Field>
        {measured(n, p.minimums).map((x) => (
          <Field key={x.label} name={x.label}><span className="num">{x.value}/{x.min}</span></Field>
        ))}
      </div>
      <p className="hint" style={{ marginTop: 10 }}>לפי הטבלאות האחרונות שנקלטו. שבוע שיש בו יום היעדרות נחשב פעיל.</p>
    </Card>
  );
}

/**
 * צפיות בסיטים לפי שבוע: כמה צפה (הלפר) וכמה לקח הלפרים (אדמין ומעלה).
 * בעמוד ההנהלה גם חוות הדעת שנכתבו עליו. מי שאין לו צפיות לא רואה את הכרטיס.
 */
export function SitsCard({ sits }: { sits: SitHistory }) {
  if (!sits.weeks.length && !sits.opinions?.length) return null;
  const watched = sits.weeks.some((w) => w.watched > 0);
  const took = sits.weeks.some((w) => w.took > 0);
  const label = (iso: string) => weekLabel(iso).replace(/^\S+\s/, "");
  return (
    <Card title="👀 צפיות בסיטים" desc="לפי שבוע, מאיפוס לאיפוס.">
      {watched && <BarChart data={sits.weeks.map((w) => ({ label: label(w.weekStart), value: w.watched }))} unit="סיטים שצפה" />}
      {took && <BarChart data={sits.weeks.map((w) => ({ label: label(w.weekStart), value: w.took }))} unit="סיטים שלקח הלפרים" />}
      <ul className="rows mt">
        {[...sits.weeks].reverse().map((w) => (
          <li key={w.weekStart} className="row">
            <div className="title">שבוע {weekLabel(w.weekStart)}</div>
            <div className="meta">{[w.watched && `צפה ב-${w.watched} סיטים`, w.took && `לקח הלפרים ל-${w.took} סיטים`].filter(Boolean).join(" · ")}</div>
          </li>
        ))}
      </ul>
      {!!sits.opinions?.length && (
        <>
          <h3 className="rep-head">חוות דעת אחרונות</h3>
          <ul className="rows">
            {sits.opinions.map((o) => (
              <li key={o.number} className="row">
                <div className="grow">
                  <div className="title">#{o.number} · {o.takerName ?? o.takerId} · {o.sits} סיטים</div>
                  <div className="meta">{o.opinion}</div>
                  <div className="meta">{day(o.createdAt)}</div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

export function TimelineCard({ t }: { t: Timeline }) {
  return (
    <Card tone="gold" title="📈 מעקב דרגה">
      <ol className="timeline">
        {[...t.segments].reverse().map((s, i) => (
          <li key={i} className={s.current ? "current" : ""}>
            <span className="dot" />
            <span><strong className="rank">{s.rankName}</strong> <span className="meta">· {day(s.from)} עד {s.to ? day(s.to) : "היום"}</span></span>
            <span className="num meta">{s.days} ימים</span>
          </li>
        ))}
      </ol>
      <div className="fields">
        <Field name="קידום הבא">{t.promo.nextRankName ? `${t.promo.nextRankName}${t.promo.daysLeft ? ` · מ-${day(t.promo.eligibleAt)}` : ""}` : "הדרגה הגבוהה ביותר"}</Field>
        {t.promo.nextRankName && <Field name="זמן מינימום בדרגה">{t.promo.minDays} ימים</Field>}
        {t.promo.blockers.length > 0 && <Field name="מה חוסם" wide>{t.promo.blockers.join("\n")}</Field>}
        {(t.promo.note || t.promo.earlyNote) && (
          <Field name="לפי נוהל הקידומים" wide>{[t.promo.note && `⚠️ ${t.promo.note}`, t.promo.earlyNote].filter(Boolean).join("\n")}</Field>
        )}
      </div>
    </Card>
  );
}


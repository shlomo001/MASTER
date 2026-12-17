import { useContext, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../lib/api";
import { ACTIVITY, ACTIVITY_ICON, ACTIVITY_TONE, day, daysLeft, isoDay, measured, SCORE, weekLabel } from "../lib/format";
import { rankStatus } from "../lib/rankStatus";
import type { MyProfile, SitHistory, Timeline } from "../lib/types";
import { BarChart } from "../charts";
import { Avatar, Card, ConfirmDialog, DiscordId, Empty, errText, FavoriteStar, Field, MeContext, RankTag, Tabs, Tag, useCan, useToast } from "../ui";
import { ManagerOverview } from "./admin/Overview";
import { MyMgmtCard } from "./Mgmt";

/** העמוד האישי: רק הנתונים של מי שמחובר (ה-API לא מחזיר שום דבר אחר). להנהלה: גם לשונית "סקירת הנהלה". */
export function MePage() {
  const me = useContext(MeContext)!;
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const seesMgmt = me.role === "manager" && can("view");
  const tab = seesMgmt && params.get("tab") === "mgmt" ? "mgmt" : "me";
  const setTab = (t: string) => setParams((p) => { const n = new URLSearchParams(p); if (t === "mgmt") n.set("tab", t); else n.delete("tab"); return n; }, { replace: true });
  const staff = me.staff !== false;
  const q = useQuery({ queryKey: ["my-profile"], queryFn: () => api<MyProfile>("/me/profile"), enabled: staff });
  useEffect(() => { document.title = "העמוד שלי · ניהול צוות New Gamers"; }, []);
  const p = q.data;
  return (
    <>
      <ProfileHero p={p} />
      {seesMgmt && (
        <Tabs label="העמוד שלי" value={tab} onChange={setTab}
          tabs={[{ key: "me", label: "הפרופיל שלי" }, { key: "mgmt", label: "סקירת הנהלה" }]} />
      )}
      {tab === "mgmt" ? <ManagerOverview owner={can("system")} /> : (
        !staff ? (
          <div className="stack">
            <ProfileDetails p={undefined} />
            {me.mgmtMember ? <MyMgmtCard /> : <Card tone="neutral" desc="אין כאן מידע עליך כחבר צוות." />}
          </div>
        ) : q.error ? <Card tone="neutral" desc={errText(q.error)} />
          : !p ? <Card desc="טוען..." />
          : <StaffMe p={p} mgmt={!!me.mgmtMember} />
      )}
    </>
  );
}

function StaffMe({ p, mgmt }: { p: MyProfile; mgmt: boolean }) {
  return (
    <>
      <StatTiles p={p} />
      {p.hold && (
        <Card tone="warning" title="⏸️ הקידום שלך מעוכב" className="mt">
          <div className="fields">
            <Field name="עד">{p.hold.expiresAt ? <>{day(p.hold.expiresAt)} · {daysLeft(p.hold.daysLeft)}</> : "עד להודעה חדשה"}</Field>
            <Field name="סיבה" wide>{p.hold.reason}</Field>
          </div>
        </Card>
      )}
      {mgmt && <div className="stack mt"><MyMgmtCard /></div>}
      <div className="grid-2 mt">
        <div className="stack">
          <ProfileDetails p={p} />
          <ActivityCard p={p} />
          <Warnings p={p} />
        </div>
        <div className="stack">
          <TimelineCard t={p.timeline} />
          <Absences p={p} />
          <SitsCard sits={p.sits} />
        </div>
      </div>
    </>
  );
}

const greeting = (h: number) => (h < 5 ? "לילה טוב" : h < 12 ? "בוקר טוב" : h < 17 ? "צהריים טובים" : h < 21 ? "ערב טוב" : "לילה טוב");
const israelTime = (d: Date) => d.toLocaleTimeString("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const israelHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23" }).format(d));

/** הכותרת של העמוד האישי: תמונה, שם, דרגה, ברכה ושעה, והדרך לקידום הבא */
function ProfileHero({ p }: { p: MyProfile | undefined }) {
  const me = useContext(MeContext)!;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  const name = p?.niceName ?? me.user.name;
  const role = me.owner ? "בעלים" : me.role === "manager" ? "הנהלה" : "צוות";
  const promo = p?.timeline.promo;
  const pct = promo?.minDays ? Math.min(100, Math.round((promo.daysInRank / promo.minDays) * 100)) : 100;
  return (
    <section className="me-hero" aria-label="הפרופיל שלך">
      <div className="me-hero-main">
        <Avatar name={name} src={me.user.avatar} size={104} color="var(--gold)" />
        <div className="me-hero-text">
          <div className="me-eyebrow">NEW GAMERS / {role}</div>
          <h1 className="me-hero-name"><bdi>{name}</bdi></h1>
          <div className="btns">
            {p ? <RankTag name={p.rankName} color="#eec354" /> : <RankTag name={role} color="#eec354" />}
            {p && <Tag tone={p.status === "ON_LEAVE" ? "info" : "success"}>{p.status === "ON_LEAVE" ? "🗓️ בהיעדרות" : "פעיל בצוות"}</Tag>}
          </div>
          {p && <div className="me-hero-meta">בצוות מאז {day(p.joinedAt)} · {p.timeline.promo.daysInRank} ימים בדרגה</div>}
        </div>
      </div>
      <div className="me-hero-side">
        <span className="me-verified">✓ מחובר עם Discord</span>
        <strong className="me-greet">{greeting(israelHour(now))}</strong>
        <span className="me-clock num">{israelTime(now)}</span>
        <div className="btns">
          <Link className="btn small" to="/commands">פקודות</Link>
        </div>
      </div>
      {p && promo?.nextRankName && (
        <div className="track">
          <div className="track-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="הדרך לקידום הבא">
            <div className={`track-fill ${p.hold ? "held" : ""}`} style={{ width: `${pct}%` }} />
          </div>
          <div className="track-legend">
            <span>הדרך ל{promo.nextRankName}: {rankStatus(promo, !!p.hold)}</span>
            {promo.blockers.length > 0 && <span>מה חוסם: {promo.blockers.join(" · ")}</span>}
            {promo.note && <span>⚠️ {promo.note}</span>}
          </div>
        </div>
      )}
      <FavoriteStar />
    </section>
  );
}

/** ארבעה מספרים בשורה: פעילות, אזהרות, קידום, היעדרויות */
function StatTiles({ p }: { p: MyProfile }) {
  const promo = p.timeline.promo;
  const tiles = [
    { label: "פעילות השבוע", value: p.notSlot ? "לא נספר" : p.activityPct !== null ? `${p.activityPct}%` : ACTIVITY[p.activity], sub: p.notSlot ? undefined : `סטטוס: ${ACTIVITY[p.activity]}`, tone: p.notSlot ? "neutral" : ACTIVITY_TONE[p.activity] },
    { label: "ציון אזהרות", value: SCORE[p.score] ?? String(p.score), sub: `${p.warnings.length} פעילות`, tone: p.score === 0 ? "success" : p.score >= 3 ? "danger" : "warning" },
    { label: "קידום הבא", value: promo.nextRankName ? (promo.daysLeft ? `עוד ${promo.daysLeft} ימים` : "עבר את הזמן") : "דרגה עליונה", sub: promo.nextRankName ?? undefined, tone: p.hold ? "warning" : "gold" },
    { label: "היעדרויות", value: String(p.absences.leaves.length), sub: p.absences.pending.length ? `${p.absences.pending.length} ממתינות` : "קרובות", tone: "info" },
  ] as const;
  return (
    <div className="stat-tiles">
      {tiles.map((t) => (
        <div key={t.label} className={`stat-tile tone-${t.tone}`}>
          <span className="stat-label">{t.label}</span>
          <strong className="stat-value">{t.value}</strong>
          {"sub" in t && t.sub && <small>{t.sub}</small>}
        </div>
      ))}
    </div>
  );
}

/** פרטי הפרופיל: מה שהפאנל יודע עליך, עם העתקת ה-ID */
function ProfileDetails({ p }: { p: MyProfile | undefined }) {
  const me = useContext(MeContext)!;
  return (
    <Card title="🪪 פרטי הפרופיל">
      <div className="fields">
        <Field name="שם בפאנל"><bdi>{p?.niceName ?? me.user.name}</bdi></Field>
        <Field name="שם בדיסקורד"><bdi>{me.user.name}</bdi></Field>
        {p && <Field name="דרגה">{p.rankName}</Field>}
        <Field name="תפקיד באתר">{me.owner ? "בעלים" : me.role === "manager" ? "הנהלה" : "חבר צוות"}</Field>
        {p && <Field name="בצוות מאז">{day(p.joinedAt)}</Field>}
        {p && <Field name="בדרגה מאז">{day(p.rankSince)}</Field>}
        <Field name="Discord ID" wide><DiscordId id={me.user.discordId} /></Field>
      </div>
      <p className="hint" style={{ marginTop: 10 }}>השם והדרגה נלקחים מהצוות בדיסקורד. החיבור משמש רק לזיהוי שלך באתר.</p>
    </Card>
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
        <Field name="אחוז השבוע">{p.activityPct !== null ? <span className="num">{p.activityPct}%</span> : "-"}</Field>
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


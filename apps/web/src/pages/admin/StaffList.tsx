import { useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatch, useSearchParams } from "react-router-dom";
import { api, post } from "../../lib/api";
import { ACTIVITY, ACTIVITY_ICON } from "../../lib/format";
import type { Activity, Rank, StaffRow } from "../../lib/types";
import { Avatar, Card, ConfirmDialog, Empty, ExportButton, PageHead, RankTag, rankColor, Tag, useAction, useBulk, useCan, useMediaQuery, useStaff, useToast, errText } from "../../ui";

export const useRanks = () =>
  useQuery({ queryKey: ["config"], queryFn: () => api<{ ranks: Rank[] }>("/admin/config"), select: (d) => d.ranks });

/**
 * הסינון של רשימת הצוות, שמור בכתובת (?rank=&activity=&q=): כך מעבר בין חברי צוות וחזרה לרשימה לא מאפסים אותו.
 * משמש גם את הפרופיל (הקודם / הבא לפי אותה רשימה).
 */
export function useStaffFilter() {
  const [params, setParams] = useSearchParams();
  const rank = params.get("rank") ?? "";
  const activity = (params.get("activity") ?? "") as Activity | "";
  const q = params.get("q") ?? "";
  const set = (key: "rank" | "activity" | "q", value: string) => setParams((p) => {
    const n = new URLSearchParams(p);
    if (value) n.set(key, value); else n.delete(key);
    return n;
  }, { replace: true });
  const qs = new URLSearchParams({ ...(rank ? { rank } : {}), ...(activity ? { activity } : {}) }).toString();
  const query = useQuery({ queryKey: ["staff", { rank, activity }], queryFn: () => api<StaffRow[]>(`/admin/staff${qs ? `?${qs}` : ""}`) });
  const term = q.trim().toLowerCase();
  const list = (query.data ?? []).filter((m) => !term || m.niceName.toLowerCase().includes(term) || m.discordId.includes(term));
  // הקישור לחבר צוות שומר את הסינון
  const search = params.toString();
  const href = (id: string) => `/admin/staff/${id}${search ? `?${search}` : ""}`;
  const listHref = `/admin/staff${search ? `?${search}` : ""}`;
  return { rank, activity, q, set, query, list, href, listHref };
}

/** צבע לכל דרגה לפי הסדר שלה בהגדרות (אותו צבע בכל מקום באתר) */
export function useRankColor() {
  const ranks = useRanks();
  return (key: string) => rankColor(Math.max(0, ranks.data?.findIndex((r) => r.key === key) ?? 0));
}

/** הרשימה עצמה: חיפוש, סינון בלחיצה לפי דרגה ופעילות, כרטיס לכל חבר צוות ופעולה על המסומנים. selectedId מודגש (בתצוגה ליד הפרופיל). */
export function StaffListPanel({ selectedId, compact = false }: { selectedId?: string; compact?: boolean }) {
  const f = useStaffFilter();
  const ranks = useRanks();
  const all = useStaff();
  const color = useRankColor();
  const can = useCan();
  const bulkable = can("warnings") || can("message");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const list = f.list;
  const total = all.data?.length;
  const perRank = (key: string) => all.data?.filter((m) => m.rankKey === key).length ?? 0;
  const perActivity = (a: Activity) => all.data?.filter((m) => m.activity === a && (!f.rank || m.rankKey === f.rank)).length ?? 0;
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = list.length > 0 && list.every((m) => picked.has(m.discordId));
  return (
    <>
      <Card className={compact ? "staff-panel" : "mt"} title="חיפוש וסינון">
        <input type="search" className="list-search" value={f.q} placeholder="חיפוש לפי שם או Discord ID" aria-label="חיפוש ברשימת הצוות"
          onChange={(e) => f.set("q", e.target.value)} />
        <div className="chips filter-chips" role="group" aria-label="סינון לפי דרגה">
          <button type="button" className="chip" aria-pressed={!f.rank} onClick={() => f.set("rank", "")}>
            <i className="dot" style={{ "--role": "#99aab5" } as CSSProperties} />כל הדרגות{total !== undefined && <b className="num">{total}</b>}
          </button>
          {ranks.data?.filter((r) => perRank(r.key) > 0 || f.rank === r.key).map((r) => (
            <button key={r.key} type="button" className="chip" aria-pressed={f.rank === r.key} onClick={() => f.set("rank", f.rank === r.key ? "" : r.key)}>
              <i className="dot" style={{ "--role": color(r.key) } as CSSProperties} />{r.displayName}<b className="num">{perRank(r.key)}</b>
            </button>
          ))}
        </div>
        <div className="chips filter-chips" role="group" aria-label="סינון לפי פעילות">
          <button type="button" className="chip" aria-pressed={!f.activity} onClick={() => f.set("activity", "")}>כל הפעילות</button>
          {(Object.keys(ACTIVITY) as Activity[]).map((a) => (
            <button key={a} type="button" className="chip" aria-pressed={f.activity === a} onClick={() => f.set("activity", f.activity === a ? "" : a)}>
              {ACTIVITY_ICON[a]} {ACTIVITY[a]}<b className="num">{perActivity(a)}</b>
            </button>
          ))}
        </div>
        <div className="list-foot">
          <span className="hint">מוצגים {list.length}{total !== undefined ? ` מתוך ${total}` : ""} חברי צוות</span>
          {bulkable && list.length > 0 && (
            <label className="inline-check"><input type="checkbox" className="pick" checked={allPicked}
              onChange={() => setPicked(allPicked ? new Set() : new Set(list.map((m) => m.discordId)))} /> בחירת כל המוצגים</label>
          )}
        </div>
      </Card>
      {list.length ? (
        <ul className={`member-list${compact ? " compact" : ""}`}>
          {list.map((m) => (
            <li className={`member-card row-link${m.discordId === selectedId ? " selected" : ""}`} key={m.discordId}
              aria-current={m.discordId === selectedId ? "page" : undefined}>
              {bulkable && <input type="checkbox" className="pick" aria-label={`בחירה: ${m.niceName}`} checked={picked.has(m.discordId)} onChange={() => toggle(m.discordId)} />}
              <Avatar name={m.niceName} color={color(m.rankKey)} size={compact ? 38 : 46} />
              <div className="grow member-who">
                <Link className="title stretch" to={f.href(m.discordId)}><bdi>{m.niceName}</bdi></Link>
                <RankTag name={m.rankName} color={color(m.rankKey)} />
              </div>
              <div className="member-state">
                {m.notSlot ? <Tag>לא סלוט</Tag> : (
                  <span className={`act act-${m.activity}`}>{ACTIVITY[m.activity]}{m.activityPct !== null ? <span className="num"> · {m.activityPct}%</span> : ""}</span>
                )}
                <div className="flags">
                  {m.onLeave && <Tag tone="info">🗓️{compact ? "" : " בהיעדרות"}</Tag>}
                  {m.held && <Tag tone="warning">⏸️{compact ? "" : " קידום מעוכב"}</Tag>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : <Card className="mt"><Empty>{f.query.isLoading ? "טוען..." : "לא נמצאו חברי צוות שמתאימים לסינון."}</Empty></Card>}
      {picked.size > 0 && <BulkBar people={list.filter((m) => picked.has(m.discordId)).map((m) => ({ id: m.discordId, name: m.niceName }))} onDone={() => setPicked(new Set())} />}
    </>
  );
}

/**
 * עמוד הצוות. מסך רחב: הרשימה בצד והפרופיל לידה (מעבר בין אנשים בלי לעזוב את העמוד).
 * מסך צר: רשימה, ובלחיצה פרופיל עם כפתור חזרה.
 */
export function StaffWorkspace() {
  const selected = useMatch("/admin/staff/:id")?.params.id;
  const wide = useMediaQuery("(min-width: 1100px)");
  const can = useCan();
  const ranks = useRanks();
  if (!wide) {
    if (selected) return <Outlet />;
    return (
      <>
        <PageHead title="הצוות שלי" sub="כל חברי הצוות לפי דרגה ופעילות. לחיצה על חבר צוות פותחת את הפרופיל שלו." actions={<ExportButton kind="staff" />} />
        {can("staff.add") && <AddStaff ranks={ranks.data ?? []} />}
        <StaffListPanel />
      </>
    );
  }
  return (
    <div className="workspace">
      <aside className="ws-list" aria-label="רשימת הצוות">
        <StaffListPanel selectedId={selected} compact />
      </aside>
      <section className="ws-main">
        {selected ? <Outlet /> : (
          <>
            <PageHead title="הצוות שלי" sub="בחר חבר צוות מהרשימה כדי לראות את הפרופיל שלו." actions={<ExportButton kind="staff" />} />
            {can("staff.add") && <AddStaff ranks={ranks.data ?? []} />}
          </>
        )}
      </section>
    </div>
  );
}

function AddStaff({ ranks }: { ranks: Rank[] }) {
  const act = useAction();
  const [form, setForm] = useState({ discordId: "", rankKey: "" });
  return (
    <details className="card tone-gold add-staff">
      <summary className="card-title">➕ צירוף חבר צוות חדש</summary>
      <p className="card-desc mt">השם נלקח מהשם שלו בשרת. הבוט נותן לו רול, כינוי וחדר אישי.</p>
      <form className="form mt" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => post("/admin/staff", form), "חבר הצוות צורף. הכינוי, הרול והחדר יתעדכנו בדיסקורד בעוד כמה שניות.")) setForm({ discordId: "", rankKey: "" });
      }}>
        <div className="inline">
          <label className="lbl">Discord ID<input inputMode="numeric" pattern="\d{17,20}" required value={form.discordId} onChange={(e) => setForm({ ...form, discordId: e.target.value.trim() })} placeholder="קליק ימני על המשתמש ← Copy User ID" /></label>
          <label className="lbl">דרגה
            <select required value={form.rankKey} onChange={(e) => setForm({ ...form, rankKey: e.target.value })}>
              <option value="">בחר דרגה</option>
              {ranks.map((r) => <option key={r.key} value={r.key}>{r.displayName}</option>)}
            </select>
          </label>
        </div>
        <div className="btns"><button className="btn primary">צירוף לצוות</button></div>
      </form>
    </details>
  );
}

const WARN_TYPES = [{ value: "SINGLE", name: "רגילה" }, { value: "DOUBLE", name: "כפולה" }, { value: "PRE_REMOVAL", name: "לפני העפה" }];

/** פעולה על כל המסומנים: אזהרה או הודעה פרטית. כל אחד בנפרד, באותם כללים כמו פעולה בודדת */
function BulkBar({ people, onDone }: { people: { id: string; name: string }[]; onDone: () => void }) {
  const can = useCan();
  const bulk = useBulk();
  const toast = useToast();
  const [dialog, setDialog] = useState<"warn" | "message" | null>(null);
  const [type, setType] = useState("SINGLE");
  const [warnDetails, setWarnDetails] = useState({ detail: "", notes: "" });
  const names = people.map((p) => p.name).join(", ");
  return (
    <div className="bulk-bar" role="region" aria-label="פעולה על המסומנים">
      <div className="grow"><strong>נבחרו {people.length}</strong> <span className="meta">{names.length > 80 ? `${names.slice(0, 80)}…` : names}</span></div>
      {can("warnings") && <button className="btn small" onClick={() => setDialog("warn")}>⚠️ אזהרה לכולם</button>}
      {can("message") && <button className="btn small" onClick={() => setDialog("message")}>📨 הודעה לכולם</button>}
      <button className="btn small" onClick={onDone}>ניקוי הבחירה</button>

      <ConfirmDialog open={dialog === "warn"} tone="warning" title={`אזהרה ל-${people.length} חברי צוות`} confirm={`מתן ${people.length} אזהרות`}
        body={<div className="form">
          <p>{names}</p>
          <label className="lbl">סוג
            <select value={type} onChange={(e) => setType(e.target.value)}>{WARN_TYPES.map((t) => <option key={t.value} value={t.value}>{t.name}</option>)}</select>
          </label>
          <label className="lbl">הסבר מפורט<textarea required maxLength={1000} value={warnDetails.detail} onChange={(e) => setWarnDetails({ ...warnDetails, detail: e.target.value })} /></label>
          <label className="lbl">הערות (אין? לכתוב xxx)<input required maxLength={500} value={warnDetails.notes} onChange={(e) => setWarnDetails({ ...warnDetails, notes: e.target.value })} /></label>
          <p className="hint">כל אחד מקבל אזהרה נפרדת והודעה פרטית. מי שבדרגה שווה או גבוהה ממך לא יקבל.</p>
        </div>}
        reasonLabel="סיבה" reasonRequired onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          const failed = await bulk(people, (id) => post(`/admin/staff/${id}/warnings`, { reason, type, ...warnDetails }), (n) => `ניתנו ${n} אזהרות.`);
          if (!failed.length) onDone();
        }} />
      <ConfirmDialog open={dialog === "message"} tone="info" title={`הודעה פרטית ל-${people.length} חברי צוות`} confirm="שליחה לכולם"
        body={<p>{names}. כל אחד מקבל את ההודעה בפרטי מהבוט, עם השם שלך.</p>}
        reasonLabel="ההודעה" reasonRequired reasonMax={1500} onClose={() => setDialog(null)}
        onConfirm={async (text) => {
          // בקשה אחת לכולם: השרת בודק כל אחד ורושם לוג אחד מרוכז
          try {
            const r = await post<{ sent: number; failed: { name: string; error: string }[] }>("/admin/staff/message-bulk", { text, ids: people.map((p) => p.id) });
            if (r.sent) toast("success", `ההודעה נשלחה לבוט עבור ${r.sent} חברי צוות.`);
            if (r.failed.length) toast("danger", `לא נשלח ל-${r.failed.length}: ${r.failed.map((f) => `${f.name}: ${f.error}`).join(" · ")}`);
            if (!r.failed.length) onDone();
          } catch (e) { toast("danger", errText(e)); }
        }} />
    </div>
  );
}

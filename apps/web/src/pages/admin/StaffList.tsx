import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useMatch, useSearchParams } from "react-router-dom";
import { api, post } from "../../lib/api";
import { ACTIVITY, ACTIVITY_ICON } from "../../lib/format";
import type { Activity, Rank, StaffRow } from "../../lib/types";
import { Card, ConfirmDialog, DiscordId, Empty, ExportButton, PageHead, Tag, useAction, useBulk, useCan, useMediaQuery, useToast, errText } from "../../ui";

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

/** הרשימה עצמה: חיפוש, סינונים, שורות ופעולה על המסומנים. selectedId מודגש (בתצוגה ליד הפרופיל). */
export function StaffListPanel({ selectedId, compact = false }: { selectedId?: string; compact?: boolean }) {
  const f = useStaffFilter();
  const ranks = useRanks();
  const can = useCan();
  const bulkable = can("warnings") || can("message");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const list = f.list;
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = list.length > 0 && list.every((m) => picked.has(m.discordId));
  return (
    <>
      <Card className={compact ? "staff-panel" : "mt"} title={`רשימת הצוות${f.query.data ? ` (${list.length})` : ""}`} actions={
        <>
          {bulkable && list.length > 0 && (
            <label className="inline-check"><input type="checkbox" className="pick" checked={allPicked}
              onChange={() => setPicked(allPicked ? new Set() : new Set(list.map((m) => m.discordId)))} /> בחירת כולם</label>
          )}
          <select aria-label="סינון לפי דרגה" value={f.rank} onChange={(e) => f.set("rank", e.target.value)}>
            <option value="">כל הדרגות</option>
            {ranks.data?.map((r) => <option key={r.key} value={r.key}>{r.displayName}</option>)}
          </select>
          <select aria-label="סינון לפי פעילות" value={f.activity} onChange={(e) => f.set("activity", e.target.value)}>
            <option value="">כל הפעילות</option>
            {(Object.keys(ACTIVITY) as Activity[]).map((a) => <option key={a} value={a}>{ACTIVITY[a]}</option>)}
          </select>
        </>
      }>
        <input type="search" className="list-search" value={f.q} placeholder="🔎 חיפוש ברשימה לפי שם או ID" aria-label="חיפוש ברשימת הצוות"
          onChange={(e) => f.set("q", e.target.value)} />
        {list.length ? (
          <ul className="rows">
            {list.map((m) => (
              <li className={`row row-link${m.discordId === selectedId ? " selected" : ""}`} key={m.discordId}
                aria-current={m.discordId === selectedId ? "page" : undefined}>
                {bulkable && <input type="checkbox" className="pick" aria-label={`בחירה: ${m.niceName}`} checked={picked.has(m.discordId)} onChange={() => toggle(m.discordId)} />}
                <span aria-label={ACTIVITY[m.activity]} title={ACTIVITY[m.activity]}>{ACTIVITY_ICON[m.activity]}</span>
                <div className="grow">
                  <Link className="title" to={f.href(m.discordId)}>{m.niceName}</Link>
                  <div className="meta">{m.rankName}{m.activityPct !== null && !m.notSlot ? ` · ${m.activityPct}%` : ""}</div>
                  <DiscordId id={m.discordId} />
                </div>
                <div className="flags">
                  {m.onLeave && <Tag tone="info">🗓️{compact ? "" : " בהיעדרות"}</Tag>}
                  {m.held && <Tag tone="warning">⏸️{compact ? "" : " קידום מעוכב"}</Tag>}
                  {m.notSlot && <Tag>לא סלוט</Tag>}
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>{f.query.isLoading ? "טוען..." : "לא נמצאו חברי צוות שמתאימים לסינון."}</Empty>}
      </Card>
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
        <PageHead title="צוות" actions={<ExportButton kind="staff" />} />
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
            <PageHead title="צוות" sub="בחר חבר צוות מהרשימה כדי לראות את הפרופיל שלו." actions={<ExportButton kind="staff" />} />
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
    <Card tone="gold" title="צירוף לצוות" desc="השם נלקח מהשם שלו בשרת. הבוט נותן לו רול, כינוי וחדר אישי.">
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
    </Card>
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

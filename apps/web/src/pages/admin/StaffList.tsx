import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { ACTIVITY, ACTIVITY_ICON } from "../../lib/format";
import type { Activity, Rank, StaffRow } from "../../lib/types";
import { Card, ConfirmDialog, Empty, ExportButton, PageHead, Tag, useAction, useBulk, useCan } from "../../ui";

export const useRanks = () =>
  useQuery({ queryKey: ["config"], queryFn: () => api<{ ranks: Rank[] }>("/admin/config"), select: (d) => d.ranks });

export function StaffList() {
  const [rank, setRank] = useState("");
  const [activity, setActivity] = useState<Activity | "">("");
  const ranks = useRanks();
  const qs = new URLSearchParams({ ...(rank ? { rank } : {}), ...(activity ? { activity } : {}) }).toString();
  const staff = useQuery({ queryKey: ["staff", { rank, activity }], queryFn: () => api<StaffRow[]>(`/admin/staff${qs ? `?${qs}` : ""}`) });
  const can = useCan();
  const bulkable = can("warnings") || can("message");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const list = staff.data ?? [];
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = list.length > 0 && list.every((m) => picked.has(m.discordId));
  return (
    <>
      <PageHead title="צוות" sub={staff.data ? `${staff.data.length} חברי צוות` : undefined} actions={<ExportButton kind="staff" />} />
      {can("staff.add") && <AddStaff ranks={ranks.data ?? []} />}
      <Card className="mt" title="רשימת הצוות" actions={
        <>
          {bulkable && list.length > 0 && (
            <label className="inline-check"><input type="checkbox" className="pick" checked={allPicked}
              onChange={() => setPicked(allPicked ? new Set() : new Set(list.map((m) => m.discordId)))} /> בחירת כולם</label>
          )}
          <select aria-label="סינון לפי דרגה" value={rank} onChange={(e) => setRank(e.target.value)}>
            <option value="">כל הדרגות</option>
            {ranks.data?.map((r) => <option key={r.key} value={r.key}>{r.displayName}</option>)}
          </select>
          <select aria-label="סינון לפי פעילות" value={activity} onChange={(e) => setActivity(e.target.value as Activity | "")}>
            <option value="">כל הפעילות</option>
            {(Object.keys(ACTIVITY) as Activity[]).map((a) => <option key={a} value={a}>{ACTIVITY[a]}</option>)}
          </select>
        </>
      }>
        {staff.data?.length ? (
          <ul className="rows">
            {staff.data.map((m) => (
              <li className="row row-link" key={m.discordId}>
                {bulkable && <input type="checkbox" className="pick" aria-label={`בחירה: ${m.niceName}`} checked={picked.has(m.discordId)} onChange={() => toggle(m.discordId)} />}
                <span aria-label={ACTIVITY[m.activity]} title={ACTIVITY[m.activity]}>{ACTIVITY_ICON[m.activity]}</span>
                <div className="grow">
                  <Link className="title" to={`/admin/staff/${m.discordId}`}>{m.niceName}</Link>
                  <div className="meta">{m.rankName}{m.activityPct !== null && !m.notSlot ? ` · ${m.activityPct}%` : ""}</div>
                </div>
                <div className="flags">
                  {m.onLeave && <Tag tone="info">🗓️ בהיעדרות</Tag>}
                  {m.held && <Tag tone="warning">⏸️ קידום מעוכב</Tag>}
                  {m.notSlot && <Tag>לא סלוט</Tag>}
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>{staff.isLoading ? "טוען..." : "לא נמצאו חברי צוות שמתאימים לסינון."}</Empty>}
      </Card>
      {picked.size > 0 && <BulkBar people={list.filter((m) => picked.has(m.discordId)).map((m) => ({ id: m.discordId, name: m.niceName }))} onDone={() => setPicked(new Set())} />}
    </>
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
  const [dialog, setDialog] = useState<"warn" | "message" | null>(null);
  const [type, setType] = useState("SINGLE");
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
          <p className="hint">כל אחד מקבל אזהרה נפרדת והודעה פרטית. מי שבדרגה שווה או גבוהה ממך לא יקבל.</p>
        </div>}
        reasonLabel="סיבה" reasonRequired onClose={() => setDialog(null)}
        onConfirm={async (reason) => {
          const failed = await bulk(people, (id) => post(`/admin/staff/${id}/warnings`, { reason, type }), (n) => `ניתנו ${n} אזהרות.`);
          if (!failed.length) onDone();
        }} />
      <ConfirmDialog open={dialog === "message"} tone="info" title={`הודעה פרטית ל-${people.length} חברי צוות`} confirm="שליחה לכולם"
        body={<p>{names}. כל אחד מקבל את ההודעה בפרטי מהבוט, עם השם שלך.</p>}
        reasonLabel="ההודעה" reasonRequired reasonMax={1500} onClose={() => setDialog(null)}
        onConfirm={async (text) => {
          const failed = await bulk(people, (id) => post(`/admin/staff/${id}/message`, { text }), (n) => `ההודעה נשלחה לבוט עבור ${n} חברי צוות.`);
          if (!failed.length) onDone();
        }} />
    </div>
  );
}

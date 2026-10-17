import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { ACTIVITY, ACTIVITY_ICON } from "../../lib/format";
import type { Activity, Rank, StaffRow } from "../../lib/types";
import { Card, Empty, PageHead, Tag, useAction, useCan } from "../../ui";

export const useRanks = () =>
  useQuery({ queryKey: ["config"], queryFn: () => api<{ ranks: Rank[] }>("/admin/config"), select: (d) => d.ranks });

export function StaffList() {
  const [rank, setRank] = useState("");
  const [activity, setActivity] = useState<Activity | "">("");
  const ranks = useRanks();
  const qs = new URLSearchParams({ ...(rank ? { rank } : {}), ...(activity ? { activity } : {}) }).toString();
  const staff = useQuery({ queryKey: ["staff", { rank, activity }], queryFn: () => api<StaffRow[]>(`/admin/staff${qs ? `?${qs}` : ""}`) });
  const can = useCan();
  return (
    <>
      <PageHead title="צוות" sub={staff.data ? `${staff.data.length} חברי צוות` : undefined} />
      {can("staff.add") && <AddStaff ranks={ranks.data ?? []} />}
      <Card className="mt" title="רשימת הצוות" actions={
        <>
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

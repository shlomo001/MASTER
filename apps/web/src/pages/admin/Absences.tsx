import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { day, isoDay, relative } from "../../lib/format";
import { Card, ConfirmDialog, Empty, MemberSelect, PageHead, useAction, useCan } from "../../ui";

type Who = { discordId: string; niceName: string; rankName: string };
export interface AbsencesData {
  current: (Who & { fromDate: string; toDate: string; reason: string | null })[];
  upcoming: (Who & { fromDate: string; toDate: string; reason: string | null })[];
  pending: (Who & { id: string; number: number; fromDate: string; toDate: string; reason: string; createdAt: string })[];
}

export function AbsencesPage() {
  const q = useQuery({ queryKey: ["absences"], queryFn: () => api<AbsencesData>("/admin/absences") });
  const act = useAction();
  const can = useCan()("absences");
  const [deny, setDeny] = useState<{ id: string; number: number } | null>(null);
  const d = q.data;
  return (
    <>
      <PageHead title="היעדרויות" sub="בקשות לאישור, מי בהיעדרות עכשיו ומי בקרוב" />
      <Card tone={d?.pending.length ? "warning" : "success"} title={`📝 בקשות שממתינות לאישור${d ? ` (${d.pending.length})` : ""}`}
        desc="אישור או דחייה כאן מעדכנים גם את הכרטיס בערוץ הבקשות בדיסקורד, והמבקש מקבל הודעה פרטית.">
        {d?.pending.length ? (
          <ul className="rows">
            {d.pending.map((r) => (
              <li className="row row-link" key={r.id}>
                <div className="grow">
                  <div className="title">#{r.number} · <Link className="stretch" to={`/admin/staff/${r.discordId}`}>{r.niceName}</Link> <span className="meta">· {r.rankName}</span></div>
                  <div className="meta">{day(r.fromDate)} עד {day(r.toDate)} · {r.reason}</div>
                  <div className="meta">נשלחה {relative(r.createdAt)}</div>
                </div>
                <div className="btns">
                  {can && <><button className="btn small primary" onClick={() => void act(() => post(`/admin/absence-requests/${r.id}/decide`, { approve: true }), `בקשה #${r.number} אושרה.`)}>אישור</button>
                  <button className="btn small danger" onClick={() => setDeny(r)}>דחייה</button></>}
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>{q.isLoading ? "טוען..." : "אין בקשות שממתינות לאישור."}</Empty>}
      </Card>

      <div className="grid-2 mt">
        <Card tone="info" title={`🗓️ בהיעדרות עכשיו${d ? ` (${d.current.length})` : ""}`}>
          {d?.current.length ? (
            <ul className="rows">
              {d.current.map((l) => (
                <li className="row row-link" key={l.discordId + l.fromDate}>
                  <div className="grow">
                    <Link className="title" to={`/admin/staff/${l.discordId}`}>{l.niceName}</Link>
                    <div className="meta">עד {day(l.toDate)}{l.reason ? ` · ${l.reason}` : ""}</div>
                  </div>
                  {can && <button className="btn small" onClick={() => void act(() => post(`/admin/absences/${l.discordId}/end`), `ההיעדרות של ${l.niceName} הסתיימה.`)}>סיום מוקדם</button>}
                </li>
              ))}
            </ul>
          ) : <Empty>אין כרגע חברי צוות בהיעדרות.</Empty>}
        </Card>
        <Card tone="neutral" title={`בקרוב${d ? ` (${d.upcoming.length})` : ""}`}>
          {d?.upcoming.length ? (
            <ul className="rows">
              {d.upcoming.map((l) => (
                <li className="row row-link" key={l.discordId + l.fromDate}>
                  <div className="grow">
                    <Link className="title" to={`/admin/staff/${l.discordId}`}>{l.niceName}</Link>
                    <div className="meta">{day(l.fromDate)} עד {day(l.toDate)}{l.reason ? ` · ${l.reason}` : ""}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : <Empty>אין היעדרויות מתוכננות.</Empty>}
        </Card>
      </div>

      {can && <AddAbsence />}

      <ConfirmDialog open={!!deny} tone="danger" title={`דחיית בקשה #${deny?.number ?? ""}`} confirm="דחיית הבקשה"
        reasonLabel="סיבה (לא חובה, תישלח למבקש)" onClose={() => setDeny(null)}
        onConfirm={(reason) => act(() => post(`/admin/absence-requests/${deny!.id}/decide`, { approve: false, reason: reason || undefined }), `בקשה #${deny!.number} נדחתה.`)} />
    </>
  );
}

function AddAbsence() {
  const act = useAction();
  const can = useCan()("absences");
  const [form, setForm] = useState({ discordId: "", from: isoDay(), to: isoDay(), reason: "" });
  return (
    <Card className="mt" tone="gold" title="רישום היעדרות ישיר" desc="בלי בקשה, למשל כשמישהו ביקש בעל פה.">
      <form className="form mt" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => post("/admin/absences", form), "ההיעדרות נרשמה.")) setForm({ discordId: "", from: isoDay(), to: isoDay(), reason: "" });
      }}>
        <div className="inline">
          <label className="lbl">חבר צוות<MemberSelect required value={form.discordId} onChange={(discordId) => setForm({ ...form, discordId })} /></label>
          <label className="lbl">מתאריך<input type="date" required value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
          <label className="lbl">עד (כולל)<input type="date" required min={form.from} value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></label>
        </div>
        <input placeholder="סיבה (לא חובה)" maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        <div className="btns"><button className="btn primary">רישום היעדרות</button></div>
      </form>
    </Card>
  );
}

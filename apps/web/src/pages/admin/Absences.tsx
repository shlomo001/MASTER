import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { day, isoDay, relative } from "../../lib/format";
import { Card, DiscordId, ConfirmDialog, Empty, MemberSelect, PageHead, useAction, useBulk, useCan } from "../../ui";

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
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [denyAll, setDenyAll] = useState(false);
  const bulk = useBulk();
  const d = q.data;
  // רק בקשות שעדיין ממתינות (אחרי רענון, בקשה שטופלה יוצאת מהבחירה)
  const chosen = (d?.pending ?? []).filter((r) => picked.has(r.id));
  const people = chosen.map((r) => ({ id: r.id, name: `#${r.number} ${r.niceName}` }));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = !!d?.pending.length && d.pending.every((r) => picked.has(r.id));
  return (
    <>
      <PageHead title="היעדרויות" sub="רישום ישיר למעלה, ומתחתיו בקשות לאישור, מי בהיעדרות עכשיו ומי בקרוב" />
      {can && <AddAbsence />}
      <Card className={can ? "mt" : undefined} tone={d?.pending.length ? "warning" : "success"} title={`📝 בקשות שממתינות לאישור${d ? ` (${d.pending.length})` : ""}`}
        desc="אישור או דחייה כאן מעדכנים גם את הכרטיס בערוץ הבקשות בדיסקורד, והמבקש מקבל הודעה פרטית."
        actions={can && (d?.pending.length ?? 0) > 1 && (
          <label className="inline-check"><input type="checkbox" className="pick" checked={allPicked}
            onChange={() => setPicked(allPicked ? new Set() : new Set(d!.pending.map((r) => r.id)))} /> בחירת כולן</label>
        )}>
        {d?.pending.length ? (
          <ul className="rows">
            {d.pending.map((r) => (
              <li className="row row-link" key={r.id}>
                {can && <input type="checkbox" className="pick" aria-label={`בחירה: בקשה #${r.number}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />}
                <div className="grow">
                  <div className="title">#{r.number} · <Link className="stretch" to={`/admin/staff/${r.discordId}`}>{r.niceName}</Link> <span className="meta">· {r.rankName}</span> <DiscordId id={r.discordId} /></div>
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
        {can && chosen.length > 0 && (
          <div className="bulk-bar" role="region" aria-label="פעולה על הבקשות המסומנות">
            <div className="grow"><strong>נבחרו {chosen.length}</strong></div>
            <button className="btn small primary" onClick={async () => {
              const failed = await bulk(people, (id) => post(`/admin/absence-requests/${id}/decide`, { approve: true }), (n) => `אושרו ${n} בקשות.`);
              if (!failed.length) setPicked(new Set());
            }}>אישור המסומנות</button>
            <button className="btn small danger" onClick={() => setDenyAll(true)}>דחיית המסומנות</button>
            <button className="btn small" onClick={() => setPicked(new Set())}>ניקוי</button>
          </div>
        )}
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
                    <DiscordId id={l.discordId} />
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
                    <DiscordId id={l.discordId} />
                  </div>
                </li>
              ))}
            </ul>
          ) : <Empty>אין היעדרויות מתוכננות.</Empty>}
        </Card>
      </div>

      <ConfirmDialog open={denyAll} tone="danger" title={`דחיית ${chosen.length} בקשות`} confirm="דחיית כולן"
        body={<p>{people.map((p) => p.name).join(", ")}</p>}
        reasonLabel="סיבה (לא חובה, תישלח לכל המבקשים)" onClose={() => setDenyAll(false)}
        onConfirm={async (reason) => {
          const failed = await bulk(people, (id) => post(`/admin/absence-requests/${id}/decide`, { approve: false, reason: reason || undefined }), (n) => `נדחו ${n} בקשות.`);
          if (!failed.length) setPicked(new Set());
        }} />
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
    <Card tone="gold" title="➕ רישום היעדרות ישיר" desc="בלי בקשה, למשל כשמישהו ביקש בעל פה.">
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

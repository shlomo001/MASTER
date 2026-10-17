import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, post } from "../../lib/api";
import { day, daysLeft } from "../../lib/format";
import type { BlacklistRow } from "../../lib/types";
import { Card, ConfirmDialog, DurationPicker, Empty, errText, PageHead, Tag, useAction, type DurationValue, useCan, LockButton, LockCheck, LockTag, useStaff } from "../../ui";
import { useRanks } from "./StaffList";

/** רשימה שחורה: חסימה מחזרה לצוות (לא מהשרת). טבלה עם זמנים, הוספה לפי Discord ID והורדה גם לפני הזמן. */
export function BlacklistPage() {
  const q = useQuery({ queryKey: ["blacklist"], queryFn: () => api<BlacklistRow[]>("/admin/blacklist") });
  const ranks = useRanks();
  const act = useAction();
  const [lift, setLift] = useState<BlacklistRow | null>(null);
  const can = useCan();
  const staff = useStaff();
  const names = Object.fromEntries((staff.data ?? []).map((m) => [m.discordId, m.niceName]));
  const rankName = (k: string) => ranks.data?.find((r) => r.key === k)?.displayName ?? k;
  return (
    <>
      <PageHead title="רשימה שחורה" sub="מי שחסום לא נכנס לצוות בשום דרך. אם יקבל רול דרגה, הבוט יוריד אותו." />
      {can("blacklist") && <AddBlacklist />}
      <Card className="mt" tone="danger" title={`⛔ חסומים${q.data ? ` (${q.data.length})` : ""}`}>
        {q.data?.length ? (
          <ul className="rows">
            {q.data.map((r) => (
              <li className="row" key={r.id}>
                <div className="grow">
                  <div className="title">#{r.number} · {r.name ?? "משתמש"} {r.staffRank && <Tag>היה {rankName(r.staffRank)}</Tag>} <LockTag l={r} names={names} /></div>
                  <div className="meta">Discord ID: <span className="num" dir="ltr">{r.discordId}</span></div>
                  <div className="meta">{r.reason}</div>
                  <div className="meta">
                    {r.expiresAt ? <>עד {day(r.expiresAt)} · {daysLeft(r.daysLeft)}</> : "לתמיד"} · מאז {day(r.createdAt)}
                  </div>
                </div>
                <div className="btns">
                  <LockButton kind="blacklist" discordId={r.discordId} locked={r.locked} />
                  {can("blacklist") && <button className="btn small" onClick={() => setLift(r)}>הורדה מהרשימה</button>}
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>{q.isLoading ? "טוען..." : "הרשימה השחורה ריקה."}</Empty>}
      </Card>
      <ConfirmDialog open={!!lift} title={`הורדה מהרשימה השחורה · #${lift?.number ?? ""}`} confirm="הורדה מהרשימה" reasonLabel="סיבת ההורדה (לא חובה)"
        body={<p>אפשר יהיה להכניס אותו לצוות מיד. הרשומה נשמרת בהיסטוריה.</p>}
        onClose={() => setLift(null)} onConfirm={(why) => act(() => post(`/admin/blacklist/${lift!.discordId}/lift`, { why: why || undefined }), "הורד מהרשימה השחורה.")} />
    </>
  );
}

function AddBlacklist() {
  const act = useAction();
  const [id, setId] = useState("");
  const [d, setD] = useState<DurationValue>({ duration: "month" });
  const [reason, setReason] = useState("");
  const [lock, setLock] = useState(false);
  const [check, setCheck] = useState<string | null>(null);
  return (
    <Card tone="gold" title="חסימה" desc="לפי Discord ID, גם של מי שכבר לא בשרת. חבר צוות נחסם קודם, ואז מוסר מהצוות, מוצא מהשרת והחדר האישי שלו נמחק.">
      <form className="form mt" onSubmit={async (e) => {
        e.preventDefault();
        const ok = await act(async () => {
          const r = await post<{ number: number; removedFromStaff: boolean }>("/admin/blacklist", { discordId: id, reason, ...d, ...(lock ? { lock } : {}) });
          if (r.removedFromStaff) setCheck("הוא היה בצוות: הוסר. הרולים, ה-Kick ומחיקת החדר האישי יתבצעו בדיסקורד בעוד כמה שניות.");
        }, "נוסף לרשימה השחורה.");
        if (ok) { setId(""); setReason(""); setLock(false); }
      }}>
        <div className="inline">
          <label className="lbl">Discord ID<input inputMode="numeric" pattern="\d{17,20}" required value={id} onChange={(e) => { setId(e.target.value.trim()); setCheck(null); }} placeholder="קליק ימני על המשתמש ← Copy User ID" /></label>
        </div>
        <DurationPicker value={d} onChange={setD} />
        <label className="lbl">סיבה<textarea required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <LockCheck kind="blacklist" value={lock} onChange={setLock} />
        <div className="btns">
          <button className="btn danger">חסימה</button>
          <button type="button" className="btn" disabled={!/^\d{17,20}$/.test(id)} onClick={async () => {
            try {
              const r = await api<{ active: { number: number; expiresAt: string | null; reason: string } | null; total: number }>(`/admin/blacklist/${id}`);
              setCheck(r.active ? `חסום (#${r.active.number}) ${r.active.expiresAt ? `עד ${day(r.active.expiresAt)}` : "לתמיד"}: ${r.active.reason}` : `לא חסום.${r.total ? ` היו לו ${r.total} חסימות בעבר.` : ""}`);
            } catch (e) { setCheck(errText(e)); }
          }}>בדיקה</button>
        </div>
        {check && <p className="hint" role="status">{check}</p>}
      </form>
    </Card>
  );
}

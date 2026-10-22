import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { day, daysLeft } from "../../lib/format";
import type { RankHoldRow } from "../../lib/types";
import { Card, DiscordId, ConfirmDialog, DurationPicker, Empty, LockButton, LockCheck, LockTag, MemberSelect, PageHead, useAction, type DurationValue, useCan, useStaff } from "../../ui";

/** עיכובי דרגה: טבלת המעוכבים עם זמנים, עיכוב חדש והסרה גם לפני הזמן. */
export function RankHoldsPage() {
  const q = useQuery({ queryKey: ["rankholds"], queryFn: () => api<RankHoldRow[]>("/admin/rankholds") });
  const act = useAction();
  const can = useCan();
  const staff = useStaff();
  const names = Object.fromEntries((staff.data ?? []).map((m) => [m.discordId, m.niceName]));
  const [lift, setLift] = useState<RankHoldRow | null>(null);
  return (
    <>
      <PageHead title="עיכובי דרגה" sub="בזמן עיכוב אין קידום. הורדה בדרגה נשארת מותרת." />
      {can("rankhold") && <AddHold />}
      <Card className="mt" tone="warning" title={`⏸️ מעוכבים${q.data ? ` (${q.data.length})` : ""}`}>
        {q.data?.length ? (
          <ul className="rows">
            {q.data.map((h) => (
              <li className="row row-link" key={h.id}>
                <div className="grow">
                  <div className="title">#{h.number} · <Link className="stretch" to={`/admin/staff/${h.discordId}`}>{h.niceName}</Link> <span className="meta">· {h.rankName}</span> <LockTag l={h} names={names} /> <DiscordId id={h.discordId} /></div>
                  <div className="meta">{h.reason}</div>
                  <div className="meta">{h.expiresAt ? <>עד {day(h.expiresAt)} · {daysLeft(h.daysLeft)}</> : "לתמיד"} · מאז {day(h.createdAt)}</div>
                </div>
                <div className="btns">
                  <LockButton kind="rankholds" discordId={h.discordId} locked={h.locked} />
                  {can("rankhold") && <button className="btn small" onClick={() => setLift(h)}>הסרת העיכוב</button>}
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>{q.isLoading ? "טוען..." : "אין עיכובי דרגה פעילים."}</Empty>}
      </Card>
      <ConfirmDialog open={!!lift} title={`הסרת עיכוב · ${lift?.niceName ?? ""}`} confirm="הסרת העיכוב" reasonLabel="סיבת ההסרה (לא חובה)"
        body={<p>הוא יחזור מיד לחישוב הזכאות לקידום ויקבל הודעה פרטית.</p>}
        onClose={() => setLift(null)} onConfirm={(why) => act(() => post(`/admin/rankholds/${lift!.discordId}/lift`, { why: why || undefined }), "עיכוב הדרגה הוסר.")} />
    </>
  );
}

function AddHold() {
  const act = useAction();
  const [id, setId] = useState("");
  const [d, setD] = useState<DurationValue>({ duration: "2weeks" });
  const [reason, setReason] = useState("");
  const [lock, setLock] = useState(false);
  return (
    <Card tone="gold" title="עיכוב קידום" desc="חבר הצוות מקבל הודעה פרטית עם הסיבה ועד מתי.">
      <form className="form mt" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => post("/admin/rankholds", { discordId: id, reason, ...d, ...(lock ? { lock } : {}) }), "הקידום עוכב ונשלחה לו הודעה פרטית.")) { setId(""); setReason(""); setLock(false); }
      }}>
        <label className="lbl">חבר צוות<MemberSelect required value={id} onChange={setId} /></label>
        <DurationPicker value={d} onChange={setD} />
        <label className="lbl">סיבה<textarea required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <LockCheck kind="rankhold" value={lock} onChange={setLock} />
        <div className="btns"><button className="btn primary">עיכוב הקידום</button></div>
      </form>
    </Card>
  );
}

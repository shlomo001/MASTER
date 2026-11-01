import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { Card, DiscordId, ConfirmDialog, Empty, PageHead, Tag, useCan } from "../../ui";
import { usePromote } from "./promote";

interface Candidate {
  discordId: string; niceName: string; rankName: string; nextRank: string; nextRankName: string; daysInRank: number; note: string | null;
}

/** זכאים לקידום: פעיל, עבר זמן מינימום בדרגה, בלי אזהרות, לא בהיעדרות, לא "לא סלוט", בלי עיכוב דרגה. */
export function PromoPage() {
  const q = useQuery({ queryKey: ["promo"], queryFn: () => api<Candidate[]>("/admin/promo") });
  const { promote: doPromote, dialog } = usePromote();
  const canPromote = useCan()("staff.rank");
  const [promote, setPromote] = useState<Candidate | null>(null);
  const [notes, setNotes] = useState("");
  return (
    <>
      <PageHead title="קידומים" sub="מי זכאי לקידום עכשיו. לחיצה על שורה פותחת את העמוד של חבר הצוות." />
      <Card tone="gold" title={`⬆️ זכאים לקידום${q.data ? ` (${q.data.length})` : ""}`}
        desc="זכאי: פעיל, עבר את זמן המינימום בדרגה, בלי אזהרות פעילות, לא בהיעדרות, לא מסומן לא סלוט, ובלי עיכוב דרגה.">
        {q.data?.length ? (
          <ul className="rows mt">
            {q.data.map((c) => (
              <li className="row row-link" key={c.discordId}>
                <div className="grow">
                  <Link className="title" to={`/admin/staff/${c.discordId}`}>{c.niceName}</Link>
                  <div className="meta">{c.rankName} ← {c.nextRankName} · {c.daysInRank} ימים בדרגה</div>
                  <DiscordId id={c.discordId} />
                  {c.note && <div className="meta"><Tag tone="warning">⚠️ {c.note}</Tag></div>}
                </div>
                {canPromote && <button className="btn small primary" onClick={() => setPromote(c)}>קידום ל{c.nextRankName}</button>}
              </li>
            ))}
          </ul>
        ) : <Empty>{q.isLoading ? "טוען..." : "אין כרגע חברי צוות שזכאים לקידום."}</Empty>}
        <p className="hint mt">קידום לפני הזמן הנדרש: רק באישור חריג של ההנהלה.</p>
      </Card>
      <ConfirmDialog open={!!promote} tone="success" title={`קידום של ${promote?.niceName ?? ""}`} confirm={`קידום ל${promote?.nextRankName ?? ""}`}
        body={<div className="form">
          <p>{promote?.rankName} ← <strong>{promote?.nextRankName}</strong>. הרול, הכינוי והחדר יתעדכנו בדיסקורד, והוא יקבל הודעה פרטית.</p>
          {promote?.note && <p><Tag tone="warning">⚠️ {promote.note}</Tag></p>}
          <label className="lbl">הערות (אין? לכתוב xxx)<input required maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        </div>}
        reasonLabel="סיבת הקידום" reasonRequired reasonMax={500}
        onClose={() => { setPromote(null); setNotes(""); }}
        onConfirm={(reason) => doPromote(promote!.discordId, promote!.nextRank, `${promote!.niceName} קודם ל${promote!.nextRankName}.`, { reason, notes })} />
      {dialog}
    </>
  );
}

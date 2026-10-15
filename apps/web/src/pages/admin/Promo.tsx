import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { Card, Empty, PageHead, Tag } from "../../ui";

interface Candidate { discordId: string; niceName: string; rankName: string; nextRankName: string; daysInRank: number; note: string | null }

/** זכאים לקידום: פעיל, עבר זמן מינימום בדרגה, בלי אזהרות, לא בהיעדרות, לא "לא סלוט", בלי עיכוב דרגה. */
export function PromoPage() {
  const q = useQuery({ queryKey: ["promo"], queryFn: () => api<Candidate[]>("/admin/promo") });
  return (
    <>
      <PageHead title="קידומים" sub="מי זכאי לקידום עכשיו. את הקידום עצמו עושים בעמוד של חבר הצוות." />
      <Card tone="gold" title={`⬆️ זכאים לקידום${q.data ? ` (${q.data.length})` : ""}`}
        desc="זכאי: פעיל, עבר את זמן המינימום בדרגה, בלי אזהרות פעילות, לא בהיעדרות, לא מסומן לא סלוט, ובלי עיכוב דרגה.">
        {q.data?.length ? (
          <ul className="rows mt">
            {q.data.map((c) => (
              <li className="row" key={c.discordId}>
                <div className="grow">
                  <Link className="title" to={`/admin/staff/${c.discordId}`}>{c.niceName}</Link>
                  <div className="meta">{c.rankName} ← {c.nextRankName} · {c.daysInRank} ימים בדרגה</div>
                  {c.note && <div className="meta"><Tag tone="warning">⚠️ {c.note}</Tag></div>}
                </div>
                <Link className="btn small" to={`/admin/staff/${c.discordId}`}>לעמוד שלו</Link>
              </li>
            ))}
          </ul>
        ) : <Empty>{q.isLoading ? "טוען..." : "אין כרגע חברי צוות שזכאים לקידום."}</Empty>}
        <p className="hint mt">קידום לפני הזמן הנדרש: רק באישור חריג של ההנהלה.</p>
      </Card>
    </>
  );
}

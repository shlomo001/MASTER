import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { day, SCORE } from "../../lib/format";
import type { Warning } from "../../lib/types";
import { Card, DiscordId, ConfirmDialog, Empty, ExportButton, PageHead, Tag, useAction, useCan } from "../../ui";

interface Row { discordId: string; niceName: string; rankName: string; weight: number; score: number; warnings: Warning[] }

/** כל האזהרות הפעילות, מקובצות לפי אדם, מהגרוע לטוב. */
export function WarningsPage() {
  const q = useQuery({ queryKey: ["warnings"], queryFn: () => api<Row[]>("/admin/warnings") });
  const act = useAction();
  const can = useCan()("warnings");
  const [remove, setRemove] = useState<{ id: string; number: number } | null>(null);
  const total = q.data?.reduce((n, r) => n + r.warnings.length, 0) ?? 0;
  return (
    <>
      <PageHead title="אזהרות" sub={q.data ? `${total} אזהרות פעילות אצל ${q.data.length} חברי צוות` : undefined} actions={<ExportButton kind="warnings" label="כל האזהרות לאקסל" />} />
      {q.data?.length ? q.data.map((r) => (
        <Card key={r.discordId} tone={r.score >= 3 ? "danger" : "warning"}
          title={<Link to={`/admin/staff/${r.discordId}`}>{r.niceName}</Link>}
          actions={<><DiscordId id={r.discordId} /><span className="meta">{r.rankName}</span><Tag tone={r.score >= 3 ? "danger" : "warning"}>ציון {SCORE[r.score] ?? r.score} · משקל {r.weight}</Tag></>}>
          <ul className="rows">
            {r.warnings.map((w) => (
              <li className="row" key={w.id}>
                <div className="grow">
                  <div className="title">#{w.number} · {w.typeLabel}</div>
                  <div className="meta">{w.reason}</div>
                  <div className="meta">ניתנה {day(w.issuedAt)} · {w.expiresAt ? `בתוקף עד ${day(w.expiresAt)}` : "ללא תפוגה"}</div>
                </div>
                {can && <button className="btn small" onClick={() => setRemove(w)}>הסרה</button>}
              </li>
            ))}
          </ul>
        </Card>
      )) : <Card tone="success" desc={q.isLoading ? "טוען..." : "אין אזהרות פעילות בצוות. 🎉"} />}
      <ConfirmDialog open={!!remove} title={`הסרת אזהרה #${remove?.number ?? ""}`} confirm="הסרת האזהרה" reasonLabel="סיבת ההסרה (לא חובה)"
        onClose={() => setRemove(null)} onConfirm={(why) => act(() => post(`/admin/warnings/${remove!.id}/remove`, { why: why || undefined }), "האזהרה הוסרה ונשלחה לו הודעה פרטית.")} />
    </>
  );
}


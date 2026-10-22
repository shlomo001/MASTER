import { useInfiniteQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../../lib/api";
import { moment, relative } from "../../lib/format";
import type { LogPage } from "../../lib/types";
import { Card, DiscordId, Empty, ExportButton, MemberSelect, PageHead } from "../../ui";

const GROUPS = [
  { value: "", name: "כל הפעולות" },
  { value: "staff", name: "צוות, דרגות והודעות" },
  { value: "warn", name: "אזהרות" },
  { value: "leave", name: "היעדרויות" },
  { value: "rankhold", name: "עיכובי דרגה" },
  { value: "blacklist", name: "רשימה שחורה" },
  { value: "system", name: "הגדרות ומערכת" },
];
const SOURCE = { DISCORD: "מדיסקורד", WEB: "מהאתר", SYSTEM: "אוטומטי", IMPORT: "ייבוא" } as const;

/** יומן הפעולות: מי עשה מה, למי ומתי. אותו נוסח כמו בערוצי הלוג בדיסקורד */
export function LogPage() {
  const [params, setParams] = useSearchParams();
  const member = params.get("member") ?? "";
  const group = params.get("group") ?? "";
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };
  const q = useInfiniteQuery({
    queryKey: ["log", { member, group }],
    initialPageParam: "",
    queryFn: ({ pageParam }) => api<LogPage>(`/admin/log?${new URLSearchParams({
      ...(member ? { member } : {}), ...(group ? { group } : {}), ...(pageParam ? { before: pageParam } : {}),
    })}`),
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.rows) ?? [];
  return (
    <>
      <PageHead title="יומן פעולות" sub="מי עשה מה, למי ומתי. מהאתר, מהבוט ואוטומטית." actions={<ExportButton kind="log" />} />
      <Card title="סינון" className="filters">
        <div className="inline">
          <label className="lbl">סוג פעולה
            <select value={group} onChange={(e) => set("group", e.target.value)}>
              {GROUPS.map((g) => <option key={g.value} value={g.value}>{g.name}</option>)}
            </select>
          </label>
          <label className="lbl">חבר צוות (עליו או שלו)
            <MemberSelect value={member} onChange={(v) => set("member", v)} placeholder="כל חברי הצוות" />
          </label>
        </div>
      </Card>
      <Card className="mt" title={`📜 פעולות${rows.length ? ` (${rows.length}${q.hasNextPage ? "+" : ""})` : ""}`}>
        {rows.length ? (
          <ul className="rows log">
            {rows.map((r) => (
              <li className="row" key={r.id}>
                <div className="grow">
                  <div className="title">{r.title}
                    {r.target && <> · {r.target.name
                      ? <><Link to={`/admin/staff/${r.target.id}`}>{r.target.name}</Link> {/^\d{17,20}$/.test(r.target.id) && <DiscordId id={r.target.id} />}</>
                      : /^\d{17,20}$/.test(r.target.id) ? <DiscordId id={r.target.id} /> : <span className="num">{r.target.id}</span>}</>}
                  </div>
                  {r.fields.length > 0 && (
                    <div className="meta">{r.fields.map((f) => <span key={f.name} className="log-field"><strong>{f.name}:</strong> {f.value}</span>)}</div>
                  )}
                  <div className="meta">
                    <span title={moment(r.at)}>{relative(r.at)}</span> · על ידי <strong>{r.actor.name ?? r.actor.id}</strong>{/^\d{17,20}$/.test(r.actor.id) && <> <DiscordId id={r.actor.id} /></>} · {SOURCE[r.source]}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty>{q.isLoading ? "טוען..." : "אין פעולות שמתאימות לסינון."}</Empty>}
        {q.hasNextPage && (
          <div className="btns mt"><button className="btn" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>{q.isFetchingNextPage ? "טוען..." : "טעינת פעולות קודמות"}</button></div>
        )}
      </Card>
    </>
  );
}

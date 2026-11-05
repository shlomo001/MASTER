import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../../lib/api";
import { extractDiscordId } from "../../lib/discordId";
import { day, SCORE } from "../../lib/format";
import type { Warning } from "../../lib/types";
import { findStaff } from "../../lib/warning";
import { Card, DiscordId, ConfirmDialog, ExportButton, PageHead, Tag, useAction, useCan, useStaff } from "../../ui";
import { WarningForm } from "./WarningForm";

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
      {can && <QuickWarning />}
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

/** מתן אזהרה בלי להיכנס לעמוד של חבר הצוות: מדביקים ID, רואים את השם, ממלאים את אותו טופס */
function QuickWarning() {
  const staff = useStaff();
  const [input, setInput] = useState("");
  const member = findStaff(staff.data, input);
  return (
    <Card tone="gold" title="מתן אזהרה לפי Discord ID">
      <WarningForm discordId={member?.discordId ?? null} onDone={() => setInput("")}>
        <label className="lbl">Discord ID
          <input inputMode="numeric" dir="ltr" required value={input} onChange={(e) => setInput(e.target.value.trim())}
            onPaste={(e) => { const found = extractDiscordId(e.clipboardData.getData("text")); if (found) { e.preventDefault(); setInput(found); } }}
            placeholder="קליק ימני על המשתמש ← Copy User ID" />
        </label>
        {member ? <p className="hint" role="status">{member.niceName} · {member.rankName}</p>
          : extractDiscordId(input) && staff.data ? <p className="hint" role="alert">ה-ID הזה לא שייך לחבר צוות פעיל.</p> : null}
      </WarningForm>
    </Card>
  );
}


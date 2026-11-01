import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, post } from "../../lib/api";
import { day, daysLeft } from "../../lib/format";
import { extractDiscordId } from "../../lib/discordId";
import type { BlacklistCheck, BlacklistRow } from "../../lib/types";
import { Card, DiscordId, ConfirmDialog, DurationPicker, Empty, errText, PageHead, Tag, useAction, type DurationValue, useCan, LockButton, LockCheck, LockTag, useStaff } from "../../ui";
import { useRanks } from "./StaffList";

/** מה צריך להוריד מהרשימה: מהטבלה או מכרטיס הבדיקה */
type LiftTarget = { discordId: string; number: number };

/**
 * רשימה שחורה: חסימה מחזרה לצוות (לא מהשרת).
 * בדיקה לפי Discord ID: לכל מי שרואה את האתר. הטבלה המלאה, חסימה והורדה: לפי ההרשאות.
 */
export function BlacklistPage() {
  const can = useCan();
  const seeList = can(["blacklist", "blacklist.lock"]);
  const q = useQuery({ queryKey: ["blacklist"], queryFn: () => api<BlacklistRow[]>("/admin/blacklist"), enabled: seeList });
  const ranks = useRanks();
  const act = useAction();
  const [lift, setLift] = useState<LiftTarget | null>(null);
  // ID שעובר מהבדיקה לטופס החסימה
  const [blockId, setBlockId] = useState("");
  const staff = useStaff();
  const names = Object.fromEntries((staff.data ?? []).map((m) => [m.discordId, m.niceName]));
  const rankName = (k: string) => ranks.data?.find((r) => r.key === k)?.displayName ?? k;
  return (
    <>
      <PageHead title="רשימה שחורה" sub="מי שחסום לא נכנס לצוות בשום דרך. אם יקבל רול דרגה, הבוט יוריד אותו." />
      <CheckBlacklist onLift={setLift} onBlock={(id) => { setBlockId(id); document.getElementById("blacklist-add")?.scrollIntoView({ behavior: "smooth" }); }} />
      {can("blacklist") && <AddBlacklist id={blockId} setId={setBlockId} />}
      {seeList && (
        <Card className="mt" tone="danger" title={`⛔ חסומים${q.data ? ` (${q.data.length})` : ""}`}>
          {q.data?.length ? (
            <ul className="rows">
              {q.data.map((r) => (
                <li className="row" key={r.id}>
                  <div className="grow">
                    <div className="title">#{r.number} · {r.name ?? "משתמש"} {r.staffRank && <Tag>היה {rankName(r.staffRank)}</Tag>} <LockTag l={r} names={names} /></div>
                    <DiscordId id={r.discordId} />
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
      )}
      <ConfirmDialog open={!!lift} title={`הורדה מהרשימה השחורה · #${lift?.number ?? ""}`} confirm="הורדה מהרשימה" reasonLabel="סיבת ההורדה (לא חובה)"
        body={<p>אפשר יהיה להכניס אותו לצוות מיד. הרשומה נשמרת בהיסטוריה.</p>}
        onClose={() => setLift(null)} onConfirm={(why) => act(() => post(`/admin/blacklist/${lift!.discordId}/lift`, { why: why || undefined }), "הורד מהרשימה השחורה.")} />
    </>
  );
}

/**
 * תשובת הבדיקה בצורה מלאה תמיד. ה-API בשרת יכול להיות בגרסה ישנה יותר מהאתר
 * (למשל אתר dev מול שרת שעוד לא עודכן), שמחזירה רק { active, total }.
 */
function normalizeCheck(r: Partial<BlacklistCheck>, id: string): BlacklistCheck {
  const a = r.active as (Partial<NonNullable<BlacklistCheck["active"]>> & { expiresAt?: string | null }) | null | undefined;
  const left = a?.expiresAt ? Math.max(0, Math.ceil((+new Date(a.expiresAt) - Date.now()) / 86_400_000)) : null;
  return {
    discordId: r.discordId ?? id,
    name: r.name ?? null,
    user: r.user,
    staff: r.staff ?? null,
    active: a ? {
      ...(a as NonNullable<BlacklistCheck["active"]>),
      daysLeft: a.daysLeft ?? left,
      byName: a.byName ?? null,
      lockedByName: a.lockedByName ?? null,
      locked: a.locked ?? !!a.lockedAt,
    } : null,
    history: r.history ?? [],
    total: r.total ?? r.history?.length ?? 0,
  };
}

const HISTORY_STATUS: Record<BlacklistCheck["history"][number]["status"], { label: string; tone: "danger" | "neutral" | "success" }> = {
  active: { label: "פעילה", tone: "danger" },
  lifted: { label: "הורדה", tone: "success" },
  expired: { label: "פג תוקף", tone: "neutral" },
};

/** בדיקה לפי Discord ID: חסום עכשיו? מי, למה, עד מתי, והיסטוריה */
function CheckBlacklist({ onLift, onBlock }: { onLift: (t: LiftTarget) => void; onBlock: (id: string) => void }) {
  const can = useCan();
  const [input, setInput] = useState("");
  const [id, setId] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const q = useQuery({
    queryKey: ["blacklist-check", id],
    queryFn: async () => normalizeCheck(await api<Partial<BlacklistCheck>>(`/admin/blacklist/${id}`), id!),
    enabled: !!id,
  });
  const r = q.data;
  const name = r ? r.name ?? r.user?.name ?? "משתמש" : "";
  return (
    <Card tone="info" title="🔎 בדיקה לפי Discord ID" desc="מדביקים Discord ID (או תיוג / קישור לפרופיל) ורואים אם הוא ברשימה השחורה, וגם חסימות קודמות.">
      <form className="form mt" onSubmit={(e) => {
        e.preventDefault();
        const found = extractDiscordId(input);
        setBad(!found);
        if (found) { setId(found); setInput(found); if (found === id) void q.refetch(); }
      }}>
        <div className="inline">
          <label className="lbl">Discord ID
            <input inputMode="numeric" dir="ltr" required value={input} onChange={(e) => { setInput(e.target.value); setBad(false); }}
              onPaste={(e) => {
                // הדבקה של תיוג או קישור: נשאר רק המספר
                const found = extractDiscordId(e.clipboardData.getData("text"));
                if (found) { e.preventDefault(); setInput(found); setBad(false); }
              }}
              placeholder="קליק ימני על המשתמש ← Copy User ID" />
          </label>
          <div className="btns"><button className="btn primary" disabled={q.isFetching}>{q.isFetching ? "בודק..." : "בדיקה"}</button></div>
        </div>
        {bad && <p className="hint" role="alert">זה לא Discord ID. צריך מספר של 17 עד 20 ספרות.</p>}
      </form>

      {q.isError && <p className="hint mt" role="alert">{errText(q.error)}</p>}

      {r && !q.isFetching && (
        <div className="mt" role="status">
          {r.user === null && !r.total && !r.staff ? (
            <p className="hint">⚠️ אין בדיסקורד משתמש עם ה-ID <span dir="ltr">{r.discordId}</span>, ואין עליו רישום. כדאי לבדוק שהמספר הועתק נכון.</p>
          ) : r.active ? (
            <Card tone="danger" title={<>⛔ חסום · #{r.active.number}</>}>
              <div className="title">{name} {r.active.staffRank && <Tag>היה {r.history.find((h) => h.id === r.active!.id)?.staffRankName ?? r.active.staffRank}</Tag>} <LockTag l={r.active} names={r.active.lockedBy && r.active.lockedByName ? { [r.active.lockedBy]: r.active.lockedByName } : undefined} /></div>
              <DiscordId id={r.discordId} />
              <div className="meta">סיבה: {r.active.reason}</div>
              <div className="meta">
                {r.active.expiresAt ? <>עד {day(r.active.expiresAt)} · {daysLeft(r.active.daysLeft)}</> : "לתמיד"} · מאז {day(r.active.createdAt)}
                {r.active.byName && <> · נחסם על ידי {r.active.byName}</>}
              </div>
              {can("blacklist") && (
                <div className="btns mt"><button className="btn small" onClick={() => onLift({ discordId: r.discordId, number: r.active!.number })}>הורדה מהרשימה</button></div>
              )}
            </Card>
          ) : (
            <Card tone="success" title="✅ לא חסום">
              <div className="title">{name} {r.staff && <Tag>{r.staff.status === "REMOVED" ? `היה ${r.staff.rankName}` : r.staff.rankName}</Tag>}</div>
              <DiscordId id={r.discordId} />
              {r.user === null && <div className="meta">⚠️ המשתמש לא נמצא בדיסקורד כרגע.</div>}
              {can("blacklist") && (
                <div className="btns mt"><button className="btn small danger" onClick={() => onBlock(r.discordId)}>לחסימה</button></div>
              )}
            </Card>
          )}

          {r.history.filter((h) => h.status !== "active").length > 0 && (
            <div className="mt">
              <div className="title">חסימות קודמות ({r.history.filter((h) => h.status !== "active").length})</div>
              <ul className="rows">
                {r.history.filter((h) => h.status !== "active").map((h) => (
                  <li className="row" key={h.id}>
                    <div className="grow">
                      <div className="title">#{h.number} <Tag tone={HISTORY_STATUS[h.status].tone}>{HISTORY_STATUS[h.status].label}</Tag> {h.staffRankName && <Tag>היה {h.staffRankName}</Tag>}</div>
                      <div className="meta">{h.reason}</div>
                      <div className="meta">
                        {day(h.createdAt)} עד {h.liftedAt ? day(h.liftedAt) : h.expiresAt ? day(h.expiresAt) : "-"}
                        {h.byName && <> · נחסם על ידי {h.byName}</>}
                        {h.status === "lifted" && <> · הורד{h.liftedByName ? ` על ידי ${h.liftedByName}` : ""}{h.liftWhy ? `: ${h.liftWhy}` : ""}</>}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function AddBlacklist({ id, setId }: { id: string; setId: (id: string) => void }) {
  const act = useAction();
  const [d, setD] = useState<DurationValue>({ duration: "month" });
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [approvedBy, setApprovedBy] = useState("");
  const [lock, setLock] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  return (
    <div id="blacklist-add">
      <Card className="mt" tone="gold" title="חסימה" desc="לפי Discord ID, גם של מי שכבר לא בשרת. חבר צוות נחסם קודם, ואז מוסר מהצוות, מוצא מהשרת והחדר האישי שלו נמחק.">
        <form className="form mt" onSubmit={async (e) => {
          e.preventDefault();
          const ok = await act(async () => {
            const r = await post<{ number: number; removedFromStaff: boolean }>("/admin/blacklist", { discordId: id, reason, notes, approvedBy, ...d, ...(lock ? { lock } : {}) });
            if (r.removedFromStaff) setDone("הוא היה בצוות: הוסר. הרולים, ה-Kick ומחיקת החדר האישי יתבצעו בדיסקורד בעוד כמה שניות.");
          }, "נוסף לרשימה השחורה.");
          if (ok) { setId(""); setReason(""); setNotes(""); setApprovedBy(""); setLock(false); }
        }}>
          <div className="inline">
            <label className="lbl">Discord ID<input inputMode="numeric" dir="ltr" pattern="\d{17,20}" required value={id}
              onChange={(e) => { setId(e.target.value.trim()); setDone(null); }}
              onPaste={(e) => { const found = extractDiscordId(e.clipboardData.getData("text")); if (found) { e.preventDefault(); setId(found); } }}
              placeholder="קליק ימני על המשתמש ← Copy User ID" /></label>
          </div>
          <DurationPicker value={d} onChange={setD} />
          <label className="lbl">סיבה<textarea required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <label className="lbl">הערות (אין? לכתוב xxx)<input required maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          <label className="lbl">אישור: Discord ID של מי שאישר
            <input required dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={approvedBy} placeholder="קליק ימני על המשתמש ← Copy User ID"
              onChange={(e) => setApprovedBy(e.target.value.trim())}
              onPaste={(e) => { const found = extractDiscordId(e.clipboardData.getData("text")); if (found) { e.preventDefault(); setApprovedBy(found); } }} />
          </label>
          <LockCheck kind="blacklist" value={lock} onChange={setLock} />
          <div className="btns">
            <button className="btn danger">חסימה</button>
          </div>
          {done && <p className="hint" role="status">{done}</p>}
        </form>
      </Card>
    </div>
  );
}

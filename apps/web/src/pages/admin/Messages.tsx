import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, post } from "../../lib/api";
import { parseIds, STATUS, type CandidateStatus } from "../../lib/candidates";
import {
  applyPreset, BROADCAST_STATUS, EMPTY_AUDIENCE, hasAudience, israelParts, presetOf, quickTimes, toggleRank,
  type Audience, type BroadcastStatus, type Preset,
} from "../../lib/broadcasts";
import { israelToDate } from "../../lib/discordTime";
import { moment, relative } from "../../lib/format";
import { Card, ConfirmDialog, DiscordId, Empty, errText, NoticeCard, PageHead, Tag, useToast } from "../../ui";

interface Rank { key: string; name: string; count: number }
interface Limits { text: number; title: number; recipients: number; aheadDays: number; defaultTitle: string; nameToken: string }
interface Item {
  id: string; number: number; title: string; text: string; audience: string; by: string; createdAt: string; sendAt: string;
  status: BroadcastStatus; sentAt: string | null; cancelledAt: string | null; cancelledBy: string | null; cancelWhy: string | null;
  counts: Record<CandidateStatus, number>;
}
interface Data { ranks: Rank[]; mgmtCount: number; canMgmt: boolean; list: Item[]; limits: Limits }
interface Person {
  discordId: string; name: string; kind: "staff" | "mgmt" | null; rankName: string | null; onLeave: boolean; skip: string | null;
}
interface Detail extends Omit<Item, "counts"> {
  showSender: boolean;
  recipients: { discordId: string; name: string; kind: string; status: CandidateStatus; error: string | null; attempts: number; sentAt: string | null }[];
}

const PRESETS: { key: Preset; label: string; needsMgmt?: boolean }[] = [
  { key: "staff", label: "👥 כל הצוות" },
  { key: "mgmt", label: "👑 רק הנהלה", needsMgmt: true },
  { key: "all", label: "🌐 כולם כולל הנהלה", needsMgmt: true },
];

/**
 * עמוד ההודעות: הודעה פרטית מהבוט לכמה אנשים בבת אחת.
 * למי: לפי דרגה (אחת או כמה), כל הצוות, ההנהלה, כולם, או Discord ID מודבקים. אפשר לשלב, ולהסיר אנשים מהרשימה.
 * מתי: עכשיו, או בתאריך ושעה בשעון ישראל. את המתוזמנות אפשר לבטל או לשלוח מיד.
 */
export function MessagesPage() {
  const q = useQuery({ queryKey: ["broadcasts"], queryFn: () => api<Data>("/admin/broadcasts") });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <PageHead title="הודעות מהבוט" sub="הודעה פרטית מהבוט לצוות, להנהלה או לרשימה שתדביק. אפשר לשלוח עכשיו או לתזמן לתאריך ושעה." />
      {!q.data ? <Card className="mt" desc={q.isLoading ? "טוען..." : errText(q.error)} /> : <Composer data={q.data} onSent={setOpen} />}
      {open && <DetailCard id={open} onClose={() => setOpen(null)} />}
      {q.data && <History list={q.data.list} open={open} onOpen={setOpen} />}
    </>
  );
}

function Composer({ data, onSent }: { data: Data; onSent: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { limits } = data;
  const [aud, setAud] = useState<Audience>(EMPTY_AUDIENCE);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [showSender, setShowSender] = useState(true);
  const [exclude, setExclude] = useState<string[]>([]);
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState(() => quickTimes()[2] ?? israelParts(new Date()));
  const [confirm, setConfirm] = useState(false);

  // הרשימה מתעדכנת לבד, חצי שנייה אחרי שמפסיקים לשנות (כדי לא לשאול את השרת על כל אות שמודבקת)
  const [debounced, setDebounced] = useState(aud);
  useEffect(() => { const t = setTimeout(() => setDebounced(aud), 500); return () => clearTimeout(t); }, [aud]);
  const preview = useQuery({
    queryKey: ["broadcasts", "preview", debounced],
    queryFn: () => post<{ people: Person[] }>("/admin/broadcasts/preview", { audience: debounced }),
    enabled: hasAudience(debounced),
  });
  const people = hasAudience(debounced) ? preview.data?.people ?? null : [];
  const stale = debounced !== aud || preview.isFetching;
  const send = (people ?? []).filter((p) => !p.skip && !exclude.includes(p.discordId));
  const skipped = (people ?? []).filter((p) => p.skip);
  const removed = (people ?? []).filter((p) => !p.skip && exclude.includes(p.discordId));
  const mgmtIn = send.filter((p) => p.kind === "mgmt").length;

  const sendAt = later ? israelToDate(when.day, when.time) : null;
  const whenError = later && (!sendAt ? "תאריך או שעה לא תקינים" : +sendAt <= Date.now() ? "הזמן שנבחר כבר עבר" : null);
  const quick = quickTimes();
  const preset = presetOf(aud);
  const ids = parseIds(aud.ids).length;
  const ready = !!text.trim() && send.length > 0 && send.length <= limits.recipients && !stale && !whenError;
  const firstName = send[0]?.name ?? "ישראל";

  const set = (patch: Partial<Audience>) => setAud({ ...aud, ...patch });
  const toggle = (id: string) => setExclude(exclude.includes(id) ? exclude.filter((x) => x !== id) : [...exclude, id]);

  return (
    <div className="grid-2 mt">
      <Card title="📨 הודעה חדשה">
        <div className="form">
          <div className="lbl">למי
            <div className="chips">
              {PRESETS.filter((p) => !p.needsMgmt || data.canMgmt).map((p) => (
                <button key={p.key} type="button" className="chip" aria-pressed={preset === p.key}
                  onClick={() => setAud(preset === p.key ? { ...aud, allStaff: false, mgmt: false } : applyPreset(aud, p.key))}>{p.label}</button>
              ))}
            </div>
          </div>
          <div className="lbl">או לפי דרגות (אפשר כמה)
            <div className="chips">
              {data.ranks.map((r) => (
                <button key={r.key} type="button" className="chip" aria-pressed={aud.allStaff || aud.ranks.includes(r.key)}
                  onClick={() => setAud(toggleRank(aud.allStaff ? { ...aud, ranks: data.ranks.map((x) => x.key) } : aud, r.key))}>
                  {r.name} <span className="hint">({r.count})</span>
                </button>
              ))}
            </div>
          </div>
          {data.canMgmt ? (
            <label className="check"><input type="checkbox" checked={aud.mgmt} onChange={(e) => set({ mgmt: e.target.checked })} /> גם להנהלה ({data.mgmtCount})</label>
          ) : <p className="hint">אין לך הרשאה לשלוח להנהלה. אפשר לבקש אותה מהבעלים בעמוד ההרשאות.</p>}
          <label className="lbl">ועוד אנשים לפי Discord ID (לא חובה)
            <textarea dir="ltr" rows={3} value={aud.ids} onChange={(e) => set({ ids: e.target.value })} placeholder={"930459989838016592\n1276276799529291798"} />
          </label>
          {ids > 0 && <p className="hint">נמצאו {ids} מזהים. רק מי שבצוות או בהנהלה יקבל.</p>}
          <label className="check"><input type="checkbox" checked={aud.skipOnLeave} onChange={(e) => set({ skipOnLeave: e.target.checked })} /> לא לשלוח למי שבהיעדרות</label>

          <label className="lbl">כותרת
            <input value={title} maxLength={limits.title} onChange={(e) => setTitle(e.target.value)} placeholder={limits.defaultTitle} />
          </label>
          <label className="lbl">ההודעה
            <textarea rows={8} value={text} maxLength={limits.text} onChange={(e) => setText(e.target.value)} placeholder="מה לשלוח" />
          </label>
          <div className="btns">
            <span className="hint">{text.length} / {limits.text}</span>
            <button type="button" className="btn small" onClick={() => setText(`${text}${text && !text.endsWith(" ") ? " " : ""}${limits.nameToken}`)}>➕ שם הנמען</button>
            <span className="hint">{limits.nameToken} מוחלף בשם של כל אחד</span>
          </div>
          <label className="check"><input type="checkbox" checked={showSender} onChange={(e) => setShowSender(e.target.checked)} /> להציג מי שלח</label>

          <div className="lbl">מתי
            <div className="chips">
              <button type="button" className="chip" aria-pressed={!later} onClick={() => setLater(false)}>עכשיו</button>
              <button type="button" className="chip" aria-pressed={later} onClick={() => setLater(true)}>⏰ בזמן מסוים</button>
            </div>
          </div>
          {later && (
            <>
              <div className="chips">
                {quick.map((t) => (
                  <button key={t.label} type="button" className="chip" aria-pressed={when.day === t.day && when.time === t.time} onClick={() => setWhen({ day: t.day, time: t.time })}>{t.label}</button>
                ))}
              </div>
              <div className="btns">
                <label className="lbl">תאריך<input type="date" required value={when.day} min={israelParts(new Date()).day} onChange={(e) => setWhen({ ...when, day: e.target.value })} /></label>
                <label className="lbl">שעה<input type="time" required value={when.time} onChange={(e) => setWhen({ ...when, time: e.target.value })} /></label>
              </div>
              <p className="hint">{whenError ? <span className="error-text">{whenError}</span> : `שעון ישראל · ${sendAt ? `${moment(sendAt)} (${relative(sendAt)})` : ""}`}</p>
            </>
          )}

          <div className="btns">
            <button type="button" className="btn primary" disabled={!ready} onClick={() => setConfirm(true)}>
              {later ? "⏰ תזמון" : "📨 שליחה"} ל-{stale ? "..." : send.length}
            </button>
            {(hasAudience(aud) || text) && (
              <button type="button" className="btn" onClick={() => { setAud(EMPTY_AUDIENCE); setExclude([]); setText(""); setTitle(""); }}>ניקוי</button>
            )}
          </div>
          {send.length > limits.recipients && <p className="error-text">אפשר לשלוח לעד {limits.recipients} אנשים בכל הודעה</p>}
          {!text.trim() && send.length > 0 && <p className="hint">כתוב את ההודעה כדי לשלוח.</p>}
        </div>
      </Card>

      <div className="stack">
        <div>
          <p className="hint">👀 כך זה ייראה בפרטי (עם השם של {firstName}):</p>
          {text.trim() ? (
            <NoticeCard n={{
              tone: "info", title: title.trim() || limits.defaultTitle,
              description: text.split(limits.nameToken).join(firstName),
              fields: showSender ? [{ name: "נשלח על ידי", value: "אתה" }] : [],
            }} />
          ) : <Card><Empty>ההודעה ריקה.</Empty></Card>}
        </div>
        <Card title={`👥 מי יקבל${people ? ` (${send.length})` : ""}`} tone={skipped.length ? "warning" : send.length ? "success" : undefined}>
          {!hasAudience(aud) ? <Empty>בחר למי לשלוח.</Empty> : !people ? <p className="hint">{preview.error ? errText(preview.error) : "בודק..."}</p> : (
            <>
              <p className="hint">
                {send.length} יקבלו{mgmtIn ? `, מתוכם ${mgmtIn} מההנהלה` : ""}.
                {skipped.length > 0 && ` ${skipped.length} לא יקבלו (הסיבה ליד השם).`}
                {removed.length > 0 && ` ${removed.length} הוסרו ידנית.`}
                {later && " הרשימה נקבעת עכשיו. מי שיצא מהצוות או מההנהלה עד הזמן שנקבע ידולג."}
              </p>
              <ul className="rows">
                {people.map((p) => {
                  const out = exclude.includes(p.discordId);
                  return (
                    <li className="row" key={p.discordId}>
                      <div className="grow">
                        <div className="title"><bdi>{p.name}</bdi></div>
                        <div className="meta">{p.rankName ? <>{p.rankName} · </> : null}<DiscordId id={p.discordId} /></div>
                      </div>
                      <div className="flags">
                        {p.kind === "mgmt" && <Tag tone="gold">הנהלה</Tag>}
                        {p.onLeave && <Tag tone="warning">בהיעדרות</Tag>}
                        {p.skip ? <Tag tone="neutral">{p.skip} · לא יקבל</Tag> : out && <Tag tone="neutral">הוסר</Tag>}
                      </div>
                      {!p.skip && <button type="button" className="btn small" onClick={() => toggle(p.discordId)}>{out ? "החזרה" : "הסרה"}</button>}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Card>
      </div>

      <ConfirmDialog open={confirm} tone="info" title={later ? `תזמון הודעה ל-${send.length}` : `שליחה ל-${send.length}`} confirm={later ? "תזמון" : "שליחה"}
        body={<p>
          {later && sendAt ? `ב-${moment(sendAt)} ` : ""}כל אחד יקבל בפרטי מהבוט את ההודעה "{title.trim() || limits.defaultTitle}".
          {mgmtIn > 0 && ` ${mgmtIn} מהם בהנהלה.`} {later ? "עד אז אפשר לבטל או לשלוח מיד מהרשימה למטה." : "הבוט שולח אחד אחד, ואפשר לראות כאן מי קיבל."}
        </p>}
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          try {
            const r = await post<{ id: string; number: number; queued: number; skipped: unknown[] }>("/admin/broadcasts", {
              title, text, showSender, audience: aud, exclude: removed.map((p) => p.discordId), sendAt: sendAt ? sendAt.toISOString() : null,
            });
            toast("success", later ? `הודעה #${r.number} תוזמנה ל-${sendAt ? moment(sendAt) : ""} (${r.queued} נמענים).` : `הודעה #${r.number}: ${r.queued} הודעות בדרך.`);
            setText(""); setTitle(""); setExclude([]);
            onSent(r.id);
            await qc.invalidateQueries({ queryKey: ["broadcasts"] });
          } catch (e) { toast("danger", errText(e)); }
        }} />
    </div>
  );
}

/** הודעה אחת: סטטוס לכל נמען. מתעדכן לבד כל עוד יש הודעות בדרך */
function DetailCard({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["broadcasts", "detail", id],
    queryFn: () => api<Detail>(`/admin/broadcasts/${id}`),
    refetchInterval: (query) => {
      const d = query.state.data;
      return d && (d.status === "SCHEDULED" || (d.status === "SENT" && d.recipients.some((r) => r.status === "PENDING"))) ? 5_000 : false;
    },
  });
  const b = q.data;
  const pending = b?.status === "SENT" ? b.recipients.filter((r) => r.status === "PENDING").length : 0;
  useEffect(() => { if (b && !pending) void qc.invalidateQueries({ queryKey: ["broadcasts"], exact: true }); }, [b, pending, qc]);
  if (!b) return <Card className="mt" desc={q.isLoading ? "טוען..." : errText(q.error)} />;
  const count = (s: CandidateStatus) => b.recipients.filter((r) => r.status === s).length;
  return (
    <Card className="mt" tone={b.status === "SCHEDULED" || pending ? "info" : count("FAILED") ? "danger" : count("BLOCKED") ? "warning" : "success"}
      title={`📨 הודעה #${b.number} · ${b.title}`} actions={<button className="btn small" onClick={onClose}>סגירה</button>}>
      <div className="flags">
        <Tag tone={BROADCAST_STATUS[b.status].tone}>{BROADCAST_STATUS[b.status].label}</Tag>
        {b.status !== "SCHEDULED" && (Object.keys(STATUS) as CandidateStatus[]).map((s) => count(s) > 0 && <Tag key={s} tone={STATUS[s].tone}>{STATUS[s].label}: {count(s)}</Tag>)}
      </div>
      {b.status === "SCHEDULED" && <p className="hint mt">תישלח ב-{moment(b.sendAt)} ({relative(b.sendAt)}) ל-{count("PENDING")} נמענים.</p>}
      {b.status === "CANCELLED" && b.cancelWhy && <p className="hint mt">{b.cancelWhy}</p>}
      {pending > 0 && <p className="hint mt">הבוט שולח אחד אחד. הדף מתעדכן לבד.</p>}
      <p className="mt field-value">{b.text}</p>
      <ul className="rows mt">
        {b.recipients.map((r) => (
          <li className="row" key={r.discordId}>
            <div className="grow">
              <div className="title"><bdi>{r.name}</bdi>{r.kind === "mgmt" && <> <Tag tone="gold">הנהלה</Tag></>}</div>
              <div className="meta"><DiscordId id={r.discordId} />{r.error && <> · {r.status === "PENDING" && r.attempts ? `ננסה שוב (ניסיון ${r.attempts}): ` : ""}{r.error}</>}</div>
            </div>
            <Tag tone={STATUS[r.status].tone}>{b.status === "SCHEDULED" && r.status === "PENDING" ? "מחכה לזמן" : STATUS[r.status].label}</Tag>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function History({ list, open, onOpen }: { list: Item[]; open: string | null; onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [cancel, setCancel] = useState<Item | null>(null);
  const [now, setNow] = useState<Item | null>(null);
  const scheduled = list.filter((b) => b.status === "SCHEDULED");
  const rest = list.filter((b) => b.status !== "SCHEDULED");
  const act = async (path: string, ok: string) => {
    try { await post(path); toast("success", ok); } catch (e) { toast("danger", errText(e)); }
    await qc.invalidateQueries({ queryKey: ["broadcasts"] });
  };
  const row = (b: Item) => {
    const total = Object.values(b.counts).reduce((x, y) => x + y, 0) - b.counts.SKIPPED;
    return (
      <li className="row" key={b.id}>
        <div className="grow">
          <div className="title">#{b.number} · <bdi>{b.title}</bdi></div>
          <div className="meta">
            {b.status === "SCHEDULED" ? <>⏰ {moment(b.sendAt)} ({relative(b.sendAt)})</> : moment(b.sentAt ?? b.cancelledAt ?? b.createdAt)}
            {b.audience && <> · {b.audience}</>} · {b.text.split("\n")[0]!.slice(0, 60)} · על ידי <DiscordId id={b.by} />
          </div>
        </div>
        <div className="flags">
          {b.status === "SCHEDULED" ? <Tag tone="info">{total} נמענים</Tag> : b.status === "CANCELLED" ? <Tag tone="neutral">בוטלה</Tag>
            : (Object.keys(STATUS) as CandidateStatus[]).map((s) => b.counts[s] > 0 && <Tag key={s} tone={STATUS[s].tone}>{STATUS[s].label}: {b.counts[s]}</Tag>)}
        </div>
        <div className="btns">
          <button className="btn small" disabled={open === b.id} onClick={() => onOpen(b.id)}>פירוט</button>
          {b.status === "SCHEDULED" && <>
            <button className="btn small" onClick={() => setNow(b)}>📨 שליחה עכשיו</button>
            <button className="btn small danger" onClick={() => setCancel(b)}>ביטול</button>
          </>}
        </div>
      </li>
    );
  };
  return (
    <>
      <Card className="mt" title={`⏰ מתוזמנות${scheduled.length ? ` (${scheduled.length})` : ""}`}>
        {!scheduled.length ? <Empty>אין הודעות שמחכות לשליחה.</Empty> : <ul className="rows">{scheduled.map(row)}</ul>}
      </Card>
      <Card className="mt" title="🗂️ הודעות אחרונות">
        {!rest.length ? <Empty>עוד לא נשלחו הודעות מהעמוד הזה.</Empty> : <ul className="rows">{rest.map(row)}</ul>}
      </Card>
      <ConfirmDialog open={!!cancel} tone="danger" title={`ביטול הודעה #${cancel?.number ?? ""}`} confirm="ביטול ההודעה"
        body={<p>ההודעה "{cancel?.title}" לא תישלח לאף אחד. אי אפשר להחזיר אותה, אבל אפשר לכתוב אותה מחדש.</p>}
        onClose={() => setCancel(null)} onConfirm={() => act(`/admin/broadcasts/${cancel!.id}/cancel`, "ההודעה בוטלה")} />
      <ConfirmDialog open={!!now} tone="info" title={`שליחה עכשיו של הודעה #${now?.number ?? ""}`} confirm="שליחה עכשיו"
        body={<p>ההודעה "{now?.title}" תישלח עכשיו במקום ב-{now ? moment(now.sendAt) : ""}.</p>}
        onClose={() => setNow(null)} onConfirm={() => act(`/admin/broadcasts/${now!.id}/send-now`, "ההודעה בדרך")} />
    </>
  );
}

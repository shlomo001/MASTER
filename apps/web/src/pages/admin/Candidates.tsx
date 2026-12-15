import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, put, putFile } from "../../lib/api";
import { IMAGE_TYPES, KIND_LABELS, parseIds, STATUS, type CandidateKind, type CandidateStatus } from "../../lib/candidates";
import { DiscordPreview } from "../../discordPreview";
import { day } from "../../lib/format";
import { Card, ConfirmDialog, DiscordId, Empty, errText, PageHead, Tabs, Tag, useToast } from "../../ui";

interface Template { kind: CandidateKind; text: string; hasImage: boolean; imageVersion: number }
interface Batch {
  id: string; number: number; kind: CandidateKind; text: string; hasImage: boolean; by: string; createdAt: string;
  counts: Record<CandidateStatus, number>;
}
interface BatchDetail extends Omit<Batch, "counts"> {
  messages: { discordId: string; status: CandidateStatus; error: string | null; attempts: number; sentAt: string | null }[];
}
interface Data { templates: Template[]; batches: Batch[]; limits: { text: number; image: number; ids: number } }
interface Person { discordId: string; name: string | null; inServer: boolean | null; blacklisted: boolean }

const imageUrl = (t: Template) => `/api/admin/candidates/templates/${t.kind}/image?v=${t.imageVersion}`;

/**
 * הודעות למועמדים: מדביקים רשימת Discord ID, טקסט ותמונה, והבוט שולח לכל אחד בפרטי.
 * שתי לשוניות (התקבל לצוות, הדרכה), ולכל אחת טקסט ותמונה קבועים שאפשר לשנות. כל השדות לא חובה.
 */
export function CandidatesPage() {
  const q = useQuery({ queryKey: ["candidates"], queryFn: () => api<Data>("/admin/candidates") });
  const [kind, setKind] = useState<CandidateKind>("accepted");
  const [open, setOpen] = useState<string | null>(null);
  const tpl = q.data?.templates.find((t) => t.kind === kind);
  return (
    <>
      <PageHead title="הודעות למועמדים" sub="מדביקים רשימת Discord ID, והבוט שולח לכל אחד הודעה פרטית עם הטקסט והתמונה. כל השדות לא חובה: מה שריק פשוט לא נשלח." />
      <Tabs label="סוג ההודעה" value={kind} onChange={(k) => setKind(k)}
        tabs={[{ key: "accepted", label: "✅ התקבל לצוות" }, { key: "training", label: "🎓 הדרכה" }]} />
      {!q.data || !tpl ? <Card className="mt" desc={q.isLoading ? "טוען..." : errText(q.error)} /> : (
        <Composer key={kind} tpl={tpl} limits={q.data.limits} onSent={(id) => setOpen(id)} />
      )}
      {open && <BatchCard id={open} onClose={() => setOpen(null)} />}
      {q.data && <History batches={q.data.batches.filter((b) => b.kind === kind)} open={open} onOpen={setOpen} />}
    </>
  );
}

function Composer({ tpl, limits, onSent }: { tpl: Template; limits: Data["limits"]; onSent: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [ids, setIds] = useState("");
  const [text, setText] = useState(tpl.text);
  const [withImage, setWithImage] = useState(tpl.hasImage);
  const [people, setPeople] = useState<Person[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const list = parseIds(ids);
  const hasImage = tpl.hasImage && withImage;
  const empty = !text.trim() && !hasImage;
  const tooMany = list.length > limits.ids;
  // הרשימה השתנתה: הבדיקה הקודמת כבר לא נכונה
  useEffect(() => setPeople(null), [ids]);
  useEffect(() => setWithImage(tpl.hasImage), [tpl.hasImage, tpl.imageVersion]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["candidates"] });
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast("success", ok); await refresh(); } catch (e) { toast("danger", errText(e)); } finally { setBusy(false); }
  };
  const check = async () => {
    setChecking(true);
    try { setPeople((await api<{ people: Person[] }>("/admin/candidates/check", { method: "POST", body: { ids } })).people); }
    catch (e) { toast("danger", errText(e)); }
    finally { setChecking(false); }
  };
  const upload = (f: File | undefined) => {
    if (!f) return;
    if (!IMAGE_TYPES.includes(f.type)) return toast("danger", "אפשר להעלות רק PNG, JPG, GIF או WEBP");
    if (f.size > limits.image) return toast("danger", "התמונה גדולה מדי (עד 5MB)");
    void run(() => putFile(`/admin/candidates/templates/${tpl.kind}/image`, f), "התמונה נשמרה");
  };
  const skipped = people?.filter((p) => p.inServer === false || p.blacklisted) ?? [];

  return (
    <div className="grid-2 mt">
      <Card title={`📬 ${KIND_LABELS[tpl.kind]}`}>
        <div className="form">
          <label className="lbl">למי לשלוח (Discord ID, אחד בכל שורה)
            <textarea dir="ltr" rows={6} value={ids} onChange={(e) => setIds(e.target.value)}
              placeholder={"930459989838016592\n1276276799529291798"} />
          </label>
          <p className="hint">
            {list.length ? `נמצאו ${list.length} מזהים` : "אפשר להדביק כמו שזה: מספור, רווחים ושורות ריקות לא מפריעים"}
            {tooMany && <span className="error-text"> · עד {limits.ids} בכל פעם</span>}
          </p>

          <label className="lbl">הטקסט
            <textarea rows={10} value={text} maxLength={limits.text} onChange={(e) => setText(e.target.value)} placeholder="אפשר להשאיר ריק ולשלוח רק תמונה" />
          </label>
          <div className="btns">
            <span className="hint">{text.length} / {limits.text}</span>
            <button type="button" className="btn small" disabled={busy || text === tpl.text}
              onClick={() => void run(() => put(`/admin/candidates/templates/${tpl.kind}`, { text }), "הטקסט נשמר כקבוע ללשונית הזו")}>
              💾 שמירה כטקסט קבוע
            </button>
            {text !== tpl.text && <button type="button" className="btn small" onClick={() => setText(tpl.text)}>חזרה לטקסט הקבוע</button>}
          </div>

          <div className="lbl">תמונה
            {tpl.hasImage ? (
              <div className="cand-image">
                <img src={imageUrl(tpl)} alt="התמונה שתצורף להודעה" />
                <label className="check"><input type="checkbox" checked={withImage} onChange={(e) => setWithImage(e.target.checked)} /> לצרף את התמונה להודעה</label>
              </div>
            ) : <p className="hint">אין תמונה. ההודעה תישלח בלי תמונה.</p>}
            <div className="btns">
              <input ref={file} type="file" accept={IMAGE_TYPES.join(",")} hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
              <button type="button" className="btn small" disabled={busy} onClick={() => file.current?.click()}>🖼️ {tpl.hasImage ? "החלפת תמונה" : "העלאת תמונה"}</button>
              {tpl.hasImage && (
                <button type="button" className="btn small" disabled={busy}
                  onClick={() => void run(() => api(`/admin/candidates/templates/${tpl.kind}/image`, { method: "DELETE" }), "התמונה הוסרה")}>הסרת התמונה</button>
              )}
              <span className="hint">PNG, JPG, GIF או WEBP, עד 5MB. התמונה נשמרת כקבועה ללשונית.</span>
            </div>
          </div>

          <div className="btns">
            <button type="button" className="btn" disabled={!list.length || tooMany || checking} onClick={() => void check()}>{checking ? "בודק..." : "🔎 בדיקת הרשימה"}</button>
            <button type="button" className="btn primary" disabled={!list.length || tooMany || empty || busy} onClick={() => setConfirm(true)}>📨 שליחה ל-{list.length || 0}</button>
          </div>
          {empty && list.length > 0 && <p className="hint">אין מה לשלוח: הטקסט ריק ואין תמונה.</p>}
        </div>
      </Card>

      <div className="stack">
        <Card title="👀 כך זה ייראה בפרטי">
          {empty ? <Empty>ההודעה ריקה.</Empty> : (
            <div className="dc-embed">
              {text.trim() && <DiscordPreview text={text} />}
              {hasImage && <img src={imageUrl(tpl)} alt="" />}
            </div>
          )}
        </Card>
        {people && (
          <Card title={`🔎 בדיקת הרשימה (${people.length})`} tone={skipped.length ? "warning" : "success"}>
            {skipped.length > 0 && <p className="hint">{skipped.length} לא יקבלו: מי שלא בשרת או ברשימה השחורה מדולג.</p>}
            <ul className="rows">
              {people.map((p) => (
                <li className="row" key={p.discordId}>
                  <div className="grow">
                    <div className="title"><bdi>{p.name ?? "לא ידוע"}</bdi></div>
                    <div className="meta"><DiscordId id={p.discordId} /></div>
                  </div>
                  <div className="flags">
                    {p.inServer === true && <Tag tone="success">בשרת</Tag>}
                    {p.inServer === false && <Tag tone="neutral">לא בשרת · ידולג</Tag>}
                    {p.inServer === null && <Tag tone="warning">לא נבדק</Tag>}
                    {p.blacklisted && <Tag tone="danger">⛔ ברשימה השחורה · ידולג</Tag>}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <ConfirmDialog open={confirm} tone="info" title={`שליחה ל-${list.length} מועמדים`} confirm="שליחה"
        body={<p>
          כל אחד יקבל בפרטי מהבוט {text.trim() ? "את הטקסט" : ""}{text.trim() && hasImage ? " ואת " : ""}{hasImage ? "התמונה" : ""}.
          מי שלא בשרת או ברשימה השחורה ידולג. הבוט שולח אחד אחד, ואפשר לראות כאן מי קיבל.
        </p>}
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          try {
            const r = await api<{ id: string; number: number; queued: number; skipped: unknown[] }>("/admin/candidates/send", {
              method: "POST", body: { kind: tpl.kind, ids, text, withImage: hasImage },
            });
            toast("success", `סבב #${r.number}: ${r.queued} הודעות בדרך${r.skipped.length ? `, ${r.skipped.length} דולגו` : ""}.`);
            setIds("");
            onSent(r.id);
            await refresh();
          } catch (e) { toast("danger", errText(e)); }
        }} />
    </div>
  );
}

/** סבב אחד: סטטוס לכל אדם. מתעדכן לבד כל עוד יש הודעות בדרך */
function BatchCard({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["candidates", "batch", id],
    queryFn: () => api<BatchDetail>(`/admin/candidates/batches/${id}`),
    refetchInterval: (query) => (query.state.data?.messages.some((m) => m.status === "PENDING") ? 3_000 : false),
  });
  const b = q.data;
  const pending = b?.messages.filter((m) => m.status === "PENDING").length ?? 0;
  // כשהסבב נגמר: גם הספירה ברשימת הסבבים מתעדכנת
  useEffect(() => { if (b && !pending) void qc.invalidateQueries({ queryKey: ["candidates"], exact: true }); }, [b, pending, qc]);
  if (!b) return <Card className="mt" desc={q.isLoading ? "טוען..." : errText(q.error)} />;
  const count = (s: CandidateStatus) => b.messages.filter((m) => m.status === s).length;
  return (
    <Card className="mt" tone={pending ? "info" : count("FAILED") ? "danger" : count("BLOCKED") ? "warning" : "success"}
      title={`📬 סבב #${b.number} · ${KIND_LABELS[b.kind]}`} actions={<button className="btn small" onClick={onClose}>סגירה</button>}>
      <div className="flags">
        {(Object.keys(STATUS) as CandidateStatus[]).map((s) => count(s) > 0 && <Tag key={s} tone={STATUS[s].tone}>{STATUS[s].label}: {count(s)}</Tag>)}
      </div>
      {pending > 0 && <p className="hint mt">הבוט שולח אחד אחד. הדף מתעדכן לבד.</p>}
      <ul className="rows mt">
        {b.messages.map((m) => (
          <li className="row" key={m.discordId}>
            <div className="grow">
              <div className="title"><DiscordId id={m.discordId} /></div>
              {m.error && <div className="meta">{m.status === "PENDING" ? `ננסה שוב (ניסיון ${m.attempts}): ` : ""}{m.error}</div>}
            </div>
            <Tag tone={STATUS[m.status].tone}>{STATUS[m.status].label}</Tag>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function History({ batches, open, onOpen }: { batches: Batch[]; open: string | null; onOpen: (id: string) => void }) {
  return (
    <Card className="mt" title="🗂️ סבבים אחרונים">
      {!batches.length ? <Empty>עוד לא נשלחו הודעות בלשונית הזו.</Empty> : (
        <ul className="rows">
          {batches.map((b) => (
            <li className="row" key={b.id}>
              <div className="grow">
                <div className="title">סבב #{b.number} · {day(b.createdAt)}</div>
                <div className="meta">
                  {b.text ? b.text.split("\n")[0]!.slice(0, 80) : "(רק תמונה)"}{b.hasImage && b.text ? " · עם תמונה" : ""} · נשלח על ידי <DiscordId id={b.by} />
                </div>
              </div>
              <div className="flags">
                {(Object.keys(STATUS) as CandidateStatus[]).map((s) => b.counts[s] > 0 && <Tag key={s} tone={STATUS[s].tone}>{STATUS[s].label}: {b.counts[s]}</Tag>)}
              </div>
              <button className="btn small" disabled={open === b.id} onClick={() => onOpen(b.id)}>פירוט</button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

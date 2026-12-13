import { Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { api, post } from "../lib/api";
import {
  buildCommand, canCopy, choicesFor, fieldsOf, isOptional, limitState, matches, paramInfo,
  type Cmd, type CommandsData, type FieldLimit, type Param,
} from "../lib/commands";
import { Card, ConfirmDialog, Empty, errText, MeContext, PageHead, Tag, useAction, useToast } from "../ui";

/** "/quest" בתוך טקסט בעברית: הפקודה נשארת משמאל לימין */
export function rich(text: string): ReactNode[] {
  return text.split(/(\/[\w-]+)/g).map((part, i) => (i % 2 ? <bdi key={i} className="inline-cmd" dir="ltr">{part}</bdi> : part));
}

/** הפקודה, כשהשדות שלה מסומנים */
export function CmdCode({ cmd, params }: { cmd: string; params: Param[] }) {
  const parts = cmd.split(/(\{\w+\??\})/g);
  return (
    <code className="cmd-code" dir="ltr">
      {parts.map((p, i) => {
        const m = p.match(/^\{(\w+)(\?)?\}$/);
        if (!m) return <Fragment key={i}>{p}</Fragment>;
        const info = paramInfo(params, m[1]!);
        return <span key={i} className={`ph${m[2] ? " opt" : ""}`} title={m[2] ? `${info.label} (לא חובה)` : info.label}>{info.short || m[1]}</span>;
      })}
    </code>
  );
}

/** בונה הפקודה: ממלאים את השדות ומעתיקים פקודה מוכנה. ה-ID האחרון נשמר בין פקודות */
function Builder({ c, params, lastId, setLastId }: { c: Cmd; params: Param[]; lastId: string; setLastId: (v: string) => void }) {
  const fields = fieldsOf(c.cmd);
  const [vals, setVals] = useState<Record<string, string>>(() => {
    const start: Record<string, string> = {};
    if (fields.includes("id") && !isOptional(c.cmd, "id") && lastId) start.id = lastId;
    return start;
  });
  const toast = useToast();
  const set = (k: string, v: string) => { setVals((s) => ({ ...s, [k]: v })); if (k === "id") setLastId(v); };
  const ok = canCopy(c, vals);
  const text = buildCommand(c.cmd, vals);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast("success", `הועתק: ${text}`); }
    catch { toast("danger", "לא הצלחתי להעתיק. אפשר לסמן ולהעתיק ידנית."); }
  };
  return (
    <div className="builder">
      <div className="form">
        {fields.map((k) => {
          const p = paramInfo(params, k), st = limitState(c.limits?.[k], vals[k] ?? ""), choices = choicesFor(c, params, k);
          return (
            <label key={k} className="lbl">
              <span>{p.label}{isOptional(c.cmd, k) && <span className="hint"> (לא חובה)</span>}</span>
              <input value={vals[k] ?? ""} placeholder={p.placeholder ?? ""} dir={p.ltr ? "ltr" : "auto"} inputMode={p.num ? "numeric" : undefined}
                autoComplete="off" aria-invalid={st?.bad || undefined} className={st?.bad ? "bad" : undefined} onChange={(e) => set(k, e.target.value)} />
              {choices.length > 0 && (
                <span className="chips">
                  {choices.map((o) => <button key={o} type="button" className="chip" aria-pressed={vals[k] === o} onClick={() => set(k, o)}>{o}</button>)}
                </span>
              )}
              {st && <span className={st.bad ? "error-text" : "hint"}>{st.text}</span>}
            </label>
          );
        })}
      </div>
      <div className="builder-out">
        <code className="cmd-code" dir="ltr">{text}</code>
        <button type="button" className="btn primary small" disabled={!ok} onClick={() => void copy()}>העתקה</button>
      </div>
    </div>
  );
}

function CommandRow(props: {
  c: Cmd; params: Param[]; edit: boolean; lastId: string; setLastId: (v: string) => void;
  onEdit: () => void; onHide: () => void; onMove: (dir: -1 | 1) => void;
}) {
  const { c, params } = props;
  const [open, setOpen] = useState(false);
  const hasFields = fieldsOf(c.cmd).length > 0;
  return (
    <li className="row cmd-row">
      <div className="grow">
        <div className="title"><CmdCode cmd={c.cmd} params={params} />{c.alt && <span className="hint"> · גם <bdi dir="ltr">{c.alt}</bdi></span>}</div>
        <div className="meta">{rich(c.description)}</div>
        {c.note && <div className="meta cmd-note">⚠️ {rich(c.note)}</div>}
        {open && <Builder c={c} params={params} lastId={props.lastId} setLastId={props.setLastId} />}
      </div>
      <div className="btns">
        {hasFields && <button type="button" className="btn small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "סגירה" : "בונה פקודה"}</button>}
        {props.edit && (
          <>
            <button type="button" className="btn small" onClick={props.onEdit}>עריכה</button>
            <button type="button" className="btn small" aria-label="למעלה" onClick={() => props.onMove(-1)}>↑</button>
            <button type="button" className="btn small" aria-label="למטה" onClick={() => props.onMove(1)}>↓</button>
            <button type="button" className="btn small" onClick={props.onHide}>הסרה</button>
          </>
        )}
      </div>
    </li>
  );
}

/** קבוצות של פקודות (לפי השדה group), בסדר שבו הן מופיעות */
function grouped(rows: Cmd[]) {
  const out = new Map<string, Cmd[]>();
  for (const c of rows) out.set(c.group, [...(out.get(c.group) ?? []), c]);
  return [...out.entries()];
}

const emptyCmd = (rankKey: string | null): Cmd => ({
  id: "", section: rankKey ? "game" : "tickets", rankKey, group: "", cmd: "", alt: null, description: "", note: null, limits: null, options: null, position: 0,
});

/** עמוד הפקודות: כל חבר צוות רואה את הפקודות של הדרגה שלו ומתחתיה (השרת מסנן). ההנהלה עורכת */
export function CommandsPage() {
  const q = useQuery({ queryKey: ["commands"], queryFn: () => api<CommandsData>("/me/commands") });
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState<Cmd | null>(null);
  const [hide, setHide] = useState<Cmd | null>(null);
  const [lastId, setLastId] = useState("");
  const act = useAction();
  const loc = useLocation();
  const me = useContext(MeContext);
  const seesAll = !!me && (me.owner || me.role === "manager" || !!me.mgmtMember || !!me.mgmtAdmin);
  const d = q.data;
  const hidden = useQuery({
    queryKey: ["content-hidden"], enabled: !!d?.canEdit && edit,
    queryFn: () => api<{ commands: Cmd[] }>("/admin/content/hidden"),
  });
  // קישור מההדרכה (#tickets): גוללים לחלק אחרי שהנתונים הגיעו
  useEffect(() => { if (d && loc.hash) document.getElementById(loc.hash.slice(1))?.scrollIntoView(); }, [d, loc.hash]);
  // מהחיפוש הגלובלי: /commands?q=jail
  useEffect(() => { const v = new URLSearchParams(loc.search).get("q"); if (v) setSearch(v); }, [loc.search]);

  const shown = useMemo(() => d?.commands.filter((c) => matches(c, search)) ?? [], [d, search]);
  const move = (c: Cmd, dir: -1 | 1) => act(() => post(`/admin/content/commands/${c.id}/move`, { dir }), "הסדר עודכן");
  const row = (c: Cmd) => (
    <CommandRow key={c.id} c={c} params={d!.params} edit={edit} lastId={lastId} setLastId={setLastId}
      onEdit={() => setForm(c)} onHide={() => setHide(c)} onMove={(dir) => void move(c, dir)} />
  );
  const list = (rows: Cmd[]) => grouped(rows).map(([g, cs]) => (
    <Fragment key={g || "-"}>
      {g && <h3 className="rep-head">{g}</h3>}
      <ul className="rows">{cs.map(row)}</ul>
    </Fragment>
  ));

  return (
    <>
      <PageHead title="פקודות" sub={`${seesAll ? "כל הפקודות, לפי דרגה." : "הפקודות של הדרגה שלך ושל הדרגות שמתחתיה."} "בונה פקודה" ממלא את השדות ונותן פקודה מוכנה להעתקה.`}
        actions={d?.canEdit && <button type="button" className={`btn${edit ? " primary" : ""}`} aria-pressed={edit} onClick={() => { setEdit(!edit); setForm(null); }}>{edit ? "סיום עריכה" : "עריכה"}</button>} />
      {!d ? <Card desc={q.isLoading ? "טוען..." : errText(q.error)} /> : (
        <>
          <Card>
            <label className="lbl">חיפוש פקודה
              <input type="search" value={search} placeholder="למשל: jail, השתקה, רכב" onChange={(e) => setSearch(e.target.value)} />
            </label>
            {edit && !form && (
              <div className="btns mt">
                <button type="button" className="btn primary small" onClick={() => setForm(emptyCmd(d.ranks[0]?.key ?? null))}>➕ פקודה חדשה</button>
              </div>
            )}
          </Card>
          {edit && form && <CommandForm key={form.id || "new"} initial={form} data={d} onDone={() => setForm(null)} />}
          {d.ranks.map((r) => {
            const rows = shown.filter((c) => c.section === "game" && c.rankKey === r.key);
            return rows.length ? <Card key={r.key} className="mt" title={`פקודות ${r.name} (${rows.length})`}>{list(rows)}</Card> : null;
          })}
          {(() => {
            const rows = shown.filter((c) => c.section === "tickets");
            return rows.length ? <div id="tickets"><Card className="mt" title={`פקודות טיקטים (${rows.length})`}>{list(rows)}</Card></div> : null;
          })()}
          {!shown.length && <Card className="mt"><Empty>{search ? "לא נמצאה פקודה כזו." : "עוד אין פקודות."}</Empty></Card>}
          {edit && <ParamsCard params={d.params} commands={d.commands} />}
          {edit && hidden.data && hidden.data.commands.length > 0 && (
            <Card className="mt" title={`🙈 פקודות שהוסרו (${hidden.data.commands.length})`} desc="נשמרות במערכת. אפשר להחזיר כל אחת.">
              <ul className="rows">
                {hidden.data.commands.map((c) => (
                  <li key={c.id} className="row">
                    <div className="grow"><CmdCode cmd={c.cmd} params={d.params} /><div className="meta">{c.description}</div></div>
                    <button type="button" className="btn small" onClick={() => void act(() => post(`/admin/content/commands/${c.id}/restore`), "הפקודה חזרה לעמוד")}>החזרה</button>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
      <ConfirmDialog open={!!hide} title="הסרת פקודה" confirm="הסרה"
        body={<p>הפקודה <bdi dir="ltr">{hide?.cmd}</bdi> לא תופיע יותר בעמוד. היא נשמרת במערכת, ואפשר להחזיר אותה מהרשימה "פקודות שהוסרו".</p>}
        onClose={() => setHide(null)}
        onConfirm={() => act(() => post(`/admin/content/commands/${hide!.id}/hide`), "הפקודה הוסרה מהעמוד")} />
    </>
  );
}

const csv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

/** הוספה ועריכה של פקודה, כולל כללים ובחירות לכל שדה */
function CommandForm({ initial, data, onDone }: { initial: Cmd; data: CommandsData; onDone: () => void }) {
  const [c, setC] = useState<Cmd>(initial);
  const [rules, setRules] = useState<Record<string, FieldLimit>>(initial.limits ?? {});
  const [choices, setChoices] = useState<Record<string, string>>(Object.fromEntries(Object.entries(initial.options ?? {}).map(([k, v]) => [k, v.join(", ")])));
  const act = useAction();
  const set = (patch: Partial<Cmd>) => setC((x) => ({ ...x, ...patch }));
  const fields = fieldsOf(c.cmd);
  const groups = [...new Set(data.commands.filter((x) => x.section === c.section && x.rankKey === c.rankKey).map((x) => x.group).filter(Boolean))];
  const rule = (k: string, patch: Partial<FieldLimit>) => setRules((r) => ({ ...r, [k]: { ...r[k], ...patch } }));
  const save = async () => {
    // רק כללים ובחירות שמולאו, ורק לשדות שעדיין בפקודה
    const limits: Record<string, FieldLimit> = {};
    const options: Record<string, string[]> = {};
    for (const k of fields) {
      const r = Object.fromEntries(Object.entries(rules[k] ?? {}).filter(([, v]) => v)) as FieldLimit;
      if (Object.keys(r).length) limits[k] = r;
      const o = csv(choices[k] ?? "");
      if (o.length) options[k] = o;
    }
    const payload = {
      section: c.section, rankKey: c.section === "game" ? c.rankKey : null, group: c.group, cmd: c.cmd, alt: c.alt, description: c.description, note: c.note,
      limits: Object.keys(limits).length ? limits : null, options: Object.keys(options).length ? options : null,
    };
    if (await act(() => post(c.id ? `/admin/content/commands/${c.id}` : "/admin/content/commands", payload), c.id ? "הפקודה עודכנה" : "הפקודה נוספה")) onDone();
  };
  return (
    <Card className="mt" tone="gold" title={c.id ? "עריכת פקודה" : "פקודה חדשה"}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="inline">
          <label className="lbl">איפה
            <select value={c.section} onChange={(e) => set({ section: e.target.value as Cmd["section"], rankKey: e.target.value === "game" ? c.rankKey ?? data.ranks[0]?.key ?? null : null })}>
              <option value="game">פקודות במשחק (לפי דרגה)</option>
              <option value="tickets">פקודות טיקטים (לכל הצוות)</option>
            </select>
          </label>
          {c.section === "game" && (
            <label className="lbl">דרגה (רואים אותה הדרגה הזו ומעלה)
              <select value={c.rankKey ?? ""} onChange={(e) => set({ rankKey: e.target.value })}>
                {data.ranks.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
              </select>
            </label>
          )}
          <label className="lbl">קבוצה
            <input value={c.group} maxLength={60} list="cmd-groups" placeholder="למשל: ענישה" onChange={(e) => set({ group: e.target.value })} />
            <datalist id="cmd-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
          </label>
        </div>
        <div className="inline">
          <label className="lbl">הפקודה
            <input required dir="ltr" maxLength={160} value={c.cmd} placeholder="/jail {id} {time} {reason}" onChange={(e) => set({ cmd: e.target.value })} />
            <span className="hint">שדה: {"{id}"} · שדה לא חובה: {"{id?}"}</span>
          </label>
          <label className="lbl">כינוי (לא חובה)
            <input dir="ltr" maxLength={60} value={c.alt ?? ""} placeholder="/tp" onChange={(e) => set({ alt: e.target.value || null })} />
          </label>
        </div>
        <label className="lbl">מה היא עושה
          <textarea required maxLength={500} value={c.description} onChange={(e) => set({ description: e.target.value })} />
        </label>
        <label className="lbl">הערה חשובה (לא חובה)
          <textarea maxLength={500} value={c.note ?? ""} onChange={(e) => set({ note: e.target.value || null })} />
        </label>
        {fields.map((k) => (
          <fieldset key={k} className="cmd-field">
            <legend>השדה <bdi dir="ltr">{`{${k}}`}</bdi> · {paramInfo(data.params, k).label}</legend>
            <div className="inline">
              <label className="check"><input type="checkbox" checked={!!rules[k]?.oneWord} onChange={(e) => rule(k, { oneWord: e.target.checked || undefined })} /> מילה אחת</label>
              <label className="check"><input type="checkbox" checked={!!rules[k]?.notNum} onChange={(e) => rule(k, { notNum: e.target.checked || undefined })} /> לא מספר</label>
              <label className="lbl">לפחות (תווים)
                <input type="number" min={1} max={2000} value={rules[k]?.min ?? ""} onChange={(e) => rule(k, { min: e.target.value ? Number(e.target.value) : undefined })} />
              </label>
              <label className="lbl">עד (תווים)
                <input type="number" min={1} max={2000} value={rules[k]?.max ?? ""} onChange={(e) => rule(k, { max: e.target.value ? Number(e.target.value) : undefined })} />
              </label>
            </div>
            <label className="lbl">בחירות מוכנות לשדה הזה (מופרדות בפסיק, לא חובה)
              <input dir="ltr" value={choices[k] ?? ""} placeholder={paramInfo(data.params, k).options.join(", ") || "on, off"} onChange={(e) => setChoices((s) => ({ ...s, [k]: e.target.value }))} />
            </label>
          </fieldset>
        ))}
        <div className="btns">
          <button className="btn primary">{c.id ? "שמירה" : "הוספה"}</button>
          <button type="button" className="btn" onClick={onDone}>ביטול</button>
        </div>
      </form>
    </Card>
  );
}

/** איך כל שדה מוצג בבונה הפקודה (שם, דוגמה, כיוון, בחירות). משותף לכל הפקודות */
function ParamsCard({ params, commands }: { params: Param[]; commands: Cmd[] }) {
  const [open, setOpen] = useState<Param | null>(null);
  const act = useAction();
  const used = [...new Set(commands.flatMap((c) => fieldsOf(c.cmd)))].sort();
  const all = [...params.map((p) => p.name), ...used.filter((k) => !params.some((p) => p.name === k))];
  return (
    <Card className="mt" title="🧩 השדות בבונה הפקודה" desc="איך כל שדה ({id}, {reason}...) נקרא ומוצג. משותף לכל הפקודות.">
      <div className="chips">
        {all.map((k) => <button key={k} type="button" className="chip" aria-pressed={open?.name === k} onClick={() => setOpen(paramInfo(params, k))}><bdi dir="ltr">{k}</bdi> · {paramInfo(params, k).label}</button>)}
      </div>
      {open && (
        <form key={open.name} className="form mt" onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const s = (n: string) => String(f.get(n) ?? "");
          if (await act(() => post(`/admin/content/params/${open.name}`, {
            label: s("label"), short: s("short") || null, placeholder: s("placeholder") || null,
            ltr: f.get("ltr") === "on", num: f.get("num") === "on", options: csv(s("options")),
          }), "השדה עודכן")) setOpen(null);
        }}>
          <h3 className="rep-head">השדה <bdi dir="ltr">{`{${open.name}}`}</bdi></h3>
          <div className="inline">
            <label className="lbl">איך הוא נקרא<input name="label" required maxLength={60} defaultValue={open.label} /></label>
            <label className="lbl">שם קצר בתוך הפקודה (לא חובה)<input name="short" maxLength={30} defaultValue={open.short ?? ""} /></label>
            <label className="lbl">דוגמה (לא חובה)<input name="placeholder" maxLength={60} defaultValue={open.placeholder ?? ""} /></label>
          </div>
          <div className="inline">
            <label className="check"><input type="checkbox" name="ltr" defaultChecked={open.ltr} /> כותבים משמאל לימין (באנגלית)</label>
            <label className="check"><input type="checkbox" name="num" defaultChecked={open.num} /> מספר</label>
          </div>
          <label className="lbl">בחירות מוכנות (מופרדות בפסיק, לא חובה)<input name="options" dir="ltr" defaultValue={open.options.join(", ")} /></label>
          <div className="btns"><button className="btn primary">שמירה</button><button type="button" className="btn" onClick={() => setOpen(null)}>ביטול</button></div>
        </form>
      )}
      {!all.length && <Empty>אין שדות.</Empty>}
      <p className="hint mt"><Tag>טיפ</Tag> שדה חדש נוצר לבד כשכותבים אותו בפקודה, למשל {"{gang}"}.</p>
    </Card>
  );
}

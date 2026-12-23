import { useState, type DragEvent as ReactDragEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, post } from "../lib/api";
import { Card, ConfirmDialog, Empty, errText, PageHead, rankColor, Tabs, Tag, useAction } from "../ui";

/**
 * תורנות הנהלה: כל שבוע 3 אחראים על מענה בחדרים האישיים ואיוונט אחד לצוות.
 * כל ההנהלה רואה. רק הבעלים מעבירים, מוסיפים, מסירים, מסמנים ומערבבים מחדש (השרת אוכף).
 */

type Status = "PENDING" | "DONE" | "MISSED";
type State = "past" | "current" | "upcoming";
interface Slot { id: string; discordId: string | null; name: string; manual: boolean; status: Status; note: string; markedBy: string | null; markedAt: string | null }
interface Week { id: string; index: number; startsAt: string; dates: string; state: State; remindedAt: string | null; slots: Slot[] }
interface Cycle { id: string; number: number; startsAt: string; auto: boolean; weeks: Week[] }
interface Stat { discordId: string | null; name: string; total: number; done: number; missed: number; pending: number }
interface Board {
  current: Cycle | null; next: Cycle | null; history: { id: string; number: number; startsAt: string; dates: string }[];
  stats: Stat[]; me: string; canEdit: boolean; names: Record<string, string>;
  limits: { weeks: number; groupSize: number; maxGroup: number; remindHour: number; note: number; name: number };
}
interface Role { id: string; name: string; position: number; count: number; on: boolean }
interface Person { discordId: string; name: string; roleId: string; roleName: string | null; inPool: boolean; why: string | null }
interface Config {
  roles: Role[]; people: Person[]; defaultCeiling: string | null; rolesSet: boolean;
  reminderText: string; defaultText: string; tokens: { name: string; dates: string; team: string }; textMax: number;
}

const STATE: Record<State, { label: string; tone: "neutral" | "gold" | "info" }> = {
  past: { label: "הסתיים", tone: "neutral" }, current: { label: "השבוע", tone: "gold" }, upcoming: { label: "בקרוב", tone: "info" },
};
const STATUS: Record<Status, { label: string; tone: "neutral" | "success" | "danger" }> = {
  PENDING: { label: "לא סומן", tone: "neutral" }, DONE: { label: "בוצע", tone: "success" }, MISSED: { label: "לא בוצע", tone: "danger" },
};

export function DutyPage() {
  const q = useQuery({ queryKey: ["duty"], queryFn: () => api<Board>("/duty") });
  const [tab, setTab] = useState<"table" | "history" | "settings">("table");
  const head = <PageHead title="תורנות הנהלה" sub="כל שבוע 3 אחראים: מענה בחדרים האישיים ואיוונט אחד לצוות" />;
  const d = q.data;
  if (!d) return <>{head}<Card desc={q.isLoading ? "טוען..." : errText(q.error)} /></>;
  const tabs = [
    { key: "table" as const, label: "הטבלה" },
    { key: "history" as const, label: "היסטוריה" },
    ...(d.canEdit ? [{ key: "settings" as const, label: "מי בערבוב והתזכורת" }] : []),
  ];
  return (
    <>
      {head}
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="תורנות הנהלה" />
      {tab === "table" && <TableTab d={d} />}
      {tab === "history" && <HistoryTab d={d} />}
      {tab === "settings" && d.canEdit && <SettingsTab />}
    </>
  );
}

function TableTab({ d }: { d: Board }) {
  const mine = d.current?.weeks.find((w) => w.state !== "past" && w.slots.some((s) => s.discordId === d.me));
  if (!d.current) return <Card className="mt"><Empty>עוד אין טבלה: אין חברי הנהלה בערבוב.{d.canEdit ? " אפשר לבדוק את זה בלשונית \"מי בערבוב והתזכורת\"." : ""}</Empty></Card>;
  // כל השבועות שעוד לא הסתיימו, לבחירה בהעברה
  const openWeeks = [d.current, d.next].flatMap((c) => (c ? c.weeks.filter((w) => w.state !== "past").map((w) => ({ ...w, cycle: c.number })) : []));
  return (
    <>
      {mine && (
        <Card className="mt" tone="gold" title={mine.state === "current" ? "🗓️ השבוע את/ה בתורנות" : `🗓️ התורנות הבאה שלך: ${mine.dates}`}
          desc={`איתך: ${mine.slots.filter((s) => s.discordId !== d.me).map((s) => s.name).join(", ") || "-"} · מענה בחדרים האישיים ואיוונט אחד לצוות`} />
      )}
      <CycleCard d={d} cycle={d.current} title={`סבב #${d.current.number}`} openWeeks={openWeeks} />
      {d.next && <CycleCard d={d} cycle={d.next} title={`הסבב הבא (#${d.next.number})`} openWeeks={openWeeks} next />}
      <p className="hint mt">
        תזכורת בהודעה פרטית יוצאת לאחראים של השבוע בכל ראשון ב-{d.limits.remindHour}:00. הסבב הבא מוכן לבד בתחילת השבוע האחרון של הסבב, כדי שיהיה זמן להשלים ולתקן.
        {d.canEdit && " כדי להעביר מישהו, גוררים אותו לקוביה של שבוע אחר (גם לסבב הבא). בטלפון: בכפתור ⋯ ליד השם."}
      </p>
    </>
  );
}

function CycleCard({ d, cycle, title, openWeeks, next }: { d: Board; cycle: Cycle; title: string; openWeeks: (Week & { cycle: number })[]; next?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const act = useAction();
  const canShuffle = d.canEdit && cycle.weeks.some((w) => w.state === "upcoming");
  const first = cycle.weeks[0]?.dates.split(" עד ")[0];
  const last = cycle.weeks[cycle.weeks.length - 1]?.dates.split(" עד ")[1];
  return (
    <Card className="mt" tone={next ? "info" : "neutral"} title={title}
      desc={`${first} עד ${last}${next ? " · מתחיל בראשון הקרוב לסיום הסבב הנוכחי" : ""}`}
      actions={canShuffle && <button type="button" className="btn small" onClick={() => setConfirm(true)}>ערבוב מחדש</button>}>
      <div className="duty-grid">
        {cycle.weeks.map((w) => <WeekCard key={w.id} d={d} w={w} openWeeks={openWeeks} />)}
      </div>
      <ConfirmDialog open={confirm} title="לערבב מחדש?" confirm="ערבוב מחדש" onClose={() => setConfirm(false)}
        body={<p>רק השבועות שעוד לא התחילו מתערבבים מחדש, כולל מה ששינית בהם ידנית. השבוע הנוכחי והשבועות שעברו נשארים כמו שהם, ומי שכבר היה בתורנות בסבב הזה לא נכנס שוב.</p>}
        onConfirm={() => act(() => post(`/duty/cycles/${cycle.id}/reshuffle`), "הסבב עורבב מחדש")} />
    </Card>
  );
}

/** גרירה: מזהה האחראי שנגרר והשבוע שממנו, בסוג משלנו כדי שגרירה של משהו אחר לא תיחשב */
const DRAG = "application/x-ng-duty";

function WeekCard({ d, w, openWeeks }: { d: Board; w: Week; openWeeks: (Week & { cycle: number })[] }) {
  const s = STATE[w.state];
  const act = useAction();
  const [over, setOver] = useState(false);
  const mine = w.slots.some((x) => x.discordId === d.me);
  const droppable = d.canEdit && w.state !== "past";
  const full = w.slots.length >= d.limits.maxGroup;
  const drop = {
    onDragOver: (e: ReactDragEvent) => {
      if (!droppable || !e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = full ? "none" : "move";
      setOver(true);
    },
    onDragLeave: (e: ReactDragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: ReactDragEvent) => {
      setOver(false);
      const raw = e.dataTransfer.getData(DRAG);
      if (!droppable || !raw) return;
      e.preventDefault();
      const { slotId, weekId, name } = JSON.parse(raw) as { slotId: string; weekId: string; name: string };
      if (weekId === w.id) return;
      void act(() => post(`/duty/slots/${slotId}/move`, { weekId: w.id }), `${name} הועבר לשבוע ${w.index + 1}`);
    },
  };
  const sunday = sundayOf(w.startsAt);
  const empty = w.state === "past" ? 0 : Math.max(0, d.limits.groupSize - w.slots.length);
  return (
    <section className={`duty-week duty-${w.state}${mine ? " duty-mine" : ""}${over ? (full ? " duty-over-full" : " duty-over") : ""}`} aria-label={`שבוע ${w.index + 1}`} {...drop}>
      <header className="duty-week-head">
        <div className="duty-date" aria-label={`מתחיל ביום ראשון ${sunday}`}>
          <span className="duty-date-label">ראשון</span>
          <span className="duty-date-day num">{sunday}</span>
        </div>
        <div className="duty-week-info">
          <div className="duty-week-title">שבוע {w.index + 1}{mine && <span className="duty-mine-tag"> · שלך</span>}</div>
          <div className="duty-week-range">עד שבת {w.dates.split(" עד ")[1]}</div>
          <Tag tone={s.tone}>{s.label}</Tag>
        </div>
      </header>
      <ul className="duty-list">
        {w.slots.map((slot) => <SlotRow key={slot.id} d={d} w={w} slot={slot} openWeeks={openWeeks} />)}
        {Array.from({ length: empty }, (_, i) => (
          <li key={`empty-${i}`} className="duty-empty">מקום פנוי</li>
        ))}
      </ul>
      <footer className="duty-week-foot">
        {w.remindedAt ? <span className="duty-reminded">✓ תזכורת נשלחה</span> : <span className="hint">{w.state === "past" ? "" : `תזכורת בראשון ${sunday} ב-${d.limits.remindHour}:00`}</span>}
        {d.canEdit && w.state !== "past" && w.slots.length < d.limits.maxGroup && <AddSlot weekId={w.id} taken={w.slots} max={d.limits.name} />}
      </footer>
    </section>
  );
}

/** "27.12": יום ראשון שבו השבוע מתחיל, בשעון ישראל */
const sundayOf = (iso: string) => new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" }).format(new Date(iso)).replace("/", ".");
/** צבע קבוע לכל אדם, לעיגול עם האות הראשונה */
const colorOf = (key: string) => rankColor([...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0));

function SlotRow({ d, w, slot, openWeeks }: { d: Board; w: Week; slot: Slot; openWeeks: (Week & { cycle: number })[] }) {
  const act = useAction();
  const [menu, setMenu] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const st = STATUS[slot.status];
  const started = w.state !== "upcoming";
  const mark = async (status: Status, text = slot.note) => {
    const ok = await act(() => post(`/duty/slots/${slot.id}/mark`, { status, note: text }), status === "PENDING" ? "הסימון בוטל" : `סומן: ${STATUS[status].label}`);
    if (ok) setMenu(false);
    return ok;
  };
  const targets = openWeeks.filter((x) => x.id !== w.id);
  const draggable = d.canEdit && w.state !== "past";
  const me = slot.discordId === d.me;
  return (
    <li className={`duty-person duty-st-${slot.status.toLowerCase()}${draggable ? " duty-draggable" : ""}${me ? " duty-me" : ""}`} draggable={draggable}
      title={draggable ? "אפשר לגרור לשבוע אחר" : undefined}
      onDragStart={draggable ? (e) => {
        e.dataTransfer.setData(DRAG, JSON.stringify({ slotId: slot.id, weekId: w.id, name: slot.name }));
        e.dataTransfer.effectAllowed = "move";
      } : undefined}>
      <div className="duty-person-main">
        <span className="duty-avatar" style={{ background: colorOf(slot.discordId ?? slot.name) }} aria-hidden="true">{[...slot.name][0]}</span>
        <div className="duty-person-text">
          <div className="duty-person-name">{slot.name}{me && <span className="duty-you"> (את/ה)</span>}</div>
          <div className="duty-person-sub">
            {started ? <Tag tone={st.tone}>{st.label}</Tag> : !slot.discordId ? <span title="בלי חשבון דיסקורד: לא מקבל תזכורת">שם חופשי</span> : null}
            {slot.note && <span className="duty-note-text">{slot.note}</span>}
          </div>
        </div>
        {d.canEdit && (
          <button type="button" className="duty-more" aria-expanded={menu} aria-label={`פעולות על ${slot.name}`} onClick={() => setMenu(!menu)}>⋯</button>
        )}
      </div>
      {d.canEdit && menu && (
        <div className="duty-menu">
          {started && (
            <div className="duty-menu-row">
              {slot.status !== "DONE" && <button type="button" className="btn small" onClick={() => void mark("DONE")}>✓ בוצע</button>}
              {slot.status !== "MISSED" && <button type="button" className="btn small" onClick={() => void mark("MISSED")}>✗ לא בוצע</button>}
              {slot.status !== "PENDING" && <button type="button" className="btn small" onClick={() => void mark("PENDING", "")}>ביטול סימון</button>}
              {note === null && <button type="button" className="btn small" onClick={() => setNote(slot.note)}>הערה</button>}
            </div>
          )}
          {note !== null && (
            <form className="duty-note" onSubmit={async (e) => { e.preventDefault(); if (await mark(slot.status === "PENDING" ? "DONE" : slot.status, note)) setNote(null); }}>
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={d.limits.note} placeholder="למשל: איזה איוונט נעשה" aria-label="הערה" autoFocus />
              <button className="btn small primary">שמירה</button>
              <button type="button" className="btn small" onClick={() => setNote(null)}>ביטול</button>
            </form>
          )}
          {w.state !== "past" && (
            <div className="duty-menu-row">
              {targets.length > 0 && (
                <select aria-label={`העברה של ${slot.name} לשבוע אחר`} value="" onChange={(e) => {
                  const to = e.target.value;
                  if (to) void act(() => post(`/duty/slots/${slot.id}/move`, { weekId: to }), `${slot.name} הועבר`);
                }}>
                  <option value="">העברה לשבוע…</option>
                  {targets.map((t) => (
                    <option key={t.id} value={t.id} disabled={t.slots.length >= d.limits.maxGroup}>
                      {t.cycle !== openWeeks[0]?.cycle ? "הסבב הבא · " : ""}שבוע {t.index + 1} ({sundayOf(t.startsAt)}){t.slots.length >= d.limits.maxGroup ? " · מלא" : ""}
                    </option>
                  ))}
                </select>
              )}
              <button type="button" className="btn small danger" onClick={() => void act(() => post(`/duty/slots/${slot.id}/remove`), `${slot.name} הוסר מהשבוע`)}>הסרה</button>
            </div>
          )}
          {slot.markedBy && <div className="hint">סימן: {d.names[slot.markedBy] ?? "הבעלים"}</div>}
        </div>
      )}
    </li>
  );
}

/** הוספה לשבוע: חבר הנהלה (כל דרגה, גם מעל מנהל קהילה) או שם חופשי */
function AddSlot({ weekId, taken, max }: { weekId: string; taken: Slot[]; max: number }) {
  const cfg = useQuery({ queryKey: ["duty-config"], queryFn: () => api<Config>("/duty/config") });
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  if (!open) return <button type="button" className="btn small duty-add" onClick={() => setOpen(true)}>+ הוספה</button>;
  const people = (cfg.data?.people ?? []).filter((p) => !taken.some((t) => t.discordId === p.discordId));
  const free = pick === "free";
  const add = async () => {
    const ok = await act(() => post(`/duty/weeks/${weekId}/slots`, free ? { name } : { discordId: pick }), "נוסף לשבוע");
    if (ok) { setOpen(false); setPick(""); setName(""); }
  };
  return (
    <form className="duty-addform" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="מי להוסיף" required>
        <option value="">בחירה…</option>
        {people.map((p) => <option key={p.discordId} value={p.discordId}>{p.name}{p.roleName ? ` · ${p.roleName}` : ""}{p.inPool ? "" : " (לא בערבוב)"}</option>)}
        <option value="free">שם חופשי…</option>
      </select>
      {free && <input value={name} onChange={(e) => setName(e.target.value)} maxLength={max} placeholder="שם" aria-label="שם חופשי" required />}
      <button className="btn small primary" disabled={!pick || (free && !name.trim())}>הוספה</button>
      <button type="button" className="btn small" onClick={() => setOpen(false)}>ביטול</button>
    </form>
  );
}

function HistoryTab({ d }: { d: Board }) {
  const [picked, setPicked] = useState<string | null>(null);
  const cycle = useQuery({ queryKey: ["duty-cycle", picked], queryFn: () => api<Cycle>(`/duty/cycles/${picked}`), enabled: !!picked });
  return (
    <>
      <Card className="mt" title="מי ביצע ומי לא" desc="כל התורנויות שכבר התחילו, מכל הסבבים">
        {d.stats.length ? (
          <table className="rep-table">
            <thead><tr><th>שם</th><th>תורנויות</th><th>בוצע</th><th>לא בוצע</th><th>לא סומן</th></tr></thead>
            <tbody>
              {d.stats.map((s) => (
                <tr key={s.discordId ?? s.name}>
                  <td>{s.name}</td>
                  <td className="num">{s.total}</td>
                  <td className="num">{s.done > 0 ? <Tag tone="success">{s.done}</Tag> : 0}</td>
                  <td className="num">{s.missed > 0 ? <Tag tone="danger">{s.missed}</Tag> : 0}</td>
                  <td className="num">{s.pending}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <Empty>עוד אין תורנויות שהתחילו.</Empty>}
      </Card>
      <Card className="mt" title="סבבים קודמים">
        {d.history.length ? (
          <ul className="rows">
            {d.history.map((h) => (
              <li key={h.id} className="row">
                <div className="grow"><div className="title">סבב #{h.number}</div><div className="meta">{h.dates}</div></div>
                <button type="button" className="btn small" aria-expanded={picked === h.id} onClick={() => setPicked(picked === h.id ? null : h.id)}>{picked === h.id ? "סגירה" : "הטבלה"}</button>
              </li>
            ))}
          </ul>
        ) : <Empty>עוד אין סבבים שהסתיימו.</Empty>}
      </Card>
      {picked && (cycle.data
        ? <CycleCard d={d} cycle={cycle.data} title={`סבב #${cycle.data.number}`} openWeeks={[]} />
        : <Card className="mt" desc={cycle.isLoading ? "טוען..." : errText(cycle.error)} />)}
    </>
  );
}

function SettingsTab() {
  const q = useQuery({ queryKey: ["duty-config"], queryFn: () => api<Config>("/duty/config") });
  if (!q.data) return <Card className="mt" desc={q.isLoading ? "טוען..." : errText(q.error)} />;
  return <SettingsForm key={JSON.stringify(q.data)} c={q.data} />;
}

function SettingsForm({ c }: { c: Config }) {
  const act = useAction();
  const [roles, setRoles] = useState<string[] | null>(c.rolesSet ? c.roles.filter((r) => r.on).map((r) => r.id) : null);
  const [include, setInclude] = useState<string[]>(c.people.filter((p) => p.why === "הוכנס ידנית").map((p) => p.discordId));
  const [exclude, setExclude] = useState<string[]>(c.people.filter((p) => p.why === "הוצא ידנית").map((p) => p.discordId));
  const [text, setText] = useState(c.reminderText);
  const roleOn = (r: Role) => (roles ? roles.includes(r.id) : r.on);
  const inPool = (p: Person) => {
    if (exclude.includes(p.discordId)) return false;
    if (include.includes(p.discordId)) return true;
    const r = c.roles.find((x) => x.id === p.roleId);
    return r ? roleOn(r) : false;
  };
  const toggleRole = (r: Role) => {
    const cur = roles ?? c.roles.filter((x) => x.on).map((x) => x.id);
    setRoles(cur.includes(r.id) ? cur.filter((x) => x !== r.id) : [...cur, r.id]);
  };
  const setPerson = (p: Person, mode: "auto" | "in" | "out") => {
    setInclude((xs) => (mode === "in" ? [...xs.filter((x) => x !== p.discordId), p.discordId] : xs.filter((x) => x !== p.discordId)));
    setExclude((xs) => (mode === "out" ? [...xs.filter((x) => x !== p.discordId), p.discordId] : xs.filter((x) => x !== p.discordId)));
  };
  const count = c.people.filter(inPool).length;
  const save = () => act(() => post("/duty/config", { roleIds: roles, includeIds: include, excludeIds: exclude, reminderText: text }), "נשמר. השינוי חל מהערבוב הבא");
  return (
    <form className="mt" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Card title="אילו דרגות נכנסות לערבוב" desc={`ברירת המחדל: ${c.defaultCeiling ?? "מנהל קהילה"} ומטה. הרול העליון של כל חבר הנהלה קובע.`}
        actions={roles && <button type="button" className="btn small" onClick={() => setRoles(null)}>חזרה לברירת המחדל</button>}>
        <div className="duty-roles">
          {c.roles.map((r) => (
            <label key={r.id} className="check"><input type="checkbox" checked={roleOn(r)} onChange={() => toggleRole(r)} /> {r.name} <span className="hint">({r.count})</span></label>
          ))}
        </div>
      </Card>
      <Card className="mt" title={`מי בערבוב: ${count}`} desc="אפשר להכניס גם מי שמעל התקרה, או להוציא מישהו. נשאר כך עד שמשנים.">
        <ul className="rows duty-people">
          {c.people.map((p) => {
            const mode = include.includes(p.discordId) ? "in" : exclude.includes(p.discordId) ? "out" : "auto";
            return (
              <li key={p.discordId} className="row">
                <div className="grow">
                  <div className="title">{p.name} {inPool(p) ? <Tag tone="success">בערבוב</Tag> : <Tag>לא בערבוב</Tag>}</div>
                  <div className="meta">{p.roleName ?? "בלי רול"}</div>
                </div>
                <select value={mode} onChange={(e) => setPerson(p, e.target.value as "auto" | "in" | "out")} aria-label={`${p.name}: בערבוב`}>
                  <option value="auto">לפי הדרגה</option>
                  <option value="in">תמיד בערבוב</option>
                  <option value="out">אף פעם</option>
                </select>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card className="mt" title="נוסח התזכורת" desc={`נשלח בהודעה פרטית בכל ראשון. ${c.tokens.name} = השם של כל אחד, ${c.tokens.dates} = התאריכים, ${c.tokens.team} = מי בתורנות השבוע.`}
        actions={text !== c.defaultText && <button type="button" className="btn small" onClick={() => setText(c.defaultText)}>חזרה לנוסח המקורי</button>}>
        <label className="lbl">הנוסח
          <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={c.textMax} rows={10} />
        </label>
      </Card>
      <div className="btns mt"><button className="btn primary">שמירה</button></div>
    </form>
  );
}

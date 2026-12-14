import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { pageFor, toggleFavorite, useFavorites, useNavPages } from "./lib/favorites";
import { api, post } from "./lib/api";
import { errMessage, runBulk } from "./lib/bulk";
import { day, relative } from "./lib/format";
import type { Duration, LockInfo, Me, Notice, Perm, StaffRow, Tone } from "./lib/types";

/** המחובר והרשאותיו, לכל העמודים */
export const MeContext = createContext<Me | null>(null);

/** האם מותר למחובר לבצע פעולה (רשימה = מספיקה אחת). מסתיר כפתורים; השרת אוכף בכל מקרה. */
export function useCan(): (key: Perm | Perm[]) => boolean {
  const me = useContext(MeContext);
  return (key) => !!me && (me.owner || (Array.isArray(key) ? key : [key]).some((k) => me.perms.includes(k)));
}

/** כרטיס בשפה של הבוט: פס צבע לפי סטטוס, כותרת, תיאור ושדות. */
export function Card(props: { tone?: Tone | "gold"; title?: ReactNode; actions?: ReactNode; desc?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <section className={`card tone-${props.tone ?? "neutral"} ${props.className ?? ""}`}>
      {(props.title || props.actions) && (
        <div className="card-head">
          {props.title && <h2 className="card-title">{props.title}</h2>}
          {props.actions && <div className="btns">{props.actions}</div>}
        </div>
      )}
      {props.desc && <p className="card-desc">{props.desc}</p>}
      {props.children}
    </section>
  );
}

export const Field = ({ name, children, wide }: { name: string; children: ReactNode; wide?: boolean }) => (
  <div className={`field ${wide ? "wide" : ""}`}>
    <div className="field-name">{name}</div>
    <div className="field-value">{children}</div>
  </div>
);

/** טקסט בפורמט של דיסקורד → טקסט לאתר: אזכורים לשמות, תאריכים רגילים, בלי הפניות לפקודות */
export const cleanNoticeText = (s: string, names?: Record<string, string>) => s
  .replace(/<@!?(\d+)>/g, (_, id: string) => names?.[id] ?? "חבר צוות")
  .replace(/<t:(\d+):[A-Za-z]>/g, (_, t: string) => day(new Date(Number(t) * 1000)))
  .replace(/\s*·?\s*`\/[^`]*`/g, "")
  .replace(/`/g, "");

/** הודעה מהמערכת (אותו מבנה כמו הכרטיסים בדיסקורד). */
export function NoticeCard({ n, names }: { n: Notice; names?: Record<string, string> }) {
  const clean = (s: string) => cleanNoticeText(s, names);
  return (
    <Card tone={n.tone} title={n.title} desc={n.description ? clean(n.description) : undefined}>
      {n.fields && <div className="fields">{n.fields.map((f) => { const v = clean(f.value); return <Field key={f.name} name={f.name} wide={v.length > 60}>{v}</Field>; })}</div>}
    </Card>
  );
}

/** "14.10.2026 (לפני יומיים)" */
export const When = ({ d }: { d: string | null }) => (d ? <span title={new Date(d).toLocaleString("he-IL")}>{day(d)} <span className="hint">({relative(d)})</span></span> : <span>לתמיד</span>);

export const Tag = ({ tone, children }: { tone?: Tone | "gold"; children: ReactNode }) => <span className={`tag tone-${tone ?? "neutral"}`}>{children}</span>;

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  useEffect(() => { document.title = `${title} · ניהול צוות New Gamers`; }, [title]);
  return (
    <header className="page-head">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {actions && <div className="btns">{actions}</div>}
      <FavoriteStar />
    </header>
  );
}

/** כוכב בכותרת העמוד: מוסיף או מסיר את העמוד מהמועדפים בתפריט */
export function FavoriteStar() {
  const page = pageFor(useLocation().pathname, useNavPages());
  const on = useFavorites().includes(page?.to ?? "");
  if (!page) return null;
  return (
    <button type="button" className="pin-tool" aria-pressed={on} onClick={() => toggleFavorite(page.to)}
      aria-label={on ? `הסרת ${page.label} מהמועדפים` : `הוספת ${page.label} למועדפים`} title={on ? "הסר ממועדפים" : "הוסף למועדפים"}>
      {on ? "★" : "☆"}
    </button>
  );
}

/** האם התנאי מתקיים כרגע (למשל רוחב מסך), ומתעדכן כשהחלון משנה גודל */
export function useMediaQuery(query: string): boolean {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

// ---------- Discord ID ----------

/** ה-Discord ID של משתמש, עם כפתור העתקה. בתוך שורה לחיצה הכפתור לא פותח את הפרופיל. */
export function DiscordId({ id }: { id: string }) {
  const toast = useToast();
  return (
    <span className="did">
      ID <span className="num" dir="ltr">{id}</span>
      <button type="button" className="did-copy" aria-label={`העתקת ה-ID ${id}`} title="העתקת ה-ID"
        onClick={async (e) => {
          e.preventDefault(); e.stopPropagation();
          try { await navigator.clipboard.writeText(id); toast("success", "ה-ID הועתק"); }
          catch { toast("danger", "לא הצלחתי להעתיק. אפשר לסמן ולהעתיק ידנית."); }
        }}>📋</button>
    </span>
  );
}

// ---------- הודעות קופצות ----------

type ToastFn = (tone: Tone, text: string) => void;
const ToastCtx = createContext<ToastFn>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; tone: Tone; text: string }[]>([]);
  const push = useCallback<ToastFn>((tone, text) => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs, { id, tone, text }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 6000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast tone-${t.tone}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- חלון אישור (עם שדה סיבה אם צריך) ----------

export function ConfirmDialog(props: {
  open: boolean; tone?: Tone; title: string; body?: ReactNode; confirm: string; reasonLabel?: string; reasonRequired?: boolean; reasonMax?: number;
  onConfirm: (reason: string) => Promise<unknown> | void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (props.open && !ref.current?.open) { setReason(""); ref.current?.showModal(); }
    if (!props.open && ref.current?.open) ref.current.close();
  }, [props.open]);
  return (
    <dialog ref={ref} className={`tone-${props.tone ?? "warning"}`} onClose={props.onClose}>
      <form className="form" method="dialog" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try { await props.onConfirm(reason.trim()); props.onClose(); } finally { setBusy(false); }
      }}>
        <h2 className="card-title">{props.title}</h2>
        {props.body}
        {props.reasonLabel && (
          <label className="lbl">{props.reasonLabel}
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} required={props.reasonRequired} maxLength={props.reasonMax ?? 300} />
          </label>
        )}
        <div className="btns">
          <button className={`btn ${props.tone === "danger" ? "danger" : "primary"}`} disabled={busy}>{busy ? "רגע..." : props.confirm}</button>
          <button type="button" className="btn" onClick={props.onClose}>ביטול</button>
        </div>
      </form>
    </dialog>
  );
}

// ---------- בחירת משך זמן (רשימה שחורה / עיכוב דרגה) ----------

const DURATIONS: { value: Duration; name: string }[] = [
  { value: "week", name: "שבוע" }, { value: "2weeks", name: "שבועיים" }, { value: "month", name: "חודש" },
  { value: "3months", name: "3 חודשים" }, { value: "forever", name: "לתמיד" }, { value: "custom", name: "אחר" },
];
export interface DurationValue { duration: Duration; days?: number | null; until?: string | null }

export function DurationPicker({ value, onChange }: { value: DurationValue; onChange: (v: DurationValue) => void }) {
  return (
    <div className="form">
      <div className="chips" role="group" aria-label="לכמה זמן">
        {DURATIONS.map((d) => (
          <button key={d.value} type="button" className="chip" aria-pressed={value.duration === d.value}
            onClick={() => onChange({ duration: d.value })}>{d.name}</button>
        ))}
      </div>
      {value.duration === "custom" && (
        <div className="inline">
          <label className="lbl">מספר ימים
            <input type="number" min={1} max={3650} value={value.days ?? ""} onChange={(e) => onChange({ duration: "custom", days: e.target.value ? Number(e.target.value) : null })} />
          </label>
          <label className="lbl">או עד תאריך
            <input type="date" value={value.until ?? ""} onChange={(e) => onChange({ duration: "custom", until: e.target.value || null })} />
          </label>
        </div>
      )}
    </div>
  );
}

// ---------- בחירת חבר צוות ----------

export function useStaff() {
  return useQuery({ queryKey: ["staff", {}], queryFn: () => api<StaffRow[]>("/admin/staff") });
}

export function MemberSelect({ value, onChange, required, placeholder = "בחר חבר צוות" }: { value: string; onChange: (id: string) => void; required?: boolean; placeholder?: string }) {
  const staff = useStaff();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} required={required}>
      <option value="">{placeholder}</option>
      {staff.data?.map((m) => <option key={m.discordId} value={m.discordId}>{m.niceName} · {m.rankName}</option>)}
    </select>
  );
}

/** שגיאה מקריאה: הטקסט שה-API החזיר */
export const errText = errMessage;

/**
 * פעולה מהאתר: מבצע, מציג הודעה (הצלחה או השגיאה מה-API) ומרענן את הנתונים.
 * מחזיר true אם הצליח.
 */
export function useAction() {
  const qc = useQueryClient();
  const toast = useToast();
  return async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    try {
      await fn();
      toast("success", ok);
      await qc.invalidateQueries();
      return true;
    } catch (e) {
      toast("danger", errText(e));
      return false;
    }
  };
}

/** חיפוש חבר צוות לפי שם או Discord ID, מכל עמוד הנהלה. חיצים ו-Enter לבחירה */
export function StaffSearch() {
  const staff = useStaff();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(0);
  const term = q.trim().toLowerCase();
  const results = term
    ? (staff.data ?? []).filter((m) => m.niceName.toLowerCase().includes(term) || m.discordId.includes(term)).slice(0, 8)
    : [];
  const go = (id: string) => { setQ(""); setOpen(false); void nav(`/admin/staff/${id}`); };
  return (
    <div className="search" role="search">
      <input type="search" value={q} placeholder="🔎 חיפוש חבר צוות לפי שם או ID" aria-label="חיפוש חבר צוות"
        aria-expanded={open && results.length > 0} aria-controls="staff-search-results"
        onChange={(e) => { setQ(e.target.value); setOpen(true); setPick(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setPick(Math.min(pick + 1, results.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setPick(Math.max(pick - 1, 0)); }
          else if (e.key === "Enter" && results[pick]) { e.preventDefault(); go(results[pick]!.discordId); }
          else if (e.key === "Escape") setOpen(false);
        }} />
      {open && term && (
        <ul className="search-results" id="staff-search-results" role="listbox">
          {results.length ? results.map((m, k) => (
            <li key={m.discordId} role="option" aria-selected={k === pick} className={k === pick ? "active" : ""}
              onMouseDown={(e) => { e.preventDefault(); go(m.discordId); }} onMouseEnter={() => setPick(k)}>
              <strong>{m.niceName}</strong> <span className="meta">{m.rankName}{m.onLeave ? " · בהיעדרות" : ""}{m.held ? " · מעוכב" : ""}</span>
              <span className="meta search-id"><span className="num" dir="ltr">{m.discordId}</span></span>
            </li>
          )) : <li className="empty">לא נמצא חבר צוות בשם הזה</li>}
        </ul>
      )}
    </div>
  );
}

/** הורדת קובץ לאקסל (CSV). מוצג רק למי שמורשה לייצא */
export function ExportButton({ kind, label = "הורדה לאקסל" }: { kind: "staff" | "warnings" | "activity" | "log"; label?: string }) {
  const can = useCan();
  if (!can("export") || (kind === "log" && !can("log"))) return null;
  return <a className="btn small" href={`/api/admin/export/${kind}`} download>⬇️ {label}</a>;
}

/**
 * פעולה על כמה חברי צוות: כל אחד בנפרד, עם אותם כללים כמו פעולה בודדת.
 * בסוף הודעה אחת: כמה הצליחו, ומי לא ולמה. מחזיר את מי שנכשל.
 */
export function useBulk() {
  const qc = useQueryClient();
  const toast = useToast();
  return async (people: { id: string; name: string }[], fn: (id: string) => Promise<unknown>, ok: (n: number) => string) => {
    // מגבלת קצב: מחכים וממשיכים מאותו אדם, במקום לוותר על כל השאר
    const { done, failed } = await runBulk(people, fn, {
      onWait: (s, n, total) => toast("info", `הגענו למגבלת הקצב של השרת. ממשיך אוטומטית בעוד ${s} שניות (בוצע ${n} מתוך ${total}). לא לסגור את הדף.`),
    });
    if (done) toast("success", ok(done));
    if (failed.length) toast("danger", `לא בוצע עבור ${failed.length}: ${failed.join(" · ")}`);
    await qc.invalidateQueries();
    return failed;
  };
}

// ---------- נעילה של חסימה / עיכוב ----------

/** "🔒 נעול · מפקח ומעלה" */
export function LockTag({ l, names }: { l: LockInfo; names?: Record<string, string> }) {
  if (!l.locked) return null;
  const by = l.lockedBy ? names?.[l.lockedBy] : undefined;
  return (
    <Tag tone="gold">🔒 נעול{l.lockedRoleName ? ` · ${l.lockedRoleName} ומעלה` : ""}{by ? ` · על ידי ${by}` : ""}</Tag>
  );
}

/** כפתור נעילה / פתיחה, למי שמורשה. השרת בודק גם את הדרגה מול מי שנעל */
export function LockButton({ kind, discordId, locked }: { kind: "blacklist" | "rankholds"; discordId: string; locked: boolean }) {
  const can = useCan();
  const act = useAction();
  if (!can(kind === "blacklist" ? "blacklist.lock" : "rankhold.lock")) return null;
  return (
    <button type="button" className="btn small" onClick={() => void act(
      () => post(`/admin/${kind}/${discordId}/lock`, { locked: !locked }),
      locked ? "נפתח. עכשיו כל מי שמורשה יכול להוריד." : "ננעל. רק מי שבדרגה שלך ומעלה יכול להוריד או לפתוח.",
    )}>{locked ? "🔓 פתיחה" : "🔒 נעילה"}</button>
  );
}

/** תיבת "נעילה" בטופס ההוספה, למי שמורשה */
export function LockCheck({ kind, value, onChange }: { kind: "blacklist" | "rankhold"; value: boolean; onChange: (v: boolean) => void }) {
  const can = useCan();
  if (!can(kind === "blacklist" ? "blacklist.lock" : "rankhold.lock")) return null;
  return (
    <label className="inline-check">
      <input type="checkbox" className="pick" checked={value} onChange={(e) => onChange(e.target.checked)} />
      🔒 נעילה: רק מי שבדרגה שלי ומעלה יוכל להוריד
    </label>
  );
}

// ---------- לשוניות, תמונת פרופיל ותגית דרגה ----------

/** לשוניות בתוך עמוד: כפתורים למעלה, ורק התוכן של הלשונית שנבחרה מוצג */
export function Tabs<K extends string>({ tabs, value, onChange, label }: {
  tabs: { key: K; label: ReactNode; count?: number }[]; value: K; onChange: (k: K) => void; label: string;
}) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" className="tab" aria-selected={t.key === value} onClick={() => onChange(t.key)}>
          {t.label}{t.count !== undefined && t.count > 0 && <span className="tab-count num">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** צבע קבוע לכל דרגה לפי הסדר שלה (כמו בכרטיסי ההדרכות) */
export const RANK_COLORS = ["#9f43e2", "#2ecc71", "#018dff", "#11806a", "#e67e22", "#e84393"];
export const rankColor = (i: number): string => RANK_COLORS[((i % RANK_COLORS.length) + RANK_COLORS.length) % RANK_COLORS.length] ?? "#25c6ed";

/** תגית דרגה עם נקודה בצבע הדרגה */
export const RankTag = ({ name, color }: { name: string; color: string }) => (
  <span className="role-tag" style={{ "--role": color } as CSSProperties}><i aria-hidden="true" />{name}</span>
);

/** תמונה עגולה: התמונה מדיסקורד אם יש, ואחרת האות הראשונה של השם על צבע הדרגה */
export function Avatar({ name, src, color, size = 44 }: { name: string; src?: string | null; color?: string; size?: number }) {
  const letter = [...name.replace(/[^\p{L}\p{N}]/gu, "")][0]?.toUpperCase() ?? "?";
  return (
    <span className="ava" style={{ "--role": color ?? "#25c6ed", width: size, height: size, fontSize: size * 0.42 } as CSSProperties} aria-hidden="true">
      {src ? <img src={src} alt="" /> : letter}
    </span>
  );
}

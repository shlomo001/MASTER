import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DiscordPreview } from "../../discordPreview";
import { api } from "../../lib/api";
import { weekLabel } from "../../lib/format";
import {
  applyPreset, DEFAULT_LIST, LIST_EX, LIST_ONLY, LIST_PRESETS, LIST_SORTS, LIST_TOPICS, listPeople, listText, PERIODS, rankPlural,
  type ListConfig, type ListData, type ListPeriod,
} from "../../lib/lists";
import { Card, Empty, errText, PageHead, useToast } from "../../ui";

/** ההגדרות האחרונות נשמרות בדפדפן בלבד, לנוחות. אם אין גישה לאחסון: מתחילים מברירת המחדל */
const SAVED = "ng-lists-config";
function loadConfig(): ListConfig {
  try {
    const raw = localStorage.getItem(SAVED);
    if (!raw) return DEFAULT_LIST;
    const c = JSON.parse(raw) as Partial<ListConfig>;
    return { ...DEFAULT_LIST, ...c, ex: { ...DEFAULT_LIST.ex, ...c.ex }, topics: { ...DEFAULT_LIST.topics, ...c.topics } };
  } catch { return DEFAULT_LIST; }
}

const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" className="chip" aria-pressed={on} onClick={onClick}>{children}</button>
);

/** בונה רשימות: בוחרים מי ומה, ומקבלים רשימה מוכנה להעתקה לדיסקורד. הנתונים חיים מהמערכת */
export function ListsPage() {
  const [period, setPeriod] = useState<ListPeriod>("current");
  const [cfg, setCfg] = useState<ListConfig>(loadConfig);
  const q = useQuery({ queryKey: ["lists", period], queryFn: () => api<ListData>(`/admin/lists?period=${period}`) });
  const toast = useToast();
  /** הסרה ידנית של אנשים, ועריכה חופשית של הטקסט לפני ההעתקה. לא נשמרים בדפדפן: כל רשימה מתחילה נקייה */
  const [skip, setSkip] = useState<ReadonlySet<string>>(() => new Set());
  const [draft, setDraft] = useState<{ text: string; base: string } | null>(null);
  useEffect(() => { try { localStorage.setItem(SAVED, JSON.stringify(cfg)); } catch { /* בלי אחסון: לא נורא */ } }, [cfg]);

  const d = q.data;
  const all = useMemo(() => (d ? listPeople(d, cfg) : []), [d, cfg]);
  const people = useMemo(() => all.filter((m) => !skip.has(m.discordId)), [all, skip]);
  const auto = useMemo(() => (d ? listText(d, cfg, skip) : ""), [d, cfg, skip]);
  const text = draft ? draft.text : auto;
  const removed = all.length - people.length;
  const flip = (id: string) => setSkip((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const names = useMemo(() => new Map(d?.members.map((m) => [m.discordId, m.niceName])), [d]);
  const set = (patch: Partial<ListConfig>) => setCfg((c) => ({ ...c, ...patch }));
  const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast("success", draft ? "הרשימה הערוכה הועתקה" : `הרשימה הועתקה (${people.length} אנשים)`); }
    catch { toast("danger", "לא הצלחתי להעתיק. אפשר לסמן את הטקסט ולהעתיק ידנית."); }
  };
  const periodNote = !d ? "" : d.weekStart ? `שבוע ${weekLabel(d.weekStart)}${period === "current" ? ", עד הקריאה האחרונה של הטבלאות" : ", המספרים הסופיים"}`
    : "כל השבועות שנסגרו מאז שקיבל את הדרגה הנוכחית, בלי שבועות של היעדרות";

  return (
    <>
      <PageHead title="בונה רשימות" sub="בוחרים מי ומה, ומקבלים רשימה מוכנה לדיסקורד. הנתונים מהמערכת, בלי להדביק טבלאות." />
      <Card>
        <div className="chips" role="group" aria-label="רשימות מוכנות">
          {LIST_PRESETS.map((p) => <button key={p.label} type="button" className="chip" onClick={() => setCfg((c) => applyPreset(c, p))}>{p.label}</button>)}
        </div>
        <div className="ls-sec">
          <span>תקופה (כמה עשו, מינימום וסיטים)</span>
          <div className="chips" role="group" aria-label="תקופה">
            {PERIODS.map(([k, l]) => <Chip key={k} on={period === k} onClick={() => setPeriod(k)}>{l}</Chip>)}
          </div>
          {periodNote && <p className="hint">{periodNote}</p>}
        </div>
      </Card>
      {!d ? <Card desc={q.isLoading ? "טוען..." : errText(q.error)} /> : (
        <div className="grid-2 mt">
          <Card title="מה ברשימה">
            <div className="ls-sec">
              <span>1 · את מי</span>
              <div className="chips" role="group" aria-label="דרגות">
                {d.ranks.map((r) => <Chip key={r.key} on={cfg.ranks.includes(r.key)} onClick={() => set({ ranks: toggle(cfg.ranks, r.key) })}>{rankPlural(r.key, r.name)}</Chip>)}
              </div>
              <div className="chips" role="group" aria-label="בלי">
                {LIST_EX.map(([k, l]) => <Chip key={k} on={cfg.ex[k]} onClick={() => set({ ex: { ...cfg.ex, [k]: !cfg.ex[k] } })}>{l}</Chip>)}
              </div>
            </div>
            <div className="ls-sec">
              <span>2 · מה להראות על כל אחד</span>
              <div className="chips" role="group" aria-label="מה להראות">
                {LIST_TOPICS.map(([k, l]) => <Chip key={k} on={cfg.topics[k]} onClick={() => set({ topics: { ...cfg.topics, [k]: !cfg.topics[k] } })}>{l}</Chip>)}
              </div>
            </div>
            <div className="ls-sec">
              <span>3 · סינון וסדר</span>
              <div className="chips" role="group" aria-label="סינון">
                {LIST_ONLY.map(([k, l]) => <Chip key={k || "all"} on={cfg.only === k} onClick={() => set({ only: k })}>{l}</Chip>)}
              </div>
              <div className="chips" role="group" aria-label="סדר">
                {LIST_SORTS.map(([k, l]) => <Chip key={k} on={cfg.sort === k} onClick={() => set({ sort: k })}>{l}</Chip>)}
                <Chip on={cfg.group} onClick={() => set({ group: !cfg.group })}>חלוקה לפי דרגות</Chip>
                <Chip on={cfg.tag} onClick={() => set({ tag: !cfg.tag })}>תיוג במקום שם</Chip>
              </div>
            </div>
            <label className="lbl">כותרת (לא חובה)
              <input value={cfg.title} maxLength={120} placeholder="למשל: זכאים לקידום" onChange={(e) => set({ title: e.target.value })} />
            </label>
          </Card>
          <Card title={`כך זה ייראה בדיסקורד · ${people.length} אנשים`}>
            {text.trim() ? <DiscordPreview text={text} names={names} /> : <Empty>{draft ? "הטקסט ריק." : "אף אחד לא מתאים. נסה לשנות את הבחירות."}</Empty>}
            {all.length > 0 && !draft && (
              <details className="ls-edit mt" open={removed > 0 || undefined}>
                <summary>הסרת אנשים מהרשימה{removed ? ` · הוסרו ${removed}` : ""}</summary>
                <p className="hint">לוחצים על שם כדי להוציא אותו מהרשימה, ולחיצה נוספת מחזירה.</p>
                <div className="chips" role="group" aria-label="מי ברשימה">
                  {all.map((m) => <Chip key={m.discordId} on={!skip.has(m.discordId)} onClick={() => flip(m.discordId)}>{skip.has(m.discordId) ? "➕ " : "✕ "}{m.niceName}</Chip>)}
                </div>
                {removed > 0 && <button type="button" className="btn small mt" onClick={() => setSkip(new Set())}>החזרת כולם</button>}
              </details>
            )}
            {draft ? (
              <div className="ls-sec">
                <span>עריכה חופשית (מה שכתוב כאן הוא מה שיועתק)</span>
                <textarea dir="auto" rows={Math.min(18, Math.max(6, draft.text.split("\n").length + 1))} value={draft.text} aria-label="טקסט הרשימה"
                  onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
                {draft.base !== auto && <p className="hint">שינית הגדרות אחרי שהתחלת לערוך. הטקסט הערוך לא משתנה לבד: "חזרה לרשימה האוטומטית" יבנה אותו מחדש.</p>}
                <div className="btns">
                  <button type="button" className="btn small" onClick={() => setDraft(null)}>חזרה לרשימה האוטומטית</button>
                </div>
              </div>
            ) : people.length > 0 && (
              <button type="button" className="btn small mt" onClick={() => setDraft({ text: auto, base: auto })}>✏️ עריכת הטקסט לפני שליחה</button>
            )}
            {text.length > 2000 && <p className="hint mt">⚠️ הרשימה ארוכה מ-2,000 תווים ({text.length.toLocaleString("he-IL")}). דיסקורד לא ישלח אותה בהודעה אחת, אז כדאי לחלק לפי דרגות.</p>}
            <button type="button" className="btn primary wide mt" disabled={!text.trim()} onClick={() => void copy()}>העתקת הרשימה</button>
          </Card>
        </div>
      )}
    </>
  );
}

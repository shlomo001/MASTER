import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../lib/api";
import { parseTraining, TRAINING_FORMAT_HINT } from "../lib/trainingText";
import { Card, ConfirmDialog, Empty, errText, PageHead, useAction } from "../ui";
import { rich } from "./Commands";

interface Chapter { id: string; rankKey: string; position: number; number: number | null; title: string; body: string }
interface Guide { rankKey: string; rankName: string; title: string; about: string; chapters: Chapter[] }

/** מה המדריך כבר העביר: נשמר רק בדפדפן שלו. "הדרכה חדשה" מנקה */
const DONE = (rankKey: string) => `ng-training-done:${rankKey}`;
function loadDone(rankKey: string): string[] {
  try { return JSON.parse(localStorage.getItem(DONE(rankKey)) ?? "[]") as string[]; } catch { return []; }
}
function saveDone(rankKey: string, ids: string[]) {
  try { localStorage.setItem(DONE(rankKey), JSON.stringify(ids)); } catch { /* בלי אחסון: הסימון רק עד רענון */ }
}

function Body({ text }: { text: string }) {
  const blocks = parseTraining(text);
  if (!blocks.length) return null;
  return (
    <div className="tr-body">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "h3": return <h4 key={i} className="tr-h">{b.text}</h4>;
          case "note": return <div key={i} className="tr-note">📝 {rich(b.text)}</div>;
          case "li": return <div key={i} className="tr-li">{rich(b.text)}</div>;
          case "cmd": return <div key={i} className="tr-cmd"><code className="cmd-code" dir="ltr">{b.text}</code> {rich(b.desc)}</div>;
          case "link": return <p key={i}><Link to={b.to}>← {b.text}</Link></p>;
          default: return <p key={i}>{rich(b.text)}</p>;
        }
      })}
    </div>
  );
}

/** מדריכי ההדרכה, לכל דרגה, למי שמעביר את ההדרכה. רק מנהלים והנהלה */
export function TrainingsPage() {
  const q = useQuery({ queryKey: ["trainings"], queryFn: () => api<{ guides: Guide[]; canEdit: boolean }>("/me/trainings") });
  const [rank, setRank] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const d = q.data;
  const guide = d?.guides.find((g) => g.rankKey === rank) ?? d?.guides[0];
  const [done, setDone] = useState<string[]>([]);
  useEffect(() => { if (guide) setDone(loadDone(guide.rankKey)); }, [guide?.rankKey]);
  const toggle = (id: string) => {
    const next = done.includes(id) ? done.filter((x) => x !== id) : [...done, id];
    setDone(next); saveDone(guide!.rankKey, next);
  };
  const visible = guide?.chapters ?? [];
  const passed = visible.filter((c) => done.includes(c.id)).length;

  return (
    <>
      <PageHead title="הדרכות" sub="מדריך לכל דרגה, למי שמעביר את ההדרכה. ההערות עם 📝 הן למדריך ולא נאמרות לנבחנים."
        actions={d?.canEdit && <button type="button" className={`btn${edit ? " primary" : ""}`} aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? "סיום עריכה" : "עריכה"}</button>} />
      {!d || !guide ? <Card desc={q.isLoading ? "טוען..." : errText(q.error)} /> : (
        <>
          <div className="chips" role="group" aria-label="דרגה">
            {d.guides.map((g) => <button key={g.rankKey} type="button" className="chip" aria-pressed={g.rankKey === guide.rankKey} onClick={() => setRank(g.rankKey)}>{g.rankName}</button>)}
          </div>
          <Card className="mt" tone="gold" title={guide.title}
            actions={!edit && <button type="button" className="btn small" disabled={!done.length} onClick={() => { setDone([]); saveDone(guide.rankKey, []); }}>הדרכה חדשה</button>}>
            {guide.about && <p className="card-desc">{guide.about}</p>}
            <p className="hint">עברת {passed} מתוך {visible.length} פרקים{passed === visible.length && visible.length ? " · ✅ הכול" : ""}. רישום ההדרכה: כמו היום, ב-/training add או בעמוד ההתפקדויות.</p>
            {edit && <GuideForm guide={guide} />}
          </Card>
          {visible.map((c, i) => (
            <ChapterCard key={c.id} c={c} edit={edit} done={done.includes(c.id)} onToggle={() => toggle(c.id)} first={i === 0} last={i === visible.length - 1} />
          ))}
          {!visible.length && <Card className="mt"><Empty>אין עדיין פרקים במדריך הזה.</Empty></Card>}
          {edit && <NewChapter rankKey={guide.rankKey} />}
          {edit && <HiddenChapters rankKey={guide.rankKey} />}
        </>
      )}
    </>
  );
}

function ChapterCard({ c, edit, done, onToggle, first, last }: { c: Chapter; edit: boolean; done: boolean; onToggle: () => void; first: boolean; last: boolean }) {
  const [editing, setEditing] = useState(false);
  const [hide, setHide] = useState(false);
  const act = useAction();
  const title = `${c.number != null ? `פרק ${c.number} · ` : ""}${c.title}`;
  return (
    <Card className={`mt tr-chapter${done ? " done" : ""}`}
      title={<label className="check tr-check"><input type="checkbox" checked={done} onChange={onToggle} /> {title}</label>}
      actions={edit && !editing && (
        <>
          <button type="button" className="btn small" onClick={() => setEditing(true)}>עריכה</button>
          <button type="button" className="btn small" aria-label="למעלה" disabled={first} onClick={() => void act(() => post(`/admin/content/chapters/${c.id}/move`, { dir: -1 }), "הסדר עודכן")}>↑</button>
          <button type="button" className="btn small" aria-label="למטה" disabled={last} onClick={() => void act(() => post(`/admin/content/chapters/${c.id}/move`, { dir: 1 }), "הסדר עודכן")}>↓</button>
          <button type="button" className="btn small" onClick={() => setHide(true)}>הסרה</button>
        </>
      )}>
      {editing ? <ChapterForm chapter={c} onDone={() => setEditing(false)} /> : <Body text={c.body} />}
      <ConfirmDialog open={hide} title="הסרת פרק" confirm="הסרה"
        body={<p>הפרק "{c.title}" לא יופיע יותר במדריך. הוא נשמר במערכת, ואפשר להחזיר אותו מ"פרקים שהוסרו".</p>}
        onClose={() => setHide(false)}
        onConfirm={() => act(() => post(`/admin/content/chapters/${c.id}/hide`), "הפרק הוסר מהמדריך")} />
    </Card>
  );
}

function ChapterForm({ chapter, onDone }: { chapter: Omit<Chapter, "id" | "position"> & { id?: string }; onDone: () => void }) {
  const [number, setNumber] = useState(chapter.number?.toString() ?? "");
  const [title, setTitle] = useState(chapter.title);
  const [body, setBody] = useState(chapter.body);
  const act = useAction();
  const save = async () => {
    const payload = { rankKey: chapter.rankKey, number: number.trim() ? Number(number) : null, title, body };
    if (await act(() => post(chapter.id ? `/admin/content/chapters/${chapter.id}` : "/admin/content/chapters", payload), chapter.id ? "הפרק עודכן" : "הפרק נוסף")) onDone();
  };
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="inline">
        <label className="lbl">מספר הפרק (ריק: פתיחה או סיום)<input type="number" min={0} max={999} value={number} onChange={(e) => setNumber(e.target.value)} /></label>
        <label className="lbl">כותרת<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      </div>
      <label className="lbl">התוכן
        <textarea rows={12} maxLength={10_000} value={body} onChange={(e) => setBody(e.target.value)} />
        <span className="hint">{TRAINING_FORMAT_HINT}</span>
      </label>
      {body.trim() && <div className="tr-preview"><span className="hint">כך זה ייראה:</span><Body text={body} /></div>}
      <div className="btns"><button className="btn primary">{chapter.id ? "שמירה" : "הוספה"}</button><button type="button" className="btn" onClick={onDone}>ביטול</button></div>
    </form>
  );
}

function GuideForm({ guide }: { guide: Guide }) {
  const [title, setTitle] = useState(guide.title);
  const [about, setAbout] = useState(guide.about);
  const act = useAction();
  useEffect(() => { setTitle(guide.title); setAbout(guide.about); }, [guide.rankKey, guide.title, guide.about]);
  return (
    <form className="form mt" onSubmit={(e) => { e.preventDefault(); void act(() => post(`/admin/content/guides/${guide.rankKey}`, { title, about }), "המדריך עודכן"); }}>
      <label className="lbl">כותרת המדריך<input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="lbl">הסבר קצר<textarea maxLength={1000} value={about} onChange={(e) => setAbout(e.target.value)} /></label>
      <div className="btns"><button className="btn primary small">שמירת המדריך</button></div>
    </form>
  );
}

function NewChapter({ rankKey }: { rankKey: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="mt" title="➕ פרק חדש">
      {open ? <ChapterForm chapter={{ rankKey, number: null, title: "", body: "" }} onDone={() => setOpen(false)} />
        : <button type="button" className="btn primary small" onClick={() => setOpen(true)}>הוספת פרק בסוף המדריך</button>}
    </Card>
  );
}

function HiddenChapters({ rankKey }: { rankKey: string }) {
  const q = useQuery({ queryKey: ["content-hidden"], queryFn: () => api<{ chapters: Chapter[] }>("/admin/content/hidden") });
  const act = useAction();
  const rows = q.data?.chapters.filter((c) => c.rankKey === rankKey) ?? [];
  if (!rows.length) return null;
  return (
    <Card className="mt" title={`🙈 פרקים שהוסרו (${rows.length})`} desc="נשמרים במערכת. אפשר להחזיר כל אחד.">
      <ul className="rows">
        {rows.map((c) => (
          <li key={c.id} className="row">
            <div className="grow title">{c.title}</div>
            <button type="button" className="btn small" onClick={() => void act(() => post(`/admin/content/chapters/${c.id}/restore`), "הפרק חזר למדריך")}>החזרה</button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

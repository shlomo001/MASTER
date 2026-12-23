import { useEffect, useId, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, post } from "../lib/api";
import { parseTraining, TRAINING_FORMAT_HINT } from "../lib/trainingText";
import { Card, ConfirmDialog, useAction } from "../ui";
import { rich } from "./Commands";

/**
 * חלקים משותפים לאשפים שמקריאים מדריך: ההדרכות והשיחות האישיות.
 * מדריך = כותרת, הסבר ופרקים בפורמט הטקסט של ההדרכות (trainingText.ts). העריכה דרך /admin/content.
 */

export interface Chapter { id: string; rankKey: string; position: number; number: number | null; title: string; body: string }
export interface Guide { rankKey: string; rankName: string; title: string; about: string; chapters: Chapter[] }

/**
 * name: מחליף את "(שם)" בטקסט בשם של מי שמדברים איתו.
 * afterItem: מה להציג מתחת לכל שורת רשימה (בשיחה האישית: מקום לתשובה). index: מספר השורה ברשימות של הפרק, מ-0
 */
export function Body({ text, name, afterItem }: { text: string; name?: string; afterItem?: (index: number, text: string) => ReactNode }) {
  const blocks = parseTraining(name ? text.replaceAll("(שם)", name) : text);
  if (!blocks.length) return null;
  let item = -1;
  return (
    <div className="tr-body">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case "h3": return <h4 key={i} className="tr-h">{b.text}</h4>;
          case "note": return <div key={i} className="tr-note">📝 {rich(b.text)}</div>;
          case "li": {
            item++;
            if (!afterItem) return <div key={i} className="tr-li">{rich(b.text)}</div>;
            return <div key={i}><div className="tr-li">{rich(b.text)}</div>{afterItem(item, b.text)}</div>;
          }
          case "cmd": return <div key={i} className="tr-cmd"><code className="cmd-code" dir="ltr">{b.text}</code> {rich(b.desc)}</div>;
          case "link": return <p key={i}><Link to={b.to}>← {b.text}</Link></p>;
          default: return <p key={i}>{rich(b.text)}</p>;
        }
      })}
    </div>
  );
}


/** סימן "!" עם הסבר שנפתח בלחיצה. ההסבר למדריך, לא להקראה */
export function Help({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="ng-help">
      <button type="button" className="ng-help-button" aria-label={`הסבר: ${label}`} aria-expanded={open} aria-controls={id}
        onClick={() => setOpen(!open)} onBlur={() => setOpen(false)}>!</button>
      <span className="ng-help-pop" id={id} role="tooltip" hidden={!open}>{text}</span>
    </span>
  );
}

/** פס השלבים: מה כבר הושלם, ואיפה נמצאים עכשיו */
export function StepBar({ steps, at, label }: { steps: string[]; at: number; label: string }) {
  return (
    <ol className="tr-steps" aria-label={label}>
      {steps.map((s, i) => (
        <li key={s} className={i < at ? "is-complete" : undefined} aria-current={i === at ? "step" : undefined}>
          <span aria-hidden="true">{i + 1}</span>{s}
        </li>
      ))}
    </ol>
  );
}

export function Field({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  return (
    <label className="tr-field">
      <span className="tr-field-top">{label}<Help label={label} text={help} /></span>
      {children}
    </label>
  );
}

export function ChapterCard({ c, edit, first, last }: { c: Chapter; edit: boolean; first: boolean; last: boolean }) {
  const [editing, setEditing] = useState(false);
  const [hide, setHide] = useState(false);
  const act = useAction();
  const title = `${c.number != null ? `פרק ${c.number} · ` : ""}${c.title}`;
  return (
    <Card className="mt tr-chapter" title={title}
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

export function ChapterForm({ chapter, onDone }: { chapter: Omit<Chapter, "id" | "position"> & { id?: string }; onDone: () => void }) {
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

export function GuideForm({ guide }: { guide: Guide }) {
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

export function NewChapter({ rankKey }: { rankKey: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="mt" title="➕ פרק חדש">
      {open ? <ChapterForm chapter={{ rankKey, number: null, title: "", body: "" }} onDone={() => setOpen(false)} />
        : <button type="button" className="btn primary small" onClick={() => setOpen(true)}>הוספת פרק בסוף המדריך</button>}
    </Card>
  );
}

export function HiddenChapters({ rankKey }: { rankKey: string }) {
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

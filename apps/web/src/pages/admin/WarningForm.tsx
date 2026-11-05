import { useState, type ReactNode } from "react";
import { post } from "../../lib/api";
import { isoDay } from "../../lib/format";
import { EMPTY_WARNING, warningBody, type WarningDraft } from "../../lib/warning";
import { useAction } from "../../ui";

/**
 * טופס מתן אזהרה: אותו טופס בעמוד חבר הצוות ובעמוד האזהרות, כדי שההתפקדות תצא זהה משניהם.
 * children מוצג לפני השדות (בעמוד האזהרות: שדה ה-ID). בלי discordId אי אפשר לשלוח.
 */
export function WarningForm({ discordId, title, onDone, children }: { discordId: string | null; title?: string; onDone?: () => void; children?: ReactNode }) {
  const act = useAction();
  const [form, setForm] = useState<WarningDraft>(EMPTY_WARNING);
  return (
    <form className="form mt" onSubmit={async (e) => {
      e.preventDefault();
      if (!discordId) return;
      if (await act(() => post(`/admin/staff/${discordId}/warnings`, warningBody(form)), "האזהרה נרשמה ונשלחה לו הודעה פרטית.")) {
        setForm({ ...form, reason: "", detail: "", notes: "" });
        onDone?.();
      }
    }}>
      {title && <h3 className="card-title">{title}</h3>}
      {children}
      <label className="lbl">סיבה<textarea required maxLength={300} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
      <label className="lbl">הסבר מפורט<textarea required maxLength={1000} value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} /></label>
      <label className="lbl">הערות (אין? לכתוב xxx)<input required maxLength={500} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
      <div className="inline">
        <label className="lbl">סוג
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            <option value="SINGLE">רגילה</option><option value="DOUBLE">כפולה</option><option value="PRE_REMOVAL">לפני העפה</option>
          </select>
        </label>
        <label className="lbl">תפוגה
          <select value={form.expiry} onChange={(e) => setForm({ ...form, expiry: e.target.value as WarningDraft["expiry"] })}>
            <option value="default">לפי ברירת המחדל לסוג</option><option value="days">אחרי מספר ימים</option>
            <option value="until">בתאריך</option><option value="never">ללא תפוגה</option>
          </select>
        </label>
        {form.expiry === "days" && <label className="lbl">ימים<input type="number" min={1} value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} /></label>}
        {form.expiry === "until" && <label className="lbl">עד<input type="date" required min={isoDay(1)} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} /></label>}
      </div>
      <div className="btns"><button className="btn primary" disabled={!discordId}>מתן אזהרה</button></div>
    </form>
  );
}

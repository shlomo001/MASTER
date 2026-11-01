import { useContext, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, post } from "../lib/api";
import { day } from "../lib/format";
import { Card, ConfirmDialog, Empty, MeContext, PageHead, useAction } from "../ui";

interface Talk { id: string; number: number; discordId: string; name: string | null; subject: string; attendeeNames: string[]; notes: string; createdAt: string }
interface Training { id: string; number: number; trainerName: string | null; subject: string; traineeNames: string[]; notes: string; createdAt: string }

const PEOPLE_HINT = "תיוגים או מזהי דיסקורד, מופרדים ברווח";

/** התפקדויות של ההנהלה: שיחות עם חברי צוות והדרכות. גלוי רק להנהלה. */
export function MgmtLogPage() {
  const talks = useQuery({ queryKey: ["mgmt-log", "talks"], queryFn: () => api<Talk[]>("/mgmt-log/talks") });
  const trainings = useQuery({ queryKey: ["mgmt-log", "trainings"], queryFn: () => api<Training[]>("/mgmt-log/trainings") });
  const act = useAction();
  const me = useContext(MeContext);
  // השרת אוכף. כאן רק מסתירים את הכפתור
  const canHide = !!me && (me.owner || me.mgmtAdmin);
  const [hide, setHide] = useState<{ path: string; label: string } | null>(null);
  return (
    <>
      <PageHead title="התפקדויות" sub="שיחות והדרכות של ההנהלה. רק חברי הנהלה רואים את העמוד הזה." />
      <div className="grid-2">
        <TalkForm />
        <TrainingForm />
      </div>
      <div className="grid-2 mt">
        <Card tone="info" title={`🗣️ שיחות${talks.data ? ` (${talks.data.length})` : ""}`}>
          {talks.data?.length ? (
            <ul className="rows">
              {talks.data.map((t) => (
                <li className="row" key={t.id}>
                  <div className="grow">
                    <div className="title">#{t.number} · {t.name ?? t.discordId} · {t.subject}</div>
                    <div className="meta">נכחו: {t.attendeeNames.join(", ")}</div>
                    <div className="meta">{t.notes}</div>
                    <div className="meta">{day(t.createdAt)}</div>
                  </div>
                  {canHide && <button className="btn small" onClick={() => setHide({ path: `/mgmt-log/talks/${t.id}/hide`, label: `שיחה #${t.number}` })}>מחיקה</button>}
                </li>
              ))}
            </ul>
          ) : <Empty>{talks.isLoading ? "טוען..." : "עוד לא נרשמו שיחות."}</Empty>}
        </Card>
        <Card tone="info" title={`🎓 הדרכות${trainings.data ? ` (${trainings.data.length})` : ""}`}>
          {trainings.data?.length ? (
            <ul className="rows">
              {trainings.data.map((t) => (
                <li className="row" key={t.id}>
                  <div className="grow">
                    <div className="title">#{t.number} · {t.subject}</div>
                    <div className="meta">העביר: {t.trainerName ?? "-"}</div>
                    <div className="meta">נבחנים: {t.traineeNames.join(", ")}</div>
                    <div className="meta">{t.notes}</div>
                    <div className="meta">{day(t.createdAt)}</div>
                  </div>
                  {canHide && <button className="btn small" onClick={() => setHide({ path: `/mgmt-log/trainings/${t.id}/hide`, label: `הדרכה #${t.number}` })}>מחיקה</button>}
                </li>
              ))}
            </ul>
          ) : <Empty>{trainings.isLoading ? "טוען..." : "עוד לא נרשמו הדרכות."}</Empty>}
        </Card>
      </div>
      <ConfirmDialog open={!!hide} tone="danger" title={`מחיקת ${hide?.label ?? ""} מהאתר`} confirm="מחיקה מהאתר"
        body={<p>הרישום לא יופיע יותר באתר. ההודעה בדיסקורד לא נמחקת, ואותה מוחקים ידנית.</p>}
        onClose={() => setHide(null)}
        onConfirm={() => act(() => post(hide!.path, {}), `${hide!.label} נמחקה מהאתר.`)} />
    </>
  );
}

function TalkForm() {
  const act = useAction();
  const empty = { discordId: "", subject: "", attendees: "", notes: "" };
  const [form, setForm] = useState(empty);
  return (
    <Card tone="gold" title="רישום שיחה">
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        if (await act(() => post("/mgmt-log/talks", form), "השיחה נרשמה.")) setForm(empty);
      }}>
        <label className="lbl">חבר הצוות (Discord ID)
          <input required dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={form.discordId} onChange={(e) => setForm({ ...form, discordId: e.target.value.trim() })} />
        </label>
        <label className="lbl">נושא השיחה<input required maxLength={300} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></label>
        <label className="lbl">חברי ההנהלה שנכחו
          <input required dir="ltr" maxLength={1000} placeholder={PEOPLE_HINT} value={form.attendees} onChange={(e) => setForm({ ...form, attendees: e.target.value })} />
        </label>
        <label className="lbl">הערות (אין? לכתוב xxx)<textarea required maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        <div className="btns"><button className="btn primary">רישום שיחה</button></div>
      </form>
    </Card>
  );
}

function TrainingForm() {
  const act = useAction();
  const empty = { trainerId: "", trainees: "", subject: "", notes: "" };
  const [form, setForm] = useState(empty);
  return (
    <Card tone="gold" title="רישום הדרכה">
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const { trainerId, ...rest } = form;
        if (await act(() => post("/mgmt-log/trainings", { ...rest, ...(trainerId ? { trainerId } : {}) }), "ההדרכה נרשמה.")) setForm(empty);
      }}>
        <label className="lbl">חבר ההנהלה שהעביר (Discord ID. ריק = אתה)
          <input dir="ltr" inputMode="numeric" pattern="\d{17,20}" value={form.trainerId} onChange={(e) => setForm({ ...form, trainerId: e.target.value.trim() })} />
        </label>
        <label className="lbl">הנבחנים
          <input required dir="ltr" maxLength={1500} placeholder={PEOPLE_HINT} value={form.trainees} onChange={(e) => setForm({ ...form, trainees: e.target.value })} />
        </label>
        <label className="lbl">נושא<input required maxLength={300} placeholder="למשל הדרכה לצוות" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></label>
        <label className="lbl">הערות (אין? לכתוב xxx)<textarea required maxLength={500} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
        <div className="btns"><button className="btn primary">רישום הדרכה</button></div>
      </form>
    </Card>
  );
}

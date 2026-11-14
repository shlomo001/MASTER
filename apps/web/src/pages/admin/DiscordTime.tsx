import { useEffect, useState } from "react";
import { DISCORD_STYLES, discordTag, israelToDate, preview } from "../../lib/discordTime";
import { Card, PageHead, useToast } from "../../ui";

/** היום והשעה עכשיו בשעון ישראל, לברירת המחדל */
function nowInIsrael() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jerusalem", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/**
 * זמן לדיסקורד: בוחרים תאריך ושעה בשעון ישראל, ומעתיקים תג שכל אחד בדיסקורד רואה לפי השעון שלו.
 * הכול בדפדפן, בלי שרת.
 */
export function DiscordTimePage() {
  const [value, setValue] = useState(nowInIsrael);
  const [now, setNow] = useState(() => new Date());
  const toast = useToast();
  // "בעוד 3 שעות" מתעדכן עם הזמן
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  const at = israelToDate(value.day, value.time);
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast("success", "הועתק. מדביקים בדיסקורד."); } catch { toast("danger", "ההעתקה לא הצליחה. מסמנים את התג ומעתיקים ידנית."); }
  };
  return (
    <>
      <PageHead title="זמן לדיסקורד" sub="בוחרים תאריך ושעה לפי שעון ישראל, ומעתיקים. בדיסקורד כל אחד רואה את השעה לפי השעון שלו." />
      <Card>
        <div className="form">
          <div className="inline">
            <label className="lbl">תאריך<input type="date" value={value.day} onChange={(e) => setValue({ ...value, day: e.target.value })} /></label>
            <label className="lbl">שעה (שעון ישראל)<input type="time" value={value.time} onChange={(e) => setValue({ ...value, time: e.target.value })} /></label>
            <div className="btns" style={{ alignSelf: "end" }}><button type="button" className="btn" onClick={() => setValue(nowInIsrael())}>עכשיו</button></div>
          </div>
        </div>
      </Card>
      <Card className="mt" title="🕒 להעתקה">
        {!at ? <p className="error-text">התאריך או השעה לא תקינים.</p> : (
          <ul className="rows">
            {DISCORD_STYLES.map((s) => {
              const tag = discordTag(at, s.style);
              return (
                <li className="row time-row" key={s.style}>
                  <div className="grow">
                    <div className="title">{preview(at, s.style, now)}</div>
                    <div className="meta">{s.name} · <code dir="ltr">{tag}</code></div>
                  </div>
                  <button type="button" className="btn small" onClick={() => void copy(tag)}>העתקה</button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="hint mt">התצוגה כאן בעברית ובשעון ישראל. בדיסקורד היא תופיע בשפה ובשעון של מי שקורא.</p>
      </Card>
    </>
  );
}

import { formatDate } from "./dates.js";
import type { LogKind } from "./settings.js";
import { typeLabel } from "./warnings.js";

export interface AuditField { name: string; value: string; inline?: boolean }
export interface AuditText { title: string; fields: AuditField[] }

const EXPORT: Record<string, string> = { staff: "רשימת הצוות", warnings: "אזהרות", activity: "פעילות", log: "יומן פעולות" };
const LOCKED: AuditField = { name: "🔒 נעול", value: "רק מי שבדרגה של מי שנעל ומעלה יכול להוריד", inline: true };
const ACTIVITY: Record<string, string> = { ACTIVE: "פעיל", PARTIAL: "פעיל חלקית", INACTIVE: "לא פעיל" };
/** שמות השדות שהשתנו בעריכת פקודה או פרק */
const CONTENT_FIELDS: Record<string, string> = {
  section: "איפה", rankKey: "דרגה", group: "קבוצה", cmd: "הפקודה", alt: "כינוי", description: "הסבר", note: "הערה",
  limits: "כללים לשדות", options: "בחירות", number: "מספר", title: "כותרת", body: "תוכן", about: "הסבר",
  label: "שם", short: "שם קצר", placeholder: "דוגמה", ltr: "כיוון", num: "מספר", created: "נוצר",
};
/** רשימת שמות שנכנסת בשדה אחד (עד 1024 תווים), ואם לא: "ועוד N" */
const namesList = (names: string[]): string => {
  let out = "";
  for (let i = 0; i < names.length; i++) {
    const next = out ? `${out}, ${names[i]}` : names[i]!;
    const rest = names.length - i - 1;
    if (next.length + (rest ? 12 : 0) > 1000) return `${out} ועוד ${names.length - i}`;
    out = next;
  }
  return out || "-";
};
const changedField = (changed: unknown): AuditField => ({
  name: "מה השתנה", value: Object.keys(changed as object).map((k) => CONTENT_FIELDS[k] ?? k).join(", ") || "-",
});

/**
 * כותרת ושדות לפעולה מהיומן, בעברית. אותו נוסח בערוצי הלוג בדיסקורד וביומן הפעולות באתר.
 * kind: לאן הפעולה מנותבת (קובע למשל אם שינוי דרגה הוא העלאה או הורדה).
 */
export function describeAudit(
  row: { action: string; payload?: unknown }, kind: LogKind | null, rankName: Record<string, string>,
): AuditText {
  const p = (row.payload ?? {}) as Record<string, unknown>;
  const rank = (k: unknown) => rankName[String(k)] ?? String(k ?? "-");
  const date = (v: unknown) => (v ? formatDate(new Date(String(v))) : null);
  const warnType = (t: unknown) => (t ? typeLabel(t as never) : "-");
  const num = p.number ? `#${p.number}` : "";

  let title = row.action;
  const fields: AuditField[] = [];
  switch (row.action) {
    case "staff.add": title = "📥 נכנס לצוות"; fields.push({ name: "דרגה", value: rank(p.rank), inline: true }); break;
    case "staff.setrank":
      title = kind === "promote" ? "⬆️ העלאה בדרגה" : "⬇️ הורדה בדרגה";
      fields.push({ name: "דרגה", value: `${rank(p.from)} ← ${rank(p.to)}`, inline: true });
      if (p.inactiveOverride) {
        const o = p.inactiveOverride as { weeks?: number; details?: string };
        fields.push({ name: `⚠️ קודם למרות שלא היה פעיל ב-${o.weeks ?? 2} השבועות האחרונים`, value: o.details || "-" });
      }
      break;
    case "staff.remove":
      title = "📤 הוסר מהצוות";
      fields.push({ name: "דרגה", value: rank(p.rank), inline: true });
      if (p.via === "role-removed") fields.push({ name: "איך", value: "רול הדרגה הורד ידנית", inline: true });
      if (p.via === "kicked-in-discord") fields.push({ name: "איך", value: "הועף מהשרת ידנית בדיסקורד", inline: true });
      if (p.via === "left-server") fields.push({ name: "איך", value: "עזב את השרת", inline: true });
      if (p.via === "kicked-in-discord" && p.reason) fields.push({ name: "סיבה", value: String(p.reason) });
      break;
    case "staff.name": title = "✏️ שם שונה"; fields.push({ name: "שם", value: `${p.from ?? "-"} ← ${p.to ?? "-"}`, inline: true }); break;
    case "staff.activity":
      title = "📈 סטטוס פעילות שונה";
      fields.push({ name: "פעילות", value: `${ACTIVITY[String(p.from)] ?? "-"} ← ${ACTIVITY[String(p.to)] ?? "-"}`, inline: true });
      break;
    case "staff.notslot":
      title = p.notSlot ? "🔕 סומן לא סלוט" : "🔔 הוסר הסימון לא סלוט";
      if (p.reason) fields.push({ name: "סיבה", value: String(p.reason) });
      break;
    case "staff.note": title = "🗒️ הערת הנהלה"; fields.push({ name: "הערה", value: String(p.text ?? "-") }); break;
    case "staff.message": title = "📨 הודעה פרטית מהאתר"; fields.push({ name: "ההודעה", value: String(p.text ?? "-") }); break;
    case "staff.message.bulk": {
      const to = Array.isArray(p.to) ? (p.to as { name?: string }[]).map((x) => x.name ?? "?") : [];
      const failed = Array.isArray(p.failed) ? (p.failed as string[]) : [];
      title = `📨 הודעה פרטית מהאתר ל-${to.length} חברי צוות`;
      fields.push({ name: "ההודעה", value: String(p.text ?? "-") }, { name: `נשלח ל-${to.length}`, value: namesList(to) });
      if (failed.length) fields.push({ name: `לא נשלח ל-${failed.length}`, value: namesList(failed) });
      break;
    }
    case "staff.message.broadcast":
    case "staff.message.schedule": {
      // חברי ההנהלה רק כמספר: אין שמות של ההנהלה בלוגים בדיסקורד
      const to = Array.isArray(p.to) ? (p.to as { name?: string }[]).map((x) => x.name ?? "?") : [];
      const mgmt = Number(p.mgmt ?? 0);
      const skipped = Array.isArray(p.skipped) ? (p.skipped as string[]) : [];
      const scheduled = row.action === "staff.message.schedule";
      title = `${scheduled ? "⏰ תוזמנה הודעה" : "📨 נשלחה הודעה"} #${String(p.number ?? "-")} מעמוד ההודעות`;
      fields.push({ name: "כותרת", value: String(p.title ?? "-").slice(0, 200), inline: true });
      if (scheduled && p.sendAt) fields.push({ name: "מתי", value: `<t:${Math.floor(+new Date(String(p.sendAt)) / 1000)}:F>`, inline: true });
      if (p.audience) fields.push({ name: "למי", value: String(p.audience).slice(0, 300), inline: true });
      fields.push({ name: "ההודעה", value: String(p.text ?? "-").slice(0, 1000) });
      if (to.length) fields.push({ name: `צוות (${to.length})`, value: namesList(to) });
      if (mgmt) fields.push({ name: "הנהלה", value: String(mgmt), inline: true });
      if (skipped.length) fields.push({ name: `לא יקבלו (${skipped.length})`, value: namesList(skipped) });
      break;
    }
    case "staff.message.dispatch":
      title = `📨 נשלחה הודעה מתוזמנת #${String(p.number ?? "-")}`;
      fields.push({ name: "כותרת", value: String(p.title ?? "-").slice(0, 200), inline: true }, { name: "נכנסו לתור", value: String(p.queued ?? 0), inline: true });
      if (Number(p.skipped)) fields.push({ name: "דולגו (יצאו מהצוות או מההנהלה)", value: String(p.skipped), inline: true });
      break;
    case "staff.message.cancel":
      title = `🚫 בוטלה הודעה מתוזמנת #${String(p.number ?? "-")}`;
      fields.push({ name: "כותרת", value: String(p.title ?? "-").slice(0, 200), inline: true });
      if (p.why) fields.push({ name: "למה", value: String(p.why) });
      break;
    case "staff.message.sendnow":
      title = "📨 הודעה מתוזמנת נשלחה מיד מהאתר";
      break;
    case "candidates.send": {
      const kindName = p.kind === "training" ? "הדרכה" : "התקבל לצוות";
      const to = Array.isArray(p.to) ? (p.to as string[]).map((id) => `<@${id}>`) : [];
      title = `📬 הודעה למועמדים (${kindName}) · סבב #${String(p.number ?? p.batch ?? "-")}`;
      fields.push(
        { name: "ההודעה", value: String(p.text || "(רק תמונה)").slice(0, 1000) },
        { name: "תמונה", value: p.image ? "כן" : "לא", inline: true },
        { name: "נכנסו לתור", value: String(p.queued ?? 0), inline: true },
        { name: "דולגו", value: String(p.skipped ?? 0), inline: true },
        { name: `נמענים (${to.length})`, value: namesList(to) },
      );
      break;
    }
    case "candidates.template":
      title = `📬 עודכנה תבנית הודעה למועמדים (${p.kind === "training" ? "הדרכה" : "התקבל לצוות"})`;
      fields.push({ name: "מה השתנה", value: p.what === "text" ? "טקסט" : p.what === "image" ? "תמונה" : "התמונה הוסרה", inline: true });
      break;
    case "config.permissions":
      title = "🔐 ההרשאות עודכנו";
      fields.push({ name: "פעולות בטבלה", value: String(Object.keys(p).length) });
      break;
    case "config.settings":
      title = "⚙️ ההגדרות עודכנו";
      fields.push({ name: "מה השתנה", value: Object.keys(p).join(", ") || "-" });
      break;
    case "cmd.export": title = "⬇️ ייצוא לאקסל"; fields.push({ name: "מה", value: EXPORT[String(p.kind)] ?? String(p.kind ?? "-"), inline: true }); break;
    case "activity.evaluate": title = "📊 חישוב פעילות"; fields.push({ name: "חברי צוות", value: String(p.members ?? "-"), inline: true }); break;
    case "channel.archive": title = "📦 החדר האישי הועבר לארכיון"; break;
    case "channel.delete": title = "🗑️ החדר האישי נמחק"; break;
    case "channel.keep": title = "📁 החדר האישי נשאר"; break;
    case "warn.give":
      title = `⚠️ אזהרה ${num} ניתנה`;
      fields.push({ name: "סוג", value: warnType(p.type), inline: true }, { name: "סיבה", value: String(p.reason ?? "-") });
      fields.push({ name: "תרד", value: date(p.expiresAt) ?? "ללא תפוגה", inline: true });
      break;
    case "warn.remove":
      title = `✅ אזהרה ${num} הוסרה`;
      fields.push({ name: "סוג", value: warnType(p.type), inline: true }, { name: "האזהרה", value: String(p.reason ?? "-") });
      if (p.why) fields.push({ name: "סיבת ההסרה", value: String(p.why) });
      break;
    case "warn.expire":
      title = `⌛ אזהרה ${num} ירדה (פג תוקף)`;
      fields.push({ name: "סוג", value: warnType(p.type), inline: true }, { name: "האזהרה", value: String(p.reason ?? "-") });
      break;
    case "blacklist.add":
      title = `⛔ נוסף לרשימה השחורה #${p.number ?? ""}`;
      fields.push({ name: "עד", value: date(p.expiresAt) ?? "לתמיד", inline: true });
      if (p.rank) fields.push({ name: "היה בצוות", value: rank(p.rank), inline: true });
      fields.push({ name: "סיבה", value: String(p.reason ?? "-") });
      if (p.locked) fields.push(LOCKED);
      break;
    case "blacklist.lift":
      title = `✅ הורד מהרשימה השחורה #${p.number ?? ""}`;
      fields.push({ name: "החסימה", value: String(p.reason ?? "-") });
      if (p.why) fields.push({ name: "סיבת ההורדה", value: String(p.why) });
      break;
    case "blacklist.expire":
      title = `⌛ החסימה ברשימה השחורה הסתיימה #${p.number ?? ""}`;
      fields.push({ name: "החסימה", value: String(p.reason ?? "-") });
      break;
    case "rankhold.add":
      title = `⏸️ קידום עוכב #${p.number ?? ""}`;
      fields.push({ name: "עד", value: date(p.expiresAt) ?? "לתמיד", inline: true }, { name: "סיבה", value: String(p.reason ?? "-") });
      if (p.locked) fields.push(LOCKED);
      break;
    case "rankhold.lock": title = `🔒 עיכוב #${p.number ?? ""} ננעל`; fields.push({ name: "העיכוב", value: String(p.reason ?? "-") }); break;
    case "rankhold.unlock": title = `🔓 עיכוב #${p.number ?? ""} נפתח`; fields.push({ name: "העיכוב", value: String(p.reason ?? "-") }); break;
    case "blacklist.lock": title = `🔒 חסימה #${p.number ?? ""} ננעלה`; fields.push({ name: "החסימה", value: String(p.reason ?? "-") }); break;
    case "blacklist.unlock": title = `🔓 חסימה #${p.number ?? ""} נפתחה`; fields.push({ name: "החסימה", value: String(p.reason ?? "-") }); break;
    case "rankhold.lift":
      title = `▶️ עיכוב קידום הוסר #${p.number ?? ""}`;
      fields.push({ name: "העיכוב", value: String(p.reason ?? "-") });
      if (p.why) fields.push({ name: "סיבת ההסרה", value: String(p.why) });
      break;
    case "rankhold.expire":
      title = `⏯️ עיכוב קידום הסתיים #${p.number ?? ""}`;
      fields.push({ name: "העיכוב", value: String(p.reason ?? "-") });
      break;
    case "leave.add":
      title = "🗓️ היעדרות חדשה";
      fields.push({ name: "מתאריך", value: date(p.fromDate) ?? "-", inline: true }, { name: "עד", value: date(p.toDate) ?? "-", inline: true });
      if (p.reason) fields.push({ name: "סיבה", value: String(p.reason) });
      break;
    case "leave.end": title = "🔙 היעדרות הסתיימה מוקדם"; break;
    case "leave.start":
      title = "🗓️ היעדרות התחילה";
      fields.push({ name: "עד", value: date(p.toDate) ?? "-", inline: true });
      break;
    case "leave.request":
      title = `📝 בקשת היעדרות #${p.number ?? ""}`;
      fields.push({ name: "מתאריך", value: date(p.fromDate) ?? "-", inline: true }, { name: "עד", value: date(p.toDate) ?? "-", inline: true });
      if (p.reason) fields.push({ name: "סיבה", value: String(p.reason) });
      break;
    case "leave.cancel":
      title = `🚫 בקשת היעדרות #${p.number ?? ""} בוטלה על ידי המבקש`;
      fields.push({ name: "מתאריך", value: date(p.fromDate) ?? "-", inline: true }, { name: "עד", value: date(p.toDate) ?? "-", inline: true });
      break;
    case "leave.deny":
      title = `❌ בקשת היעדרות #${p.number ?? ""} נדחתה`;
      fields.push({ name: "מתאריך", value: date(p.fromDate) ?? "-", inline: true }, { name: "עד", value: date(p.toDate) ?? "-", inline: true });
      if (p.denyReason) fields.push({ name: "סיבת הדחייה", value: String(p.denyReason) });
      break;
    case "leave.expire": title = "🔙 היעדרות הסתיימה"; fields.push({ name: "עד", value: date(p.toDate) ?? "-", inline: true }); break;
    case "content.command.add": case "content.command.edit": case "content.command.hide": case "content.command.restore": case "content.command.move":
      title = ({ add: "📖 פקודה נוספה", edit: "📖 פקודה עודכנה", hide: "🙈 פקודה הוסרה מהעמוד", restore: "↩️ פקודה חזרה לעמוד", move: "↕️ סדר הפקודות שונה" } as Record<string, string>)[row.action.split(".")[2]!]!;
      fields.push({ name: "פקודה", value: String(p.cmd ?? "-") });
      if (p.changed) fields.push(changedField(p.changed));
      break;
    case "content.param.edit": title = "🧩 שדה בבונה הפקודה עודכן"; fields.push({ name: "שדה", value: `{${String(p.name ?? "-")}}` }); break;
    case "content.guide.edit": title = "🎓 מדריך ההדרכה עודכן"; fields.push({ name: "הדרכה", value: rank(p.rankKey), inline: true }); break;
    case "content.chapter.add": case "content.chapter.edit": case "content.chapter.hide": case "content.chapter.restore": case "content.chapter.move":
      title = ({ add: "🎓 פרק נוסף להדרכה", edit: "🎓 פרק בהדרכה עודכן", hide: "🙈 פרק הוסר מההדרכה", restore: "↩️ פרק חזר להדרכה", move: "↕️ סדר הפרקים שונה" } as Record<string, string>)[row.action.split(".")[2]!]!;
      fields.push({ name: "הדרכה", value: rank(p.rankKey), inline: true }, { name: "פרק", value: String(p.title ?? "-"), inline: true });
      if (p.changed) fields.push(changedField(p.changed));
      break;
    case "sit.add": title = `👀 צפייה בסיט ${num}`; fields.push({ name: "כמות סיטים", value: String(p.sits ?? "-"), inline: true }); break;
    case "sit.hide": title = `🙈 צפייה בסיט ${num} הוסרה מהאתר`; break;
    case "talkneed.add": title = `🗣️ נוסף ל"צריכים שיחה" ${num}`; break;
    case "talkneed.auto": title = `🗣️ "צריכים שיחה": נוספו מי שלא עברו מינימום`;
      fields.push({ name: "נוספו", value: String(p.added ?? 0), inline: true }, { name: "עודכנו", value: String(p.updated ?? 0), inline: true }); break;
    case "talkneed.update": title = `✏️ "צריכים שיחה" ${num} עודכן`; break;
    case "talkneed.done": title = `✅ התקיימה שיחה ${num}`;
      fields.push({ name: "סומן", value: p.via === "discord" ? "בדיסקורד" : "באתר", inline: true });
      if (p.talk) fields.push({ name: "התפקדות שיחה", value: `#${p.talk}`, inline: true });
      break;
    case "talkneed.cancel": title = `🚫 "צריכים שיחה" ${num} בוטל`; break;
    case "talkneed.remind": title = p.at ? `⏰ נקבעה תזכורת ל"צריכים שיחה" ${num}` : `⏰ בוטלה התזכורת ל"צריכים שיחה" ${num}`;
      if (p.at) fields.push({ name: "מתי", value: date(p.at)!, inline: true });
      break;
    case "talkneed.board": title = `🗣️ הודעת "צריכים שיחה" פורסמה מחדש`; break;
    case "talks.round.add": title = `💬 נפתח סבב שיחות אישיות ${num}`; fields.push({ name: "סבב", value: String(p.title ?? "-"), inline: true }); break;
    case "talks.round.edit": title = `✏️ סבב שיחות אישיות ${num} עודכן`; fields.push({ name: "סבב", value: String(p.title ?? "-"), inline: true }); break;
    case "talks.round.close": title = `🔒 סבב שיחות אישיות ${num} נסגר`; fields.push({ name: "סבב", value: String(p.title ?? "-"), inline: true }); break;
    case "talks.round.transfer": title = `🔀 שיוך הוחלף בסבב שיחות אישיות ${num}`;
      fields.push({ name: "אחראים", value: Array.isArray(p.interviewerIds) && p.interviewerIds.length ? p.interviewerIds.map((id) => `<@${String(id)}>`).join(", ") : "חזר לקבוצה של הדרגה", inline: true });
      break;
    case "talks.manager.grant": title = "🔐 ניתנה הרשאת ניהול סבבי שיחות"; break;
    case "talks.manager.revoke": title = "🔐 הוסרה הרשאת ניהול סבבי שיחות"; break;
    case "talks.followup.done": title = `✅ נושא מעקב משיחה ${num} טופל`; break;
    default: {
      title = `⚙️ ${row.action.startsWith("cmd.") ? "/" + row.action.slice(4).replace(/\./g, " ") : row.action}`;
      const details = Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== "");
      if (details.length) {
        fields.push({ name: "פרטים", value: details.map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join("\n").slice(0, 1024) });
      }
    }
  }
  return { title: title.replace(/\s+/g, " ").trim(), fields };
}

/**
 * קובץ CSV לאקסל: BOM כדי שאקסל יזהה עברית, ותאים שמתחילים ב-= + - @ (או טאב / שורה חדשה לפניהם)
 * נשמרים כטקסט ולא מורצים כנוסחה.
 */
export function toCsv(headers: string[], rows: (string | number | boolean | null | undefined)[][]): string {
  const cell = (v: string | number | boolean | null | undefined) => {
    if (v === null || v === undefined) return "";
    let s = String(v);
    if (typeof v === "string" && /^[\s]*[=+\-@]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

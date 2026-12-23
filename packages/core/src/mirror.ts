import { formatShortDate, formatSlashDate } from "./dates.js";
import { TALK_TEXT_MAX } from "./talkLimits.js";

/** ערוצי ההתפקדויות בשרת השני */
export const MIRROR_KINDS = ["warnings", "mgmtWarnings", "blacklist", "promote", "demote", "talks", "trainings", "teleports", "events"] as const;
export type MirrorKind = (typeof MIRROR_KINDS)[number];

/** הפעולות שנשלחות לשרת השני. כל השאר נשאר רק בשרת הראשי. */
export const MIRROR_ACTIONS = ["warn.give", "mgmt.warn.give", "blacklist.add", "staff.setrank", "staff.remove", "talk.add", "training.add", "teleport.add", "event.add"] as const;

export interface MirrorRow { action: string; payload?: unknown }

/** לאיזה ערוץ הולכת פעולה. null = לא נשלחת לשרת השני. */
export function routeMirror(row: MirrorRow, rankLevels: Record<string, number>): MirrorKind | null {
  const p = (row.payload ?? {}) as Record<string, unknown>;
  switch (row.action) {
    case "warn.give": return "warnings";
    case "mgmt.warn.give": return "mgmtWarnings";
    case "blacklist.add": return "blacklist";
    case "talk.add": return "talks";
    case "training.add": return "trainings";
    case "teleport.add": return "teleports";
    case "event.add": return "events";
    // הסרה מהצוות נשלחת כהורדה בדרגה.
    // בלי סיבה אין טופס מאחורי השינוי (רול ידני, יציאה או Kick בדיסקורד), ובכוונה לא נשלח
    case "staff.remove": return p.reason ? "demote" : null;
    case "staff.setrank":
      if (!p.reason) return null;
      return (rankLevels[String(p.to)] ?? 0) > (rankLevels[String(p.from)] ?? 0) ? "promote" : "demote";
  }
  return null;
}

export interface MirrorMessage {
  /** יכול להיות ארוך מהודעה אחת (שיחה אישית ארוכה). השליחה מפצלת עם splitDiscord */
  content: string;
  /** מי מתויג. כל תיוג אחר בטקסט החופשי לא יפעל */
  users: string[];
  roles: string[];
}

const NOT_GIVEN = "לא צוין";

/** ההודעה לשרת השני, בדיוק לפי הפורמט של כל ערוץ. null = הפעולה לא נשלחת. */
export function renderMirror(
  row: MirrorRow & { target?: string | null; createdAt: Date },
  rankLevels: Record<string, number>,
  rankNames: Record<string, string>,
  blacklistRoleId: string | null,
): MirrorMessage | null {
  const kind = routeMirror(row, rankLevels);
  if (!kind) return null;
  const p = (row.payload ?? {}) as Record<string, unknown>;
  const target = row.target ?? "";
  const tag = `<@${target}>`;
  const text = (v: unknown, max = 500) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : NOT_GIVEN);
  const rank = (v: unknown) => (typeof v === "string" ? rankNames[v] ?? v : NOT_GIVEN);
  const until = (format: (d: Date) => string) => (p.expiresAt ? format(new Date(String(p.expiresAt))) : null);
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const tags = (list: string[]) => list.map((id) => `<@${id}>`).join(" ") || NOT_GIVEN;

  const message = (lines: string[], users: string[] = [target], roles: string[] = []): MirrorMessage => ({
    content: lines.join("\n"),
    users: [...new Set(users)],
    roles,
  });

  switch (kind) {
    case "warnings":
      return message([
        `תיוג החבר צוות: ${tag}`,
        `תפקיד נוכחי: ${rank(p.rank)}`,
        `סיבת האזהרה: ${text(p.reason)}`,
        `הסבר מפורט: ${text(p.detail, 600)}`,
        `תאריך קבלת האזהרה: ${formatShortDate(row.createdAt)}`,
        `תאריך תום האזהרה: ${until(formatShortDate) ?? "ללא תפוגה"}`,
        `הערות: ${text(p.notes)}`,
      ]);
    case "mgmtWarnings":
      return message([
        `תיוג חבר ההנהלה: ${tag}`,
        `תפקיד נוכחי: ${text(p.role, 100)}`,
        `סיבת האזהרה: ${text(p.reason)}`,
        `תאריך קבלת האזהרה: ${formatSlashDate(row.createdAt)}`,
        `תאריך תום האזהרה: ${typeof p.expiryText === "string" && p.expiryText.trim() ? p.expiryText.trim().slice(0, 200) : until(formatSlashDate) ?? "ללא תפוגה"}`,
      ]);
    case "blacklist": {
      const approver = typeof p.approvedBy === "string" ? p.approvedBy : null;
      const expiry = until(formatShortDate);
      return message([
        `חבר הצוות: ${tag}`,
        `סיבת הבלאקליסט: ${text(p.reason)}`,
        `משך הבלאקליסט: ${expiry ? `עד ${expiry}` : "תמידי"}`,
        `הערות: ${text(p.notes)}`,
        `אישור: ${approver ? `<@${approver}>` : NOT_GIVEN}`,
        ...(blacklistRoleId ? [`<@&${blacklistRoleId}>`] : []),
      ], approver ? [target, approver] : [target], blacklistRoleId ? [blacklistRoleId] : []);
    }
    case "promote":
      return message([
        `תיוג החבר צוות: ${tag}`,
        `תפקיד קודם: ${rank(p.from)}`,
        `תפקיד חדש: ${rank(p.to)}`,
        `סיבת הקידום: ${text(p.reason)}`,
        `הערות: ${text(p.notes)}`,
      ]);
    case "demote": {
      const removal = row.action === "staff.remove";
      return message([
        `תיוג חבר הצוות : ${tag}`,
        `תפקיד נוכחי : ${rank(removal ? p.rank : p.from)}`,
        `תפקיד חדש : ${removal ? text(p.newRole, 100) : rank(p.to)}`,
        `סיבת ההורדה : ${text(p.reason)}`,
        `הערות : ${text(p.notes)}`,
      ]);
    }
    case "talks": {
      const attendees = ids(p.attendees);
      return message([
        `תיוג החבר צוות: ${tag}`,
        `נושא השיחה: ${text(p.subject, 300)}`,
        `חברי ההנהלה שנכחו בשיחה: ${tags(attendees)}`,
        // שיחה אישית בסבב: שלושת שדות הסיכום במקום "הערות" (ההערות שם הן הסיכום).
        // "בוצעה שיחה" (בלי שדות סיכום) יוצאת כמו רישום שיחה רגיל
        ...(p.roundId && typeof p.raised === "string" && p.raised.trim()
          ? [
            `דברים שעלו בשיחה: ${text(p.raised, TALK_TEXT_MAX)}`,
            `הערות הנהלה: ${text(p.mgmtNotes, TALK_TEXT_MAX)}`,
            `סיכום: ${text(p.summary, TALK_TEXT_MAX)}`,
            ...(typeof p.minChange === "string" && p.minChange.trim() ? [`עדכון במינימום: ${text(p.minChange, TALK_TEXT_MAX)}`] : []),
          ]
          : [`הערות: ${text(p.notes, 1000)}`]),
      ], [target, ...attendees]);
    }
    case "trainings": {
      const trainees = ids(p.trainees);
      return message([
        `תיוג חבר הנהלה: ${tag}`,
        `תיוג הנבחנים: ${tags(trainees)}`,
        `נושא: ${text(p.subject, 300)}`,
        `הערות: ${text(p.notes)}`,
      ], [target, ...trainees]);
    }
    case "teleports": {
      const by = typeof p.by === "string" && /^\d{17,20}$/.test(p.by) ? p.by : null;
      return message([
        `שם ההנהלה ששיגר: ${by ? `<@${by}>` : NOT_GIVEN}`,
        `סיבה: ${text(p.reason)}`,
        `סיבה מפורטת: ${text(p.detail, 800)}`,
        `מה שוגר: ${text(p.items, 800)}`,
        `למי שוגר: ${target ? tag : text(p.to, 100)}`,
        `איפה בוצע ההחזר: ${text(p.where, 200)}`,
      ], [by, target].filter((x): x is string => !!x));
    }
    case "events": {
      const attendees = ids(p.attendees);
      const staff = ids(p.staff);
      return message([
        `תיוג חברי ההנהלה שנכחו באיוונט: ${tags(attendees)}`,
        `תיוג חברי הצוות שנכחו באיוונט: ${tags(staff)}`,
        `שם האיוונט: ${text(p.name, 200)}`,
        `הסבר האיוונט בקצרה: ${text(p.summary, 600)}`,
        `מה שוגר למטרת האיוונט: ${text(p.teleported, 600)}`,
        `באיזה שעה התחיל האיוונט: ${text(p.start, 50)}`,
        `באיזה שעה הסתיים האיוונט: ${text(p.end, 50)}`,
        `האם ניתנה התראה מראש בדיסקורד על האיוונט / איוונט ספונטני למי בשרת: ${text(p.notice, 200)}`,
        `סכום הפרס שניתן למנצחים (סכום כולל): ${text(p.prize, 200)}`,
      ], [...attendees, ...staff]);
    }
  }
}

/** מזהי משתמשים מטקסט: תיוגים או מספרים, כל אדם פעם אחת. */
export function parseUserIds(input: string): string[] {
  return [...new Set([...input.matchAll(/(?<!\d)\d{17,20}(?!\d)/g)].map((m) => m[0]))];
}

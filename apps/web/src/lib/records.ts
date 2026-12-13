/**
 * נוסח להעתקה לדיסקורד של התפקדויות מהאתר: חסימה, שיחה והדרכה.
 * מזהי Discord הופכים לתיוג <@ID>. שדה ריק מוצג כ"‹חסר›", כדי שיהיה ברור מה עוד לא מולא.
 */

export const MISSING = "‹חסר›";

/** כל מזהי ה-Discord בטקסט (מספרים, תיוגים או קישורים), בלי כפילויות */
export function idsIn(raw: string): string[] {
  return [...new Set([...raw.matchAll(/(?<!\d)\d{17,20}(?!\d)/g)].map((m) => m[0]))];
}

/** תיוגים מתוך הטקסט. אין מזהים: הטקסט כמו שהוא (למשל שם בשרת המשחק) */
export function mentions(raw: string): string {
  const ids = idsIn(raw);
  if (ids.length) return ids.map((id) => `<@${id}>`).join(" ");
  return raw.trim() || MISSING;
}

const val = (s: string) => s.trim() || MISSING;

export const BLOCK_KINDS = ["רפורטים", "נשקים", "טיקטים"] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

export interface BlockForm { by: string; player: string; kind: BlockKind | ""; reason: string }

export function blockText(f: BlockForm): string {
  return [
    "**התפקדות חסימה**",
    `תיוג ההנהלה שביצעה: ${mentions(f.by)}`,
    `תיוג השחקן: ${mentions(f.player)}`,
    `סוג החסימה: ${f.kind || MISSING}`,
    `סיבה מפורטת: ${val(f.reason)}`,
  ].join("\n");
}

/** מה חסר בטופס החסימה. ריק: אפשר להעתיק */
export function blockMissing(f: BlockForm): string[] {
  const out: string[] = [];
  if (!idsIn(f.by).length) out.push("תיוג ההנהלה שביצעה");
  if (!f.player.trim()) out.push("תיוג השחקן");
  if (!f.kind) out.push("סוג החסימה");
  if (!f.reason.trim()) out.push("סיבה מפורטת");
  return out;
}

export interface TalkForm { discordId: string; subject: string; attendees: string; notes: string }

export function talkText(f: TalkForm): string {
  return [
    "**התפקדות שיחה**",
    `חבר הצוות: ${mentions(f.discordId)}`,
    `נושא השיחה: ${val(f.subject)}`,
    `נכחו: ${mentions(f.attendees)}`,
    `הערות: ${val(f.notes)}`,
  ].join("\n");
}

export interface TrainingForm { trainerId: string; trainees: string; subject: string; notes: string }

/** me: מי שממלא, כשלא צוין מי העביר */
export function trainingText(f: TrainingForm, me: string): string {
  return [
    "**התפקדות הדרכה**",
    `העביר: ${mentions(f.trainerId.trim() ? f.trainerId : me)}`,
    `נבחנים: ${mentions(f.trainees)}`,
    `נושא: ${val(f.subject)}`,
    `הערות: ${val(f.notes)}`,
  ].join("\n");
}

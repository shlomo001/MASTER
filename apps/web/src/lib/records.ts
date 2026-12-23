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

export interface TalkSummaryForm { raised: string; mgmtNotes: string; summary: string; minChange?: string }

/**
 * הסיכום לחדר האישי של חבר הצוות אחרי שיחה אישית, בפורמט של ההנהלה.
 * זהה ל-talkRoomText ב-packages/core (מה שהבוט שולח). בדיקה ב-records.test.ts משווה בין השתיים.
 */
export function talkSummaryText(name: string, f: TalkSummaryForm): string {
  const min = f.minChange?.trim();
  return [
    `### סיכום שיחה אישית ומשמעת | ${name.trim() || MISSING}`,
    "",
    "**דברים שעלו בשיחה:**",
    val(f.raised),
    "",
    "**הערות הנהלה:**",
    f.mgmtNotes.trim() || "אין",
    "",
    "**סיכום:**",
    val(f.summary),
    ...(min ? ["", "**עדכון במינימום:**", min] : []),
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

export const TELEPORT_WHERE = ["בשרת", "קוד"] as const;
export interface TeleportItem { name: string; qty: string }
export interface TeleportForm { by: string; reason: string; detail: string; items: TeleportItem[]; to: string; where: string }

const itemLine = (i: TeleportItem) => `${i.name.trim()}${i.qty.trim() ? ` x${i.qty.trim()}` : ""}`;
const filledItems = (f: TeleportForm) => f.items.filter((i) => i.name.trim());

/** מה שוגר, כטקסט אחד: פריט בשורה */
export const teleportItems = (f: TeleportForm) => filledItems(f).map(itemLine).join("\n");

/** בדיוק בפורמט של ערוץ השיגורים. זהה למה שהבוט שולח (packages/core/src/mirror.ts) */
export function teleportText(f: TeleportForm): string {
  const items = filledItems(f);
  const what = items.length === 0 ? ` ${MISSING}` : items.length === 1 ? ` ${itemLine(items[0]!)}` : "\n" + items.map((i) => `- ${itemLine(i)}`).join("\n");
  return [
    `שם ההנהלה ששיגר: ${mentions(f.by)}`,
    `סיבה: ${val(f.reason)}`,
    `סיבה מפורטת: ${val(f.detail)}`,
    `מה שוגר:${what}`,
    `למי שוגר: ${mentions(f.to)}`,
    `איפה בוצע ההחזר: ${val(f.where)}`,
  ].join("\n");
}

/** מה לא מולא. אף שדה לא חובה: רק תזכורת */
export function teleportMissing(f: TeleportForm): string[] {
  const out: string[] = [];
  if (!idsIn(f.by).length) out.push("שם ההנהלה ששיגר");
  if (!f.reason.trim()) out.push("סיבה");
  if (!f.detail.trim()) out.push("סיבה מפורטת");
  if (!filledItems(f).length) out.push("מה שוגר");
  if (!f.to.trim()) out.push("למי שוגר");
  if (!f.where.trim()) out.push("איפה בוצע ההחזר");
  return out;
}

// ---------- איוונטים ----------

export const EVENT_NAMES = ["סומו", "סומו עם זון", "מחבואים Hide & Seek", "GunGame", "PUBG", "איוונט ירי", "מצא את הרכב"] as const;
export const GREETINGS = ["בוקר טוב", "צהרים טובים", "אחר הצהריים טובים", "ערב טוב", "לילה טוב"] as const;

export const DEFAULT_EVENT_RULES = [
  "שוטרים ומד\"א יכולים להשתתף, אך חובה לרדת מהתפקיד לפני תחילתו.",
  "שחקן אשר יגיע במטרה להרוס את האיוונט ייענש בחומרה ע\"י צוות והנהלת השרת.",
  "אין לעשות ריספאון באמצע האיוונט, אחרת הדברים שלכם יכולים להעלם",
].join("\n");

export interface EventAnnounceForm { greeting: string; time: string; name: string; prizes: [string, string, string]; rules: string; everyone: boolean }

export const emptyAnnounce = (): EventAnnounceForm => ({
  greeting: "צהרים טובים", time: "", name: "", prizes: ["75 אלף", "50 אלף", "25 אלף"], rules: DEFAULT_EVENT_RULES, everyone: true,
});

/** הודעה על איוונט, לפי התבנית של ההנהלה. להעתקה בלבד */
export function eventAnnounceText(f: EventAnnounceForm): string {
  const place = ["מקום ראשון", "מקום שני", "מקום שלישי"] as const;
  const medal = ["🥇", "🥈", "🥉"] as const;
  const prizes = f.prizes.map((p, i) => (p.trim() ? `${place[i]} - ${p.trim()} ${medal[i]}` : "")).filter(Boolean);
  const rules = f.rules.split("\n").map((r) => r.trim().replace(/^[*-]\s*/, "")).filter(Boolean);
  return [
    `:nglogo: !!! שחקנים יקרים ${f.greeting.trim() || "שלום"}`,
    `━━━ היום בשעה ${f.time.trim() || "‹שעה›"} יתקיים איוונט ${f.name.trim() || "‹שם איוונט›"} ━━━`,
    "הסבר קטן על האיוונט 📑",
    "כמה רגעים לפני התחלת האיוונט, הנהלת השרת תודיע על התחלת האיוונט באופן מאורגן,",
    "במהלך האיוונט תצטרכו להקשיב להוראות ולעמוד בהם.",
    ...(prizes.length ? ["פרסים לאיוונט | 💸", ...prizes] : []),
    ...(rules.length ? ["חוקי האיוונט | 📑", "", ...rules.map((r) => `* ${r}`)] : []),
    ...(f.everyone ? ["|| @everyone ||"] : []),
  ].join("\n");
}

export function announceMissing(f: EventAnnounceForm): string[] {
  return [...(f.time.trim() ? [] : ["שעה"]), ...(f.name.trim() ? [] : ["שם האיוונט"])];
}

export const EVENT_NOTICE = ["ניתנה התראה מראש בדיסקורד", "איוונט ספונטני"] as const;

export interface EventRecordForm { attendees: string; staff: string; name: string; summary: string; teleported: string; start: string; end: string; notice: string; prize: string }

export const emptyEventRecord = (me: string): EventRecordForm =>
  ({ attendees: me, staff: "", name: "", summary: "", teleported: "", start: "", end: "", notice: "", prize: "" });

/** התפקדות על איוונט שההנהלה עשתה. בדיוק בפורמט של הערוץ, וזהה למה שהבוט שולח (packages/core/src/mirror.ts) */
export function eventRecordText(f: EventRecordForm): string {
  const tags = (raw: string) => { const ids = idsIn(raw); return ids.length ? ids.map((id) => `<@${id}>`).join(" ") : MISSING; };
  return [
    `תיוג חברי ההנהלה שנכחו באיוונט: ${tags(f.attendees)}`,
    `תיוג חברי הצוות שנכחו באיוונט: ${tags(f.staff)}`,
    `שם האיוונט: ${val(f.name)}`,
    `הסבר האיוונט בקצרה: ${val(f.summary)}`,
    `מה שוגר למטרת האיוונט: ${val(f.teleported)}`,
    `באיזה שעה התחיל האיוונט: ${val(f.start)}`,
    `באיזה שעה הסתיים האיוונט: ${val(f.end)}`,
    `האם ניתנה התראה מראש בדיסקורד על האיוונט / איוונט ספונטני למי בשרת: ${val(f.notice)}`,
    `סכום הפרס שניתן למנצחים (סכום כולל): ${val(f.prize)}`,
  ].join("\n");
}

export function eventRecordMissing(f: EventRecordForm): string[] {
  const out: string[] = [];
  if (!idsIn(f.attendees).length) out.push("חברי ההנהלה שנכחו");
  if (!idsIn(f.staff).length) out.push("חברי הצוות שנכחו");
  const labels: [keyof EventRecordForm, string][] = [
    ["name", "שם האיוונט"], ["summary", "הסבר"], ["teleported", "מה שוגר"], ["start", "שעת התחלה"], ["end", "שעת סיום"], ["notice", "התראה מראש"], ["prize", "סכום הפרס"],
  ];
  for (const [k, l] of labels) if (!f[k].trim()) out.push(l);
  return out;
}

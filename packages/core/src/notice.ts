/**
 * הודעה מובנית (כותרת, תיאור, שדות) שהבוט מציג ככרטיס מעוצב.
 * ה-core לא תלוי בדיסקורד: הוא רק מתאר מה להציג, והבוט מחליט איך.
 */
export type NoticeTone = "info" | "success" | "warning" | "danger" | "neutral";

/** אדם ברשימה בתוך שדה, כנתונים לאתר (בדיסקורד מוצג רק value). */
export interface NoticeItem {
  id: string;
  /** אחוז הפעילות השבוע */
  pct?: number;
  /** ימים בדרגה (זכאים לקידום) */
  days?: number;
  /** עד מתי (היעדרות, עיכוב קידום), ISO */
  until?: string;
  note?: string;
}

export interface NoticeField {
  name: string;
  value: string;
  inline?: boolean;
  /** לאתר בלבד: מזהה קבוע של השדה, המספר, והאנשים שבו. הבוט מתעלם מהם. */
  key?: string;
  count?: number;
  items?: NoticeItem[];
}

export interface Notice {
  tone: NoticeTone;
  title: string;
  description?: string;
  fields?: NoticeField[];
}

const unix = (d: Date) => Math.floor(+d / 1000);

/** רגע מסוים בפורמט של דיסקורד: "Tuesday, October 13, 2026 10:42 PM (a day ago)", בשעון של מי שקורא. */
export function when(d: Date): string {
  return `<t:${unix(d)}:F> (<t:${unix(d)}:R>)`;
}

/** תאריך בלבד בפורמט של דיסקורד. */
export function day(d: Date): string {
  return `<t:${unix(d)}:D>`;
}

/** טקסט פשוט מהודעה (ללוגים ולבדיקות). */
export function noticeText(n: string | Notice): string {
  if (typeof n === "string") return n;
  return [n.title, n.description, ...(n.fields ?? []).map((f) => `${f.name}: ${f.value}`)].filter(Boolean).join("\n");
}

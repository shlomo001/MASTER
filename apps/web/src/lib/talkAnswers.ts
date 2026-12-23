import type { Chapter } from "../pages/guideParts";
import type { TalkSummaryForm } from "./records";
import { parseTraining } from "./trainingText";

/**
 * מה שכותבים בזמן שיחה אישית (תשובה לכל שאלה, הערות לחלק בלי שאלות), והמילוי של שדות הסיכום ממנו.
 * השאלות = שורות הרשימה ("- ") בפרק של מדריך השיחה.
 */
export type AutoFields = Pick<TalkSummaryForm, "raised" | "mgmtNotes" | "summary">;

export const answerKey = (chapterId: string, i: number) => `${chapterId}#${i}`;

/** השאלות של פרק: שורות הרשימה, אחרי החלפת (שם) */
export const questionsOf = (c: Chapter, name: string) => parseTraining(c.body.replaceAll("(שם)", name)).filter((b) => b.kind === "li").map((b) => b.text);
/** חלק ממוספר בלי שאלות (חוות דעת, סיכום): מקום להערות. פתיחה ודגשים בלי מספר: בלי */
export const hasNotes = (c: Chapter, name: string) => c.number != null && !questionsOf(c, name).length;

/**
 * מה שנכתב בשיחה, לשדות הסיכום: תשובות לשאלות לדברים שעלו, הערות מחלק "חוות דעת" להערות הנהלה,
 * ומחלק "סיכום" לסיכום. הערות מחלק אחר מצטרפות לדברים שעלו.
 */
export function autoSummary(chapters: Chapter[], name: string, answers: Record<string, string>, notes: Record<string, string>): AutoFields {
  const raised: string[] = [];
  const mgmt: string[] = [];
  const summary: string[] = [];
  for (const c of chapters) {
    questionsOf(c, name).forEach((q, i) => {
      const a = answers[answerKey(c.id, i)]?.trim();
      if (a) raised.push(`- ${q.trim()} ${a}`);
    });
    const n = notes[c.id]?.trim();
    if (!n) continue;
    if (c.title.includes("חוות דעת")) mgmt.push(n);
    else if (c.title.includes("סיכום")) summary.push(n);
    else raised.push(n);
  }
  return { raised: raised.join("\n"), mgmtNotes: mgmt.join("\n"), summary: summary.join("\n") };
}
/** שדה ריק, או שלא נגעו בו מאז המילוי האוטומטי הקודם: מקבל את הערך החדש */
export function mergeAuto(form: AutoFields, prev: AutoFields, next: AutoFields): AutoFields {
  const pick = (k: keyof AutoFields) => (!form[k].trim() || form[k] === prev[k] ? next[k] : form[k]);
  return { raised: pick("raised"), mgmtNotes: pick("mgmtNotes"), summary: pick("summary") };
}

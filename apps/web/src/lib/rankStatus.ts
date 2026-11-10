import type { Timeline } from "./types";

/**
 * השורה מתחת לפס הקידום בעמוד האישי.
 * לא כותבים לאיש הצוות שהוא "זכאי לקידום" (החלטת ההנהלה): אחרי זמן המינימום השורה זהה, יש מה שחוסם או אין.
 */
export function rankStatus(promo: Timeline["promo"], held: boolean): string {
  return !promo.nextRankName
    ? "הגעת לדרגה הגבוהה ביותר"
    : held ? "הקידום מעוכב"
    : promo.daysLeft ? `עוד ${promo.daysLeft} ימים עד זמן המינימום לדרגת ${promo.nextRankName}`
    : `עבר זמן המינימום לדרגת ${promo.nextRankName}`;
}

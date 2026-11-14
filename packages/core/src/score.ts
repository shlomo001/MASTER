import type { Warning, WarningType } from "@ng/db";
import type { Settings } from "./settings.js";

export type ActiveWarning = Pick<Warning, "type" | "active" | "expiresAt">;

/** אזהרה פעילה: לא הוסרה, ועוד לא פגה (נכון לרגע now). */
export const isActiveWarning = (w: Pick<Warning, "active" | "expiresAt">, now = new Date()) =>
  w.active && (!w.expiresAt || w.expiresAt > now);

/** סכום משקלי האזהרות הפעילות (נכון לרגע now). */
export function warningWeight(
  warnings: ActiveWarning[],
  settings: Pick<Settings, "warnWeight">,
  now = new Date(),
): number {
  return warnings
    .filter((w) => isActiveWarning(w, now))
    .reduce((sum, w) => sum + settings.warnWeight[w.type as WarningType], 0);
}

/** ציון 0-3: 0 טוב מאוד, 1 טוב, 2 סביר, 3 רע. */
export function computeScore(weight: number, t: Settings["scoreThresholds"]): 0 | 1 | 2 | 3 {
  if (weight <= 0) return 0;
  if (weight <= t.good) return 1;
  if (weight <= t.fair) return 2;
  return 3;
}

export const SCORE_LABELS = ["0-טוב מאוד", "1-טוב", "2-סביר", "3-רע"] as const;

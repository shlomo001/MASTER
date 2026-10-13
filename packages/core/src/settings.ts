import { prisma } from "@ng/db";

export interface Settings {
  /** ימים עד תפוגה לפי סוג אזהרה, null = ללא תפוגה */
  warnExpiryDays: { SINGLE: number | null; DOUBLE: number | null; PRE_REMOVAL: number | null };
  /** משקל כל סוג אזהרה בחישוב הציון */
  warnWeight: { SINGLE: number; DOUBLE: number; PRE_REMOVAL: number };
  /** סף משקל כולל להתראה להנהלה */
  alertWeightThreshold: number;
  /** ציון 0-3 מחושב: סף משקל לכל ציון */
  scoreThresholds: { good: number; fair: number; bad: number };
  /** כמה ימים לפני תפוגה לשלוח תזכורת */
  expiryReminderDays: number;
  /** הפעלת/כיבוי התראות DM */
  dm: { warnGiven: boolean; warnRemoved: boolean; warnExpired: boolean; rankChanged: boolean };
  /** האם לחסום פעולה על מי שבדרגה שווה/גבוהה מהמבצע */
  blockSameOrHigherRank: boolean;
  /** יום בשבוע (0=ראשון) ושעה לשליחת הדוח השבועי */
  weeklyReport: { enabled: boolean; day: number; hour: number };
  /** קטגוריית ארכיון לחדרים אישיים של מי שהוסר */
  archiveCategoryId: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  warnExpiryDays: { SINGLE: 30, DOUBLE: 60, PRE_REMOVAL: null },
  warnWeight: { SINGLE: 1, DOUBLE: 2, PRE_REMOVAL: 3 },
  alertWeightThreshold: 3,
  scoreThresholds: { good: 1, fair: 2, bad: 3 },
  expiryReminderDays: 3,
  dm: { warnGiven: true, warnRemoved: true, warnExpired: true, rankChanged: true },
  blockSameOrHigherRank: true,
  weeklyReport: { enabled: true, day: 0, hour: 20 },
  archiveCategoryId: null,
};

const KEY = "settings";

export async function getSettings(): Promise<Settings> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const stored = (row?.value ?? {}) as Partial<Settings>;
  return deepMerge(DEFAULT_SETTINGS, stored);
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = deepMerge(await getSettings(), patch);
  await prisma.setting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: next as object },
    update: { value: next as object },
  });
  return next;
}

function deepMerge<T>(base: T, patch: unknown): T {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
    return (patch === undefined ? base : (patch as T));
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    out[k] = typeof v === "object" && v !== null && !Array.isArray(v)
      ? deepMerge((base as Record<string, unknown>)[k] ?? {}, v)
      : v;
  }
  return out as T;
}

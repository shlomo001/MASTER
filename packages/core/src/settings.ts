import { prisma } from "@ng/db";
import type { MirrorKind } from "./mirror.js";
import type { PermMatrix } from "./perms.js";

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
  dm: { warnGiven: boolean; warnRemoved: boolean; warnExpired: boolean; rankChanged: boolean; rankHold: boolean };
  /** האם לחסום פעולה על מי שבדרגה שווה/גבוהה מהמבצע */
  blockSameOrHigherRank: boolean;
  /** יום בשבוע (0=ראשון) ושעה לשליחת הדוח השבועי */
  weeklyReport: { enabled: boolean; day: number; hour: number };
  /** קטגוריית ארכיון לחדרים אישיים של מי שהוסר */
  archiveCategoryId: string | null;
  /** רול שמורשה להשתמש בבוט ובאתר (נקבע ב-/setup, גובר על MANAGER_ROLE_ID) */
  managerRoleId: string | null;
  /** ערוץ התראות הנהלה */
  alertChannelId: string | null;
  /** ערוץ דוחות שבועיים */
  reportChannelId: string | null;
  /** חדרים אישיים: הרולים שמקבלים גישה לכל החדרים (בנוסף לבעל החדר ולבוט) */
  channelAccessRoleIds: string[];
  /** רולים שכל חבר צוות מקבל בנוסף לרול הדרגה (נשארים בהעלאת דרגה) */
  staffBaseRoleIds: string[];
  /** ערוץ שאליו מעבירים את טבלאות הרפורטים והטיקטים */
  activityChannelId: string | null;
  /** רול שמתויג בכל מה שמחכה להחלטת הנהלה (בקשות היעדרות, החלטה על חדר). null = בלי תיוג */
  approvalRoleId: string | null;
  /** ערוץ החריגים: רשימה שחורה, עיכובי דרגה וקידום מוקדם, בנוסף ללוג הרגיל */
  exceptionsChannelId: string | null;
  /** הרול שמתויג בערוץ החריגים */
  exceptionsRoleId: string | null;
  /** ערוץ ההודעה של "צריכים שיחה" (עם תפריט הסימון). null = בלי הודעה בדיסקורד */
  talkBoardChannelId: string | null;
  /** "צריכים שיחה": הוספה אוטומטית אחרי איפוס (כל מי שלא עבר מינימום), ומכמה שבועות ברצף זה "חמור" */
  talkNeeds: { enabled: boolean; seriousWeeks: number };
  /** מטריצת ההרשאות (פעולה ← רולים). מפתח חסר = ברירת המחדל, ראו perms.ts */
  permissions: PermMatrix;
  /** אחוז משולב: מעל active = פעיל, מעל partial = פעיל חלקית */
  activityThresholds: { active: number; partial: number };
  /** התראה על מי שמתחת למינימום כמה שבועות ברצף (נבדק כשמתחיל שבוע חדש) */
  activityStreak: { enabled: boolean; weeks: number };
  /** קידום של מי שלא היה פעיל ב-X השבועות האחרונים דורש אישור (0 = בלי בדיקה) */
  promoActiveWeeks: number;
  /** ערוצי לוג לפי נושא */
  logChannels: Record<LogKind, string | null>;
  /**
   * הנהלה (מעל הצוות):
   * - adminRoleId: מהרול הזה ומעלה מנהלים את אזהרות ההנהלה (מנהל קהילה).
   * - ignoredRoleIds: רולי בוט שמתעלמים מהם לגמרי (לא דרגה ולא מוצגים), למשל Main Access.
   * - excludedRoleIds: מי שיש לו אחד מהרולים האלה לא נחשב הנהלה בכלל, למשל בעלים.
   * הדרגה שמוצגת היא תמיד הרול הכי גבוה של האדם שאינו רול בוט.
   * - source: מאיפה נקבע מי הנהלה. "main" = מעל הצוות בשרת הראשי (ברירת המחדל).
   *   "second" = מי שיש לו אחד מ-secondRoleIds בשרת השני, והדרגה היא הרול הנבחר הכי גבוה שלו.
   *   secondExcludedRoleIds: רולים בשרת השני שמוציאים מההנהלה (למשל בעלים).
   * adminRoleId תמיד מהשרת הראשי.
   */
  mgmt: {
    adminRoleId: string | null; ignoredRoleIds: string[]; excludedRoleIds: string[];
    /** חסרים בהגדרות ישנות: ברירת המחדל ממלאת אותם */
    source?: MgmtSource; secondRoleIds?: string[]; secondExcludedRoleIds?: string[];
  };
  /** השרת השני. ריק = הבוט פועל רק בשרת הראשי */
  secondGuild: { guildId: string | null };
  /** קריאת טבלאות הפעילות כל שעה מהשרת השני. dryRun: רק רושם מה היה מעדכן */
  activitySource: {
    enabled: boolean; dryRun: boolean;
    reportsChannelId: string | null; ticketsChannelId: string | null;
    /** הבוט שמפרסם כל טבלה. הודעה מכל אחד אחר לא נקראת */
    reportsAuthorId: string | null; ticketsAuthorId: string | null;
  };
  /**
   * התפקדויות בשרת השני. since: רק פעולות מהרגע הזה נשלחות, כדי שהפעלה לא תציף אותו בעבר.
   * blacklistRoleId: הרול שמתויג בהתפקדות הרשימה השחורה.
   */
  mirror: { enabled: boolean; since: string | null; blacklistRoleId: string | null; channels: Record<MirrorKind, string | null> };
  /**
   * עוזר ה-AI (צריך ANTHROPIC_API_KEY ו-AI_DATABASE_URL בשרת).
   * monthlyUsd: תקרת הוצאה לחודש (מתאפס ב-1 לחודש). dailyPerUser: שאלות לאדם ביום.
   */
  ai: { enabled: boolean; model: AiModel; monthlyUsd: number; dailyPerUser: number };
}

export const MGMT_SOURCES = ["main", "second"] as const;
export type MgmtSource = (typeof MGMT_SOURCES)[number];

/** המודלים שאפשר לבחור לעוזר. המחיר לפי מיליון טוקנים, בדולרים */
export const AI_MODELS = {
  "claude-haiku-5-5": { label: "Haiku 5.5 (הכי זול)", input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-sonnet-5-5": { label: "Sonnet 5.5 (מדויק יותר)", input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-opus-5-5": { label: "Opus 5.5 (הכי חכם)", input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
} as const;
export type AiModel = keyof typeof AI_MODELS;

/** leaveRequests: ערוץ בקשות ההיעדרות (עם כפתורי אישור), לא יעד של לוגים */
export const LOG_KINDS = ["errors", "join", "promote", "demote", "warnings", "blacklist", "leaves", "maintenance", "leaveRequests"] as const;
export type LogKind = (typeof LOG_KINDS)[number];

export const DEFAULT_SETTINGS: Settings = {
  warnExpiryDays: { SINGLE: 30, DOUBLE: 60, PRE_REMOVAL: null },
  warnWeight: { SINGLE: 1, DOUBLE: 2, PRE_REMOVAL: 3 },
  alertWeightThreshold: 3,
  scoreThresholds: { good: 1, fair: 2, bad: 3 },
  expiryReminderDays: 3,
  dm: { warnGiven: true, warnRemoved: true, warnExpired: true, rankChanged: true, rankHold: true },
  blockSameOrHigherRank: true,
  weeklyReport: { enabled: true, day: 0, hour: 20 },
  archiveCategoryId: null,
  managerRoleId: null,
  alertChannelId: null,
  reportChannelId: null,
  channelAccessRoleIds: [],
  staffBaseRoleIds: [],
  activityChannelId: null,
  approvalRoleId: null,
  exceptionsChannelId: null,
  exceptionsRoleId: null,
  talkBoardChannelId: null,
  talkNeeds: { enabled: true, seriousWeeks: 2 },
  permissions: {},
  activityThresholds: { active: 100, partial: 70 },
  activityStreak: { enabled: true, weeks: 2 },
  promoActiveWeeks: 2,
  logChannels: { errors: null, join: null, promote: null, demote: null, warnings: null, blacklist: null, leaves: null, maintenance: null, leaveRequests: null },
  mgmt: { adminRoleId: null, ignoredRoleIds: [], excludedRoleIds: [], source: "main", secondRoleIds: [], secondExcludedRoleIds: [] },
  secondGuild: { guildId: null },
  activitySource: { enabled: false, dryRun: true, reportsChannelId: null, ticketsChannelId: null, reportsAuthorId: null, ticketsAuthorId: null },
  mirror: {
    enabled: false, since: null, blacklistRoleId: null,
    channels: { warnings: null, mgmtWarnings: null, blacklist: null, promote: null, demote: null, talks: null, trainings: null, teleports: null, events: null },
  },
  // Haiku: מספיק לרוב השאלות, ופי 40 זול. אם התשובות לשאלות מסובכות לא מדויקות: Sonnet
  ai: { enabled: true, model: "claude-haiku-5-5", monthlyUsd: 50, dailyPerUser: 40 },
};

const KEY = "settings";

export async function getSettings(): Promise<Settings> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const stored = (row?.value ?? {}) as Partial<Settings>;
  return deepMerge(DEFAULT_SETTINGS, stored);
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  // נעילת השורה: שני מנהלים ששומרים במקביל לא דורסים זה את זה
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO "Setting" ("key", "value") VALUES (${KEY}, '{}'::jsonb) ON CONFLICT ("key") DO NOTHING`;
    const [row] = await tx.$queryRaw<{ value: Partial<Settings> }[]>`SELECT "value" FROM "Setting" WHERE "key" = ${KEY} FOR UPDATE`;
    const next = deepMerge(deepMerge(DEFAULT_SETTINGS, row?.value ?? {}), patch);
    await tx.setting.update({ where: { key: KEY }, data: { value: next as object } });
    return next;
  });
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

/**
 * מטריצת ההרשאות: לכל פעולה, אילו רולים בדיסקורד מורשים. משותף לאתר ולבוט.
 * מפתח שלא הוגדר מתנהג כמו לפני המטריצה: רול הניהול של הבוט, חוץ ממפתחות של הבעלים בלבד.
 * רשימה ריקה = אף אחד (רק הבעלים). הבעלים (OWNER_IDS) מקבלים תמיד הכול.
 */
export const PERM_KEYS = [
  "view", "staff.add", "staff.rank", "staff.edit", "staff.remove", "warnings", "absences", "rankhold", "rankhold.lock",
  "blacklist", "blacklist.lock", "activity", "message", "message.mgmt", "log", "reports", "export", "maintenance", "settings", "system", "content",
  "talks", "ai",
] as const;
export type PermKey = (typeof PERM_KEYS)[number];
export type PermMatrix = Partial<Record<PermKey, string[]>>;

/** מה כל מפתח מתיר, לעמוד ההרשאות באתר */
export const PERM_LABELS: Record<PermKey, string> = {
  view: "צפייה באזור ההנהלה",
  "staff.add": "צירוף לצוות",
  "staff.rank": "שינוי דרגה וקידום",
  "staff.edit": "שם, פעילות, לא סלוט והערות",
  "staff.remove": "הסרה מהצוות והחלטה על החדר",
  warnings: "אזהרות",
  absences: "היעדרויות ואישור בקשות",
  rankhold: "עיכוב דרגה: מתן והסרה",
  "rankhold.lock": "עיכוב דרגה: נעילה ופתיחה",
  blacklist: "רשימה שחורה: חסימה והורדה",
  "blacklist.lock": "רשימה שחורה: נעילה ופתיחה",
  activity: "קליטת טבלאות פעילות",
  message: "הודעה ישירה לחבר צוות, ועמוד ההודעות",
  "message.mgmt": "עמוד ההודעות: שליחה גם לחברי ההנהלה",
  log: "יומן פעולות",
  reports: "ארכיון דוחות וגרפים",
  export: "ייצוא לאקסל",
  maintenance: "סנכרון ושליחת דוח",
  settings: "הגדרות",
  system: "מצב המערכת",
  content: "עריכת פקודות והדרכות",
  talks: "צריכים שיחה: צפייה, הוספה, סימון וביטול (גם בלי אזור ההנהלה)",
  ai: "עוזר AI: שאלות על הנתונים, רק על מי שמתחתיו (גם בלי אזור ההנהלה). עולה כסף לכל שאלה",
};

/** בלי הגדרה: רק הבעלים (לא רול הניהול) */
export const OWNER_ONLY_BY_DEFAULT: readonly PermKey[] = ["maintenance", "settings", "system", "ai"];

/**
 * מפתח שלא הוגדר יורש את הרולים של מפתח אחר (כפי שהוגדר, או ברירת המחדל שלו).
 * נעילה: בהתחלה מי שמורשה לחסום / לעכב. "צריכים שיחה": בהתחלה כל מי שרואה את אזור ההנהלה.
 * הודעה להנהלה: בהתחלה מי שמורשה לשלוח הודעות.
 */
export const PERM_INHERIT: Partial<Record<PermKey, PermKey>> = { "blacklist.lock": "blacklist", "rankhold.lock": "rankhold", talks: "view", "message.mgmt": "message" };

/** הרולים שבפועל מורשים למפתח (כולל ברירות מחדל וירושה). */
export function rolesFor(key: PermKey, matrix: PermMatrix, managerRoleId: string | null): string[] {
  const set = matrix[key];
  if (set) return set;
  const parent = PERM_INHERIT[key];
  if (parent) return rolesFor(parent, matrix, managerRoleId);
  return OWNER_ONLY_BY_DEFAULT.includes(key) || !managerRoleId ? [] : [managerRoleId];
}

export function permsFor(memberRoleIds: string[] | null, owner: boolean, matrix: PermMatrix, managerRoleId: string | null): Set<PermKey> {
  if (owner) return new Set(PERM_KEYS);
  if (!memberRoleIds) return new Set();
  const out = new Set<PermKey>();
  for (const key of PERM_KEYS) {
    const roles = rolesFor(key, matrix, managerRoleId);
    if (roles.some((r) => memberRoleIds.includes(r))) out.add(key);
  }
  return out;
}

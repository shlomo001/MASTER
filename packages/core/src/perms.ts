/**
 * מטריצת ההרשאות: לכל פעולה, אילו רולים בדיסקורד מורשים. משותף לאתר ולבוט.
 * מפתח שלא הוגדר מתנהג כמו לפני המטריצה: רול הניהול של הבוט, חוץ ממפתחות של הבעלים בלבד.
 * רשימה ריקה = אף אחד (רק הבעלים). הבעלים (OWNER_IDS) מקבלים תמיד הכול.
 */
export const PERM_KEYS = [
  "view", "staff.add", "staff.rank", "staff.edit", "staff.remove", "warnings", "absences", "rankhold", "rankhold.lift",
  "blacklist", "blacklist.lift", "activity", "message", "log", "reports", "export", "maintenance", "settings", "system",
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
  rankhold: "עיכוב דרגה: מתן עיכוב",
  "rankhold.lift": "עיכוב דרגה: הסרת עיכוב",
  blacklist: "רשימה שחורה: חסימה",
  "blacklist.lift": "רשימה שחורה: ביטול חסימה",
  activity: "קליטת טבלאות פעילות",
  message: "הודעה ישירה לחבר צוות",
  log: "יומן פעולות",
  reports: "ארכיון דוחות וגרפים",
  export: "ייצוא לאקסל",
  maintenance: "סנכרון ושליחת דוח",
  settings: "הגדרות",
  system: "מצב המערכת",
};

/** בלי הגדרה: רק הבעלים (לא רול הניהול) */
export const OWNER_ONLY_BY_DEFAULT: readonly PermKey[] = ["maintenance", "settings", "system"];

/**
 * מפתח שלא הוגדר יורש את הרולים של מפתח אחר (כפי שהוגדר, או ברירת המחדל שלו).
 * כך הפיצול של הסרת חסימה / עיכוב לא שינה שום הרשאה קיימת.
 */
export const PERM_INHERIT: Partial<Record<PermKey, PermKey>> = { "blacklist.lift": "blacklist", "rankhold.lift": "rankhold" };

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

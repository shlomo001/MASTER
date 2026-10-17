/**
 * מטריצת ההרשאות: לכל פעולה, אילו רולים בדיסקורד מורשים. משותף לאתר ולבוט.
 * מפתח שלא הוגדר מתנהג כמו לפני המטריצה: רול הניהול של הבוט, חוץ ממפתחות של הבעלים בלבד.
 * רשימה ריקה = אף אחד (רק הבעלים). הבעלים (OWNER_IDS) מקבלים תמיד הכול.
 */
export const PERM_KEYS = [
  "view", "staff.add", "staff.rank", "staff.edit", "staff.remove", "warnings", "absences", "rankhold",
  "blacklist", "activity", "message", "log", "reports", "export", "maintenance", "settings", "system",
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
  rankhold: "עיכוב דרגה",
  blacklist: "רשימה שחורה",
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

export function permsFor(memberRoleIds: string[] | null, owner: boolean, matrix: PermMatrix, managerRoleId: string | null): Set<PermKey> {
  if (owner) return new Set(PERM_KEYS);
  if (!memberRoleIds) return new Set();
  const out = new Set<PermKey>();
  for (const key of PERM_KEYS) {
    const roles = matrix[key] ?? (OWNER_ONLY_BY_DEFAULT.includes(key) || !managerRoleId ? [] : [managerRoleId]);
    if (roles.some((r) => memberRoleIds.includes(r))) out.add(key);
  }
  return out;
}

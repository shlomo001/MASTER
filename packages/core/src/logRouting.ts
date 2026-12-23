import type { LogKind } from "./settings.js";

export interface AuditRow {
  action: string;
  payload?: unknown;
}

/** לאיזה ערוץ לוג הולכת פעולה. null = לא נשלחת (למשל כפילות של פעולה אחרת). */
export function routeAudit(row: AuditRow, rankLevels: Record<string, number>): LogKind | null {
  const p = (row.payload ?? {}) as Record<string, unknown>;
  const [group] = row.action.split(".");
  // הנהלה: אין לוגים בדיסקורד בכלל. הכול נשאר במסד ובאתר
  if (group === "mgmt") return null;
  // התחברויות: נשמרות במסד לחקירה, ולא מציפות את ערוצי הלוג
  if (group === "auth") return null;
  // התפקדויות שיחה והדרכה: גלויות רק להנהלה, ולכן לא בלוג הכללי
  if (group === "talk" || group === "training" || group === "teleport" || group === "event") return null;
  // "צריכים שיחה": גלוי רק להנהלה. יש לו הודעה משלו בערוץ שנבחר
  if (group === "talkneed") return null;
  // סבבי שיחות אישיות והרשאת ניהול הסבבים: גלוי רק להנהלה
  if (group === "talks") return null;
  // תורנות הנהלה: גלוי רק להנהלה
  if (group === "duty") return null;
  // צפייה בסיט: ההתפקדות עצמה כבר נשלחה לערוץ שלה
  if (group === "sit") return null;
  // עריכת פקודות והדרכות: נשמרת ביומן הפעולות באתר בלבד
  if (group === "content") return null;
  // שאלות לעוזר ה-AI: ביומן הפעולות באתר בלבד
  if (group === "ai") return null;
  switch (row.action) {
    case "staff.add":
      return "join";
    case "staff.setrank": {
      const from = rankLevels[String(p.from)] ?? 0;
      const to = rankLevels[String(p.to)] ?? 0;
      return to > from ? "promote" : "demote";
    }
    case "staff.remove":
      return "demote";
    case "role.detected": // כבר נרשם כ-staff.setrank
    case "activity.snapshot": // נקלט ומדווח בערוץ הפעילות עצמו
      return null;
  }
  switch (group) {
    case "channel": return "demote"; // מה נעשה בחדר של מי שהוסר
    case "warn": return "warnings";
    case "blacklist": return "blacklist";
    case "rankhold": return "promote"; // עיכוב דרגה, יחד עם ההעלאות
    case "leave": return "leaves";
    case "staff": // שם / פעילות / לא סלוט / הערה
    case "config":
    case "rank":
    case "cmd":
    case "setup":
    case "activity":
      return "maintenance";
  }
  return "maintenance";
}

/** פעולות שנשלחות גם לערוץ החריגים (עם תיוג): רשימה שחורה, עיכובי דרגה, קידום לפני זמן המינימום וקידום בלי פעילות */
const EXCEPTION_ACTIONS = new Set(["blacklist.add", "blacklist.lift", "blacklist.expire", "rankhold.add", "rankhold.lift", "rankhold.expire"]);

export function isException(row: AuditRow): boolean {
  if (EXCEPTION_ACTIONS.has(row.action)) return true;
  const p = (row.payload ?? {}) as Record<string, unknown>;
  return row.action === "staff.setrank" && (!!p.early || !!p.inactiveOverride);
}

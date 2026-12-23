import type { PermKey } from "@ng/core";

/**
 * איזו הרשאה צריך לכל נתיב הנהלה. נתיב שלא מופיע כאן נחסם (ברירת מחדל בטוחה).
 * "owner" = רק הבעלים (OWNER_IDS), גם לא מי שמורשה בהגדרות.
 * standalone: פתוח למי שיש לו ההרשאה גם בלי אזור ההנהלה (למשל אחראי צוות ב"צריכים שיחה"). כל השאר: רק מי שרואה את אזור ההנהלה.
 */
const TABLE: [method: string, path: RegExp, need: Need, standalone?: "standalone"][] = [
  ["GET", /^\/api\/admin\/staff(\/\d+)?$/, "view"],
  ["POST", /^\/api\/admin\/staff$/, "staff.add"],
  ["POST", /^\/api\/admin\/staff\/\d+\/rank$/, "staff.rank"],
  ["PATCH", /^\/api\/admin\/staff\/\d+$/, "staff.edit"],
  ["POST", /^\/api\/admin\/staff\/\d+\/notes$/, "staff.edit"],
  ["POST", /^\/api\/admin\/staff\/\d+\/(remove|channel)$/, "staff.remove"],
  ["GET", /^\/api\/admin\/warnings$/, "view"],
  ["POST", /^\/api\/admin\/staff\/\d+\/warnings$/, "warnings"],
  ["POST", /^\/api\/admin\/warnings\/[^/]+\/remove$/, "warnings"],
  ["GET", /^\/api\/admin\/absences$/, "view"],
  ["POST", /^\/api\/admin\/absences(\/[^/]+\/end)?$/, "absences"],
  ["POST", /^\/api\/admin\/absence-requests\/[^/]+\/decide$/, "absences"],
  ["GET", /^\/api\/admin\/activity(\/weeks)?$/, "view"],
  ["POST", /^\/api\/admin\/activity\/import$/, "activity"],
  ["GET", /^\/api\/admin\/promo$/, "view"],
  // צפיות בסיטים. ההסרה מהאתר נבדקת גם בנתיב עצמו: מפקח ומעלה
  ["GET", /^\/api\/admin\/sits$/, "view"],
  ["POST", /^\/api\/admin\/sits\/[^/]+\/hide$/, "view"],
  // בונה רשימות: רק קריאה. הרשימה מועתקת, לא נשלחת
  ["GET", /^\/api\/admin\/lists$/, "view"],
  // "צריכים שיחה": הרשאה משלה בעמוד ההרשאות, גם בלי אזור ההנהלה. מי שרואה את אזור ההנהלה רואה גם את הרשימה
  ["GET", /^\/api\/admin\/talk-needs$/, ["view", "talks"], "standalone"],
  ["POST", /^\/api\/admin\/talk-needs(\/board)?$/, "talks", "standalone"],
  ["PATCH", /^\/api\/admin\/talk-needs\/[^/]+$/, "talks", "standalone"],
  ["POST", /^\/api\/admin\/talk-needs\/[^/]+\/(done|cancel|remind)$/, "talks", "standalone"],
  // עוזר ה-AI: הרשאה משלו (בהתחלה רק הבעלים), גם בלי אזור ההנהלה. כל אחד רואה רק את מי שמתחתיו
  ["GET", /^\/api\/admin\/ai\/status$/, "ai", "standalone"],
  ["POST", /^\/api\/admin\/ai\/ask$/, "ai", "standalone"],
  ["GET", /^\/api\/admin\/ai\/jobs\/[a-f0-9]{32}$/, "ai", "standalone"],
  ["POST", /^\/api\/admin\/ai\/jobs\/[a-f0-9]{32}\/cancel$/, "ai", "standalone"],
  // בדיקת ID ו"מה מחכה לך": רק קריאה
  ["GET", /^\/api\/admin\/lookup\/\d{17,20}$/, "view"],
  ["GET", /^\/api\/admin\/waiting$/, "view"],
  // עריכת עמוד הפקודות ומדריכי ההדרכה. הקריאה עצמה תחת /me (מחובר בלבד, ומסונן לפי הדרגה)
  ["GET", /^\/api\/admin\/content\/hidden$/, "content"],
  ["POST", /^\/api\/admin\/content\/(commands|chapters)(\/[^/]+(\/(hide|restore|move))?)?$/, "content"],
  ["POST", /^\/api\/admin\/content\/(params|guides)\/[^/]+$/, "content"],
  // בדיקה של Discord ID בודד: כל מי שרואה את האתר
  ["GET", /^\/api\/admin\/blacklist\/\d+$/, "view"],
  // את הרשימה המלאה רואים מי שחוסם, וגם מי שרק נועל ופותח
  ["GET", /^\/api\/admin\/blacklist$/, ["blacklist", "blacklist.lock"]],
  ["POST", /^\/api\/admin\/blacklist(\/\d+\/lift)?$/, "blacklist"],
  ["POST", /^\/api\/admin\/blacklist\/\d+\/lock$/, "blacklist.lock"],
  ["GET", /^\/api\/admin\/rankholds$/, "view"],
  ["POST", /^\/api\/admin\/rankholds(\/\d+\/lift)?$/, "rankhold"],
  ["POST", /^\/api\/admin\/rankholds\/\d+\/lock$/, "rankhold.lock"],
  ["GET", /^\/api\/admin\/config$/, "view"],
  ["PATCH", /^\/api\/admin\/config\/.+$/, "settings"],
  ["POST", /^\/api\/admin\/config\/mgmt-preview$/, "settings"],
  ["GET", /^\/api\/admin\/discord\/.+$/, "settings"],
  ["GET", /^\/api\/admin\/report$/, "view"],
  ["POST", /^\/api\/admin\/report\/send$/, "maintenance"],
  ["POST", /^\/api\/admin\/sync$/, "maintenance"],
  ["POST", /^\/api\/admin\/queue\/[a-z0-9]+\/retry$/, "maintenance"],
  ["GET", /^\/api\/admin\/status$/, "system"],
  ["POST", /^\/api\/admin\/staff\/\d+\/message$/, "message"],
  ["POST", /^\/api\/admin\/staff\/message-bulk$/, "message"],
  // הודעות למועמדים (מי שעוד לא בצוות): אותה הרשאה של הודעה ישירה
  ["GET", /^\/api\/admin\/candidates(\/templates\/[a-z]+\/image|\/batches\/[a-z0-9]+)?$/, "message"],
  ["PUT", /^\/api\/admin\/candidates\/templates\/[a-z]+(\/image)?$/, "message"],
  ["DELETE", /^\/api\/admin\/candidates\/templates\/[a-z]+\/image$/, "message"],
  ["POST", /^\/api\/admin\/candidates\/(check|send)$/, "message"],
  // עמוד ההודעות: הודעה מהבוט לצוות ולהנהלה, מיידית או מתוזמנת. שליחה להנהלה נבדקת בנתיב עצמו ("message.mgmt")
  ["GET", /^\/api\/admin\/broadcasts(\/[a-z0-9]+)?$/, "message"],
  ["POST", /^\/api\/admin\/broadcasts(\/preview|\/[a-z0-9]+\/(cancel|send-now))?$/, "message"],
  ["GET", /^\/api\/admin\/log$/, "log"],
  ["GET", /^\/api\/admin\/reports(\/[a-z0-9]+)?$/, "reports"],
  ["GET", /^\/api\/admin\/stats$/, "reports"],
  ["GET", /^\/api\/admin\/export\/(staff|warnings|activity|log)$/, "export"],
  ["*", /^\/api\/admin\/permissions$/, "owner"],
];

/** הרשאה אחת, רשימה (מספיקה אחת מהן), או "owner" */
export type Need = PermKey | PermKey[] | "owner";

export function requiredPerm(method: string, path: string): { need: Need; standalone: boolean } | null {
  const hit = TABLE.find(([m, re]) => (m === "*" || m === method) && re.test(path));
  return hit ? { need: hit[2], standalone: hit[3] === "standalone" } : null;
}

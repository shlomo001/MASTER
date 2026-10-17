import type { PermKey } from "@ng/core";

/**
 * איזו הרשאה צריך לכל נתיב הנהלה. נתיב שלא מופיע כאן נחסם (ברירת מחדל בטוחה).
 * "owner" = רק הבעלים (OWNER_IDS), גם לא מי שמורשה בהגדרות.
 */
const TABLE: [method: string, path: RegExp, need: PermKey | "owner"][] = [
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
  ["GET", /^\/api\/admin\/activity$/, "view"],
  ["POST", /^\/api\/admin\/activity\/import$/, "activity"],
  ["GET", /^\/api\/admin\/promo$/, "view"],
  ["*", /^\/api\/admin\/blacklist(\/.*)?$/, "blacklist"],
  ["GET", /^\/api\/admin\/rankholds$/, "view"],
  ["POST", /^\/api\/admin\/rankholds(\/.*)?$/, "rankhold"],
  ["GET", /^\/api\/admin\/config$/, "view"],
  ["PATCH", /^\/api\/admin\/config\/.+$/, "settings"],
  ["GET", /^\/api\/admin\/discord\/.+$/, "settings"],
  ["GET", /^\/api\/admin\/report$/, "view"],
  ["POST", /^\/api\/admin\/report\/send$/, "maintenance"],
  ["POST", /^\/api\/admin\/sync$/, "maintenance"],
  ["GET", /^\/api\/admin\/status$/, "system"],
  ["POST", /^\/api\/admin\/staff\/\d+\/message$/, "message"],
  ["GET", /^\/api\/admin\/log$/, "log"],
  ["GET", /^\/api\/admin\/reports(\/[a-z0-9]+)?$/, "reports"],
  ["GET", /^\/api\/admin\/stats$/, "reports"],
  ["GET", /^\/api\/admin\/export\/(staff|warnings|activity|log)$/, "export"],
  ["*", /^\/api\/admin\/permissions$/, "owner"],
];

export function requiredPerm(method: string, path: string): PermKey | "owner" | null {
  const hit = TABLE.find(([m, re]) => (m === "*" || m === method) && re.test(path));
  return hit ? hit[2] : null;
}

import type { GuildMember } from "discord.js";
import { getSettings, permsFor, type PermKey, type RoleLevel } from "@ng/core";
import { env } from "./env.js";

/** הבעלים של המערכת (OWNER_IDS ב-.env). */
export const isOwner = (userId: string) =>
  (process.env.OWNER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean).includes(userId);

/** ההרשאות של חבר בשרת לפי מטריצת ההרשאות (בלי הגדרה: רול הניהול. הבעלים: הכול). */
async function permsOf(m: GuildMember | null): Promise<Set<PermKey>> {
  if (!m) return new Set();
  const { permissions } = await getSettings();
  return permsFor([...m.roles.cache.keys()], isOwner(m.id), permissions, env.managerRoleId() || null);
}

/** מורשה לפעולה מסוימת (רשימה = מספיקה אחת מהן). */
export async function can(m: GuildMember | null, key: PermKey | PermKey[]): Promise<boolean> {
  const perms = await permsOf(m);
  return (Array.isArray(key) ? key : [key]).some((k) => perms.has(k));
}

/** מורשה לפחות לצפייה באזור ההנהלה (למשל לרשימות שנפתחות בפקודות). */
export async function canManage(m: GuildMember | null): Promise<boolean> {
  return can(m, "view");
}

/** איזו הרשאה צריך לכל פקודה (רשימה = מספיקה אחת). null = פתוח לכל חבר צוות (/leave request). */
export function commandPerm(command: string, sub: string | null): PermKey | PermKey[] | null {
  const key = sub ? `${command}.${sub}` : command;
  switch (key) {
    case "leave.request": return null;
    // נבדק בפקודה עצמה: כל חבר הנהלה, גם בלי הרשאת צפייה
    case "talk.add": case "talk.list": case "training.add": case "training.list": return null;
    case "staff.add": return "staff.add";
    case "staff.setrank": return "staff.rank";
    case "staff.name": case "staff.activity": case "staff.notslot": case "staff.note": return "staff.edit";
    case "staff.remove": return "staff.remove";
    case "warn.give": case "warn.remove": return "warnings";
    case "leave.add": case "leave.end": case "leave.panel": return "absences";
    case "blacklist.add": case "blacklist.remove": return "blacklist";
    case "blacklist.lock": case "blacklist.unlock": return "blacklist.lock";
    // את הרשימה רואים גם מי שרק נועל ופותח
    case "blacklist.list": return ["blacklist", "blacklist.lock"];
    // בדיקה לפי Discord ID: לכל מי שיש לו צפייה (כמו באתר)
    case "blacklist.check": return "view";
    case "rankhold.add": case "rankhold.remove": return "rankhold";
    case "rankhold.lock": case "rankhold.unlock": return "rankhold.lock";
    case "activity.import": return "activity";
    case "config.show": return "view";
    case "sync": case "sits.panel": return "maintenance";
    case "status": return "system";
  }
  // שאר ההגדרות דורשות הרשאת הגדרות; כל השאר (רשימות, מעקב, דוח, עזרה) הוא צפייה
  return command === "config" ? "settings" : "view";
}

/** הדרגה של חבר בשרת לפי הרול הכי גבוה שלו, לנעילת חסימות ועיכובים. רול שנמחק נחשב לנמוך ביותר. */
export function roleLevelOf(m: GuildMember): RoleLevel {
  const top = m.roles.highest;
  return {
    owner: isOwner(m.id),
    topRoleId: top?.id ?? null,
    atLeast: (roleId) => (top?.position ?? 0) >= (m.guild.roles.cache.get(roleId)?.position ?? 0),
  };
}

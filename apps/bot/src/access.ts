import type { GuildMember } from "discord.js";
import { getSettings, permsFor, type PermKey } from "@ng/core";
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
    case "staff.add": return "staff.add";
    case "staff.setrank": return "staff.rank";
    case "staff.name": case "staff.activity": case "staff.notslot": case "staff.note": return "staff.edit";
    case "staff.remove": return "staff.remove";
    case "warn.give": case "warn.remove": return "warnings";
    case "leave.add": case "leave.end": case "leave.panel": return "absences";
    case "blacklist.add": return "blacklist";
    case "blacklist.remove": return "blacklist.lift";
    // את הרשימה רואים גם מי שרק חוסם וגם מי שרק מבטל
    case "blacklist.list": case "blacklist.check": return ["blacklist", "blacklist.lift"];
    case "rankhold.add": return "rankhold";
    case "rankhold.remove": return "rankhold.lift";
    case "activity.import": return "activity";
    case "config.show": return "view";
    case "sync": return "maintenance";
    case "status": return "system";
  }
  // שאר ההגדרות דורשות הרשאת הגדרות; כל השאר (רשימות, מעקב, דוח, עזרה) הוא צפייה
  return command === "config" ? "settings" : "view";
}

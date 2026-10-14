import type { StaffStatus } from "@ng/db";
import { getSettings } from "./settings.js";

export type WebRole = "manager" | "staff" | "none";

/**
 * מי מה באתר. אותו כלל כמו בבוט:
 * - הנהלה: מי שיש לו את רול הניהול של הבוט.
 * - חבר צוות: רשומה פעילה בצוות (לא הוסר).
 * - מי שלא בשרת בכלל: אין גישה, גם אם נשארה רשומה.
 */
export function resolveWebRole(memberRoleIds: string[] | null, managerRoleId: string | null, staffStatus: StaffStatus | null): WebRole {
  if (!memberRoleIds) return "none";
  if (managerRoleId && memberRoleIds.includes(managerRoleId)) return "manager";
  if (staffStatus && staffStatus !== "REMOVED") return "staff";
  return "none";
}

/** רול הניהול: מההגדרות (/setup), ואם אין, מה-.env. */
export async function managerRoleId(): Promise<string | null> {
  return (await getSettings()).managerRoleId || process.env.MANAGER_ROLE_ID || null;
}

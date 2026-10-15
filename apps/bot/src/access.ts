import type { GuildMember } from "discord.js";
import { env } from "./env.js";

/** הבעלים של המערכת (OWNER_IDS ב-.env). */
export const isOwner = (userId: string) =>
  (process.env.OWNER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean).includes(userId);

/**
 * מי משתמש בפקודות ובכפתורים של ההנהלה: מי שיש לו את רול הניהול של הבוט,
 * וגם הבעלים, כדי שאפשר יהיה להגדיר שרת חדש (במצב בדיקה) לפני שהרול נוצר.
 */
export function canManage(m: GuildMember | null): boolean {
  if (!m) return false;
  if (isOwner(m.id)) return true;
  const id = env.managerRoleId();
  return !!id && m.roles.cache.has(id);
}

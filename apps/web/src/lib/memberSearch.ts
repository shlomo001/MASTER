import { extractDiscordId } from "./discordId";

export interface PickableMember { discordId: string; niceName: string; rankName: string }

/**
 * חיפוש חבר צוות לבחירה: לפי חלק מהשם, או לפי Discord ID (גם תיוג או קישור לפרופיל).
 * ID מלא של חבר צוות נבחר מיד (pick). ID מלא שלא בצוות: אף אחד.
 */
export function searchMembers<T extends PickableMember>(members: T[], query: string): { list: T[]; pick: string | null } {
  const q = query.trim();
  if (!q) return { list: members, pick: null };
  const id = extractDiscordId(q);
  if (id) {
    const hit = members.filter((m) => m.discordId === id);
    return { list: hit, pick: hit[0]?.discordId ?? null };
  }
  const lower = q.toLowerCase();
  return { list: members.filter((m) => m.niceName.toLowerCase().includes(lower) || m.discordId.includes(q)), pick: null };
}

import type { Collection, Guild, GuildMember } from "discord.js";

/** רשימה שנטענה לאחרונה נחשבת עדכנית לזמן הזה (האירועים של דיסקורד מעדכנים את המטמון בינתיים) */
const FRESH_MS = 60_000;
const cache = new Map<string, { at: number; promise: Promise<Collection<string, GuildMember>> }>();

/**
 * כל חברי השרת. דיסקורד מגביל את הבקשה הזו (opcode 8), אז:
 * בקשה שכבר רצה או שהסתיימה בדקה האחרונה משמשת שוב, ואם דיסקורד מבקש לחכות, מחכים ומנסים שוב פעם אחת.
 */
export function fetchAllMembers(guild: Guild): Promise<Collection<string, GuildMember>> {
  const hit = cache.get(guild.id);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.promise;
  const promise = fetchWithRetry(guild);
  cache.set(guild.id, { at: Date.now(), promise });
  promise.catch(() => cache.delete(guild.id));
  return promise;
}

async function fetchWithRetry(guild: Guild): Promise<Collection<string, GuildMember>> {
  try {
    return await guild.members.fetch();
  } catch (e) {
    const wait = (e as { data?: { retry_after?: number }; retryAfter?: number }).data?.retry_after
      ?? (e as { retryAfter?: number }).retryAfter;
    const seconds = typeof wait === "number" ? wait : Number(String((e as Error).message).match(/Retry after ([\d.]+)/)?.[1]);
    if (!Number.isFinite(seconds)) throw e;
    await new Promise((r) => setTimeout(r, Math.ceil(seconds * 1000) + 500));
    return guild.members.fetch();
  }
}

/** לבדיקות, ואחרי שינוי שידוע שהרשימה כבר לא עדכנית */
export function clearMembersCache() {
  cache.clear();
}

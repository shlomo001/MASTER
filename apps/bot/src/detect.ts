import {
  AuditLogEvent, ChannelType, OverwriteType, PermissionFlagsBits, SnowflakeUtil,
  type Guild, type GuildBasedChannel, type GuildMember,
} from "discord.js";
import { prisma, type RankConfig } from "@ng/db";
import { buildChannelName, extractNiceName } from "@ng/core";

/** תאריך היצירה של כל אובייקט בדיסקורד מקודד ב-ID שלו. */
export const createdAt = (id: string) => new Date(Number(SnowflakeUtil.deconstruct(id).timestamp));

/**
 * מחפש חדר אישי קיים של האדם בקטגוריות הדרגות:
 * קודם לפי הרשאה אישית (overwrite) על שמו, ואחר כך לפי שם בפורמט "שם-סיומת".
 */
export async function findPersonalChannel(
  guild: Guild,
  member: GuildMember,
  ranks: Pick<RankConfig, "categoryId" | "channelSuffix">[],
  niceName?: string,
): Promise<GuildBasedChannel | null> {
  const categoryIds = new Set(ranks.map((r) => r.categoryId).filter((x): x is string => !!x));
  if (!categoryIds.size) return null;
  const channels = await guild.channels.fetch();
  const candidates = [...channels.values()].filter(
    (c): c is NonNullable<typeof c> => !!c && c.type === ChannelType.GuildText && !!c.parentId && categoryIds.has(c.parentId),
  );

  const byOverwrite = candidates.find((c) =>
    "permissionOverwrites" in c &&
    c.permissionOverwrites.cache.some((o) => o.type === OverwriteType.Member && o.id === member.id),
  );
  if (byOverwrite) return byOverwrite;

  const names = [niceName, member.nickname ? extractNiceName(member.nickname) : null, member.user.globalName, member.user.username]
    .filter((x): x is string => !!x);
  const wanted = new Set(names.flatMap((n) => ranks.map((r) => buildChannelName(r.channelSuffix, n))));
  return candidates.find((c) => wanted.has(c.name)) ?? null;
}

/**
 * מתי קיבל את הרול. דיסקורד שומר את זה רק ביומן הביקורת (45 יום אחורה),
 * ורק אם לבוט יש View Audit Log. אחרת null.
 */
export async function findRoleAddedAt(guild: Guild, memberId: string, roleId: string): Promise<Date | null> {
  return (await findRoleAddEntry(guild, memberId, roleId))?.at ?? null;
}

/** הנתינה האחרונה של הרול לאדם ביומן הביקורת: מתי ומי נתן. null אם אין הרשאה או רשומה. */
export async function findRoleAddEntry(guild: Guild, memberId: string, roleId: string): Promise<{ at: Date; executorId: string | null } | null> {
  if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) return null;
  try {
    let before: string | undefined;
    for (let page = 0; page < 5; page++) {
      const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberRoleUpdate, limit: 100, before });
      for (const entry of logs.entries.values()) {
        if (entry.targetId !== memberId) continue;
        const added = entry.changes.some((ch) =>
          ch.key === "$add" && Array.isArray(ch.new) && ch.new.some((r) => (r as { id: string }).id === roleId));
        // הרשומות מהחדשה לישנה, אז זו הנתינה האחרונה
        if (added) return { at: entry.createdAt, executorId: entry.executorId };
      }
      if (logs.entries.size < 100) break;
      before = logs.entries.lastKey();
    }
  } catch (e) {
    console.warn("[detect] audit log read failed:", (e as Error).message);
  }
  return null;
}

export interface DetectedDates {
  joinedAt?: Date;
  rankSince?: Date;
  personalChannelId?: string;
  /** מאיפה כל תאריך נלקח, לדיווח */
  notes: string[];
}

/**
 * תאריכים לחבר צוות חדש במערכת:
 * - כניסה לצוות = תאריך פתיחת החדר האישי שלו (אם יש), אחרת עכשיו.
 * - דרגה = מתי קיבל את הרול (יומן ביקורת). אם הרול ניתן עכשיו (live) = עכשיו.
 *   לייבוא של מי שכבר היה עם הרול: יומן ביקורת, ואם אין, תאריך פתיחת החדר בקטגוריית הדרגה.
 */
export async function detectDates(
  member: GuildMember,
  rank: RankConfig,
  opts: { live: boolean; niceName?: string },
): Promise<DetectedDates> {
  const res: DetectedDates = { notes: [] };
  const ranks = await prisma.rankConfig.findMany();
  const channel = await findPersonalChannel(member.guild, member, ranks, opts.niceName);
  if (channel) {
    res.personalChannelId = channel.id;
    res.joinedAt = createdAt(channel.id);
    res.notes.push(`כניסה לצוות לפי פתיחת החדר ${channel}`);
  }
  if (opts.live) return res;

  const fromAudit = rank.roleId ? await findRoleAddedAt(member.guild, member.id, rank.roleId) : null;
  if (fromAudit) {
    res.rankSince = fromAudit;
    res.notes.push("תאריך הדרגה לפי יומן הביקורת");
  } else if (channel && channel.parentId === rank.categoryId) {
    res.rankSince = createdAt(channel.id);
    res.notes.push("תאריך הדרגה לפי פתיחת החדר (אין רישום ביומן הביקורת)");
  } else {
    res.notes.push("תאריך הדרגה לא ידוע, נרשם היום");
  }
  return res;
}

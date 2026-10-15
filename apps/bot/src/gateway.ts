import {
  ChannelType, OverwriteType, PermissionFlagsBits, type Client, type Guild, type GuildMember, type TextChannel,
} from "discord.js";
import { prisma } from "@ng/db";
import { buildChannelName, buildNickname, getSettings, noticeText, type DiscordGateway, type Notice, type SyncResult } from "@ng/core";
import { toPayload } from "./brand.js";
import { env } from "./env.js";
import { findPersonalChannel } from "./detect.js";
import { memberLock, selfRoleChanges } from "./lock.js";
import { reportError } from "./errors.js";
import { welcomeNewRoom } from "./welcome.js";

export function createGateway(client: Client): DiscordGateway & { guild(): Promise<Guild> } {
  const guild = () => client.guilds.fetch(env.guildId());

  async function sendTo(channelId: string, m: string | Notice) {
    if (!channelId) return console.warn("[gateway] channel id not configured, message dropped:", noticeText(m));
    const ch = await client.channels.fetch(channelId).catch(() => null);
    if (ch?.isTextBased() && "send" in ch) await ch.send({ ...toPayload(m), allowedMentions: { parse: [] } });
  }

  return {
    guild,

    async dm(discordId, m) {
      if (env.dryRun()) return console.log(`[dry-run] DM ${discordId}: ${noticeText(m)}`), true;
      try {
        const user = await client.users.fetch(discordId);
        await user.send(toPayload(m));
        return true;
      } catch {
        return false;
      }
    },

    alert: (m) => (env.dryRun() ? Promise.resolve(console.log("[dry-run] alert:", noticeText(m))) : sendTo(env.alertChannelId(), m)),
    report: (m) => (env.dryRun() ? Promise.resolve(console.log("[dry-run] report:", noticeText(m))) : sendTo(env.reportChannelId(), m)),

    // נעול לפי אדם: קריאה שנייה מחכה לראשונה וקוראת את המצב המעודכן (למשל החדר שכבר נפתח)
    syncMember: (discordId) => memberLock.run(discordId, async () => {
      const res = await syncMemberNow(discordId);
      const failed = (["nickname", "role", "channel"] as const).filter((k) => res[k] === "failed");
      if (failed.length) await reportError(`סנכרון <@${discordId}> · נכשל: ${failed.join(", ")}`, res.notes.join("\n"));
      return res;
    }),
  };

  async function syncMemberNow(discordId: string): Promise<SyncResult> {
    const res: SyncResult = { notes: [] };
    const staff = await prisma.staffMember.findUnique({ where: { discordId }, include: { rank: true } });
    if (!staff || staff.status === "REMOVED") return { notes: ["לא חבר צוות פעיל"] };
    const g = await guild();
    const member = await g.members.fetch(discordId).catch(() => null);
    if (!member) return { notes: ["האדם לא נמצא בשרת"] };
    const dry = env.dryRun();

    // רולים: מוסיף את רול הדרגה ומסיר רולי דרגה אחרים
    const ranks = await prisma.rankConfig.findMany();
    const roleId = staff.rank.roleId;
    if (!roleId) {
      res.role = "skipped";
      res.notes.push(`לא הוגדר רול לדרגה ${staff.rank.displayName}`);
    } else if (dry) {
      res.role = "dry";
    } else {
      try {
        // החלפה בקריאה אחת: אם מסירים ואז מוסיפים, יש רגע בלי רול דרגה שנראה כמו הסרה מהצוות
        const rankRoleIds = new Set(ranks.map((r) => r.roleId).filter((id): id is string => !!id));
        // רולי בסיס (למשל Gamers Bot [Staff]) נוספים לכל חבר צוות ונשארים בהעלאת דרגה
        const { staffBaseRoleIds } = await getSettings();
        const current = [...member.roles.cache.keys()];
        const add = [roleId, ...staffBaseRoleIds].filter((id) => !current.includes(id));
        const desired = [...current.filter((id) => !rankRoleIds.has(id) || id === roleId), ...add];
        const changed = desired.length !== current.length || desired.some((id) => !current.includes(id));
        if (changed) {
          selfRoleChanges.mark(discordId);
          await member.roles.set(desired.filter((id) => id !== g.id), "staff bot: rank sync");
          res.role = "set";
        } else {
          res.role = "skipped";
        }
      } catch (e) {
        res.role = "failed";
        res.notes.push(`רול: ${(e as Error).message}`);
      }
    }

    // כינוי
    const nick = buildNickname(staff.rank.nickPrefix, staff.niceName);
    if (dry) {
      res.nickname = "dry";
      res.notes.push(`[dry-run] כינוי יהיה: ${nick}`);
    } else if (member.nickname === nick) {
      res.nickname = "skipped";
    } else {
      try {
        await member.setNickname(nick);
        res.nickname = "set";
      } catch (e) {
        res.nickname = "failed";
        res.notes.push(`כינוי: ${(e as Error).message}`);
      }
    }

    // חדר אישי
    res.channel = await syncChannel(g, member, staff, dry, res);
    return res;
  }
}

const MEMBER_ALLOW = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory];
const BOT_ALLOW = [...MEMBER_ALLOW, PermissionFlagsBits.ManageChannels];

interface Overwrite { id: string; type: OverwriteType; allow: bigint; deny: bigint }

/**
 * הרשאות לחדר אישי: רק בעל החדר, הרולים שהוגדרו לגישה (/config access), והבוט.
 * בלי רולים מוגדרים: רול הניהול של הבוט.
 */
async function personalOverwrites(g: Guild, memberId: string): Promise<Overwrite[]> {
  const bits = (xs: bigint[]) => xs.reduce((a, b) => a | b, 0n);
  const { channelAccessRoleIds } = await getSettings();
  const configured = channelAccessRoleIds.length ? channelAccessRoleIds : [env.managerRoleId()].filter(Boolean);
  const roles = await g.roles.fetch();
  const staffRoles = configured.filter((id) => roles.has(id) && id !== g.id);
  return [
    { id: g.roles.everyone.id, type: OverwriteType.Role, allow: 0n, deny: PermissionFlagsBits.ViewChannel },
    ...staffRoles.map((id) => ({ id, type: OverwriteType.Role, allow: bits(MEMBER_ALLOW), deny: 0n })),
    { id: memberId, type: OverwriteType.Member, allow: bits(MEMBER_ALLOW), deny: 0n },
    { id: g.members.me!.id, type: OverwriteType.Member, allow: bits(BOT_ALLOW), deny: 0n },
  ];
}

function sameOverwrites(ch: TextChannel, want: Overwrite[]): boolean {
  const have = ch.permissionOverwrites.cache;
  if (have.size !== want.length) return false;
  return want.every((w) => {
    const h = have.get(w.id);
    return !!h && h.type === w.type && h.allow.bitfield === w.allow && h.deny.bitfield === w.deny;
  });
}

async function syncChannel(
  g: Guild,
  member: GuildMember,
  staff: { id: string; niceName: string; personalChannelId: string | null; rank: { categoryId: string | null; channelSuffix: string; displayName: string; roleId: string | null } },
  dry: boolean,
  res: SyncResult,
): Promise<NonNullable<SyncResult["channel"]>> {
  const { rank } = staff;
  if (!rank.categoryId) {
    res.notes.push(`לא הוגדרה קטגוריה לדרגה ${rank.displayName}`);
    return "skipped";
  }
  const name = buildChannelName(rank.channelSuffix, staff.niceName);
  if (dry) {
    res.notes.push(`[dry-run] חדר יהיה: ${name}`);
    return "dry";
  }
  try {
    let ch = staff.personalChannelId
      ? ((await g.channels.fetch(staff.personalChannelId).catch(() => null)) as TextChannel | null)
      : null;
    if (!ch) {
      // חדר קיים (נפתח לפני הבוט)? מקשרים אליו במקום לפתוח כפול
      const existing = await findPersonalChannel(g, member, await prisma.rankConfig.findMany(), staff.niceName);
      if (existing?.type === ChannelType.GuildText) {
        ch = existing;
        await prisma.staffMember.update({ where: { id: staff.id }, data: { personalChannelId: ch.id } });
      }
    }
    const overwrites = await personalOverwrites(g, member.id);
    if (ch) {
      let changed = false;
      if (ch.parentId !== rank.categoryId) { await ch.setParent(rank.categoryId, { lockPermissions: false }); changed = true; }
      if (ch.name !== name) { await ch.setName(name); changed = true; }
      if (!sameOverwrites(ch, overwrites)) { await ch.permissionOverwrites.set(overwrites, "staff bot: personal room access"); changed = true; }
      return changed ? "moved" : "ok";
    }
    ch = await g.channels.create({ name, type: ChannelType.GuildText, parent: rank.categoryId, permissionOverwrites: overwrites });
    await prisma.staffMember.update({ where: { id: staff.id }, data: { personalChannelId: ch.id } });
    // חדר חדש בלבד (לא חדר קיים שקושר): הודעת "ברוך הבא לצוות" בשם מי שצירף אותו
    await welcomeNewRoom(g, ch, member, rank.roleId);
    return "created";
  } catch (e) {
    res.notes.push(`חדר: ${(e as Error).message}`);
    return "failed";
  }
}

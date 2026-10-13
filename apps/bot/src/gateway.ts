import {
  ChannelType, PermissionFlagsBits, type Client, type Guild, type GuildMember, type TextChannel,
} from "discord.js";
import { prisma } from "@ng/db";
import { buildChannelName, buildNickname, type DiscordGateway, type SyncResult } from "@ng/core";
import { env } from "./env.js";

export function createGateway(client: Client): DiscordGateway & { guild(): Promise<Guild> } {
  const guild = () => client.guilds.fetch(env.guildId());

  async function sendTo(channelId: string, text: string) {
    if (!channelId) return console.warn("[gateway] channel id not configured, message dropped:", text);
    const ch = await client.channels.fetch(channelId).catch(() => null);
    if (ch?.isTextBased() && "send" in ch) await ch.send({ content: text, allowedMentions: { parse: [] } });
  }

  return {
    guild,

    async dm(discordId, text) {
      if (env.dryRun()) return console.log(`[dry-run] DM ${discordId}: ${text}`), true;
      try {
        const user = await client.users.fetch(discordId);
        await user.send(text);
        return true;
      } catch {
        return false;
      }
    },

    alert: (text) => (env.dryRun() ? Promise.resolve(console.log("[dry-run] alert:", text)) : sendTo(env.alertChannelId(), text)),
    report: (text) => (env.dryRun() ? Promise.resolve(console.log("[dry-run] report:", text)) : sendTo(env.reportChannelId(), text)),

    async syncMember(discordId): Promise<SyncResult> {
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
          const others = ranks.map((r) => r.roleId).filter((id): id is string => !!id && id !== roleId && member.roles.cache.has(id));
          if (others.length) await member.roles.remove(others);
          if (!member.roles.cache.has(roleId)) await member.roles.add(roleId);
          res.role = "set";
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
    },
  };
}

async function syncChannel(
  g: Guild,
  member: GuildMember,
  staff: { id: string; niceName: string; personalChannelId: string | null; rank: { categoryId: string | null; channelPrefix: string; displayName: string } },
  dry: boolean,
  res: SyncResult,
): Promise<NonNullable<SyncResult["channel"]>> {
  const { rank } = staff;
  if (!rank.categoryId) {
    res.notes.push(`לא הוגדרה קטגוריה לדרגה ${rank.displayName}`);
    return "skipped";
  }
  const name = buildChannelName(rank.channelPrefix, staff.niceName);
  if (dry) {
    res.notes.push(`[dry-run] חדר יהיה: ${name}`);
    return "dry";
  }
  try {
    let ch = staff.personalChannelId
      ? ((await g.channels.fetch(staff.personalChannelId).catch(() => null)) as TextChannel | null)
      : null;
    if (ch) {
      let changed = false;
      if (ch.parentId !== rank.categoryId) { await ch.setParent(rank.categoryId, { lockPermissions: false }); changed = true; }
      if (ch.name !== name) { await ch.setName(name); changed = true; }
      return changed ? "moved" : "ok";
    }
    const managerRole = env.managerRoleId();
    ch = await g.channels.create({
      name,
      type: ChannelType.GuildText,
      parent: rank.categoryId,
      permissionOverwrites: [
        { id: g.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: member.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
        ...(managerRole ? [{ id: managerRole, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }] : []),
        { id: g.members.me!.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels] },
      ],
    });
    await prisma.staffMember.update({ where: { id: staff.id }, data: { personalChannelId: ch.id } });
    return "created";
  } catch (e) {
    res.notes.push(`חדר: ${(e as Error).message}`);
    return "failed";
  }
}

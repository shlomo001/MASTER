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
    if (!channelId) return console.warn("[gateway] channel id not configured, message dropped:", noticeText(m).replace(/[\r\n]+/g, " "));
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
    } else {
      // רק רולי דרגה ורולי בסיס משתנים. כל רול אחר לא נגעים בו
      const rankRoleIds = new Set(ranks.map((r) => r.roleId).filter((id): id is string => !!id));
      // רולי בסיס (למשל Gamers Bot [Staff]) נוספים לכל חבר צוות ונשארים בהעלאת דרגה
      const { staffBaseRoleIds } = await getSettings();
      const current = new Set(member.roles.cache.keys());
      const add = [...new Set([roleId, ...staffBaseRoleIds])].filter((id) => id !== g.id && !current.has(id));
      const remove = [...current].filter((id) => rankRoleIds.has(id) && id !== roleId);
      if (!add.length && !remove.length) {
        res.role = "skipped";
      } else if (dry) {
        res.role = "dry";
        res.notes.push(`[dry-run] רולים: ${[
          add.length ? `יתווסף ${add.map((id) => `<@&${id}>`).join(", ")}` : "",
          remove.length ? `יוסר ${remove.map((id) => `<@&${id}>`).join(", ")}` : "",
        ].filter(Boolean).join(" · ")}`);
      } else {
        try {
          selfRoleChanges.mark(discordId);
          // קודם מוסיפים ואז מורידים: אין רגע בלי רול דרגה (שנראה כמו הסרה מהצוות).
          // רק הרולים האלה נשלחים, כך שרול שמישהו נתן באותו רגע לא נדרס
          if (add.length) await member.roles.add(add, "staff bot: rank sync");
          if (remove.length) await member.roles.remove(remove, "staff bot: rank sync");
          res.role = "set";
        } catch (e) {
          res.role = "failed";
          res.notes.push(`רול: ${(e as Error).message}`);
        }
      }
    }

    // כינוי
    const nick = buildNickname(staff.rank.nickPrefix, staff.niceName);
    if (member.nickname === nick) {
      res.nickname = "skipped";
    } else if (!member.manageable) {
      // רול מעל הבוט (הנהלה): דיסקורד לא מאפשר לשנות לו כינוי, אז לא מנסים
      res.nickname = "skipped";
      res.notes.push("כינוי: לא שונה, כי יש לו רול מעל הבוט");
    } else if (dry) {
      res.nickname = "dry";
      res.notes.push(`[dry-run] כינוי: ${member.nickname ?? "(בלי כינוי)"} ← ${nick}`);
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
 * הרשאות לחדר אישי: בעל החדר, הרולים שהוגדרו לגישה (/config access), והבוט.
 * רול גישה רק אם הוגדר במפורש (בלי ברירת מחדל): בשרת שבו ההנהלה רואה את החדרים דרך Administrator לא מוסיפים רול.
 * בחדר קיים, לבעלים מספיקה צפייה (הכתיבה מגיעה מהרולים שלו), כך שהבוט לא משנה את ההרשאה שכבר יש לו.
 */
async function personalOverwrites(g: Guild, memberId: string, newRoom: boolean): Promise<Overwrite[]> {
  const { channelAccessRoleIds } = await getSettings();
  const roles = await g.roles.fetch();
  const staffRoles = channelAccessRoleIds.filter((id) => roles.has(id) && id !== g.id);
  return [
    { id: g.roles.everyone.id, type: OverwriteType.Role, allow: 0n, deny: PermissionFlagsBits.ViewChannel },
    ...staffRoles.map((id) => ({ id, type: OverwriteType.Role, allow: bits(MEMBER_ALLOW), deny: 0n })),
    { id: memberId, type: OverwriteType.Member, allow: newRoom ? bits(MEMBER_ALLOW) : PermissionFlagsBits.ViewChannel, deny: 0n },
    { id: g.members.me!.id, type: OverwriteType.Member, allow: bits(BOT_ALLOW), deny: 0n },
  ];
}

const bits = (xs: bigint[]) => xs.reduce((a, b) => a | b, 0n);

/**
 * הבוט נותן לעצמו גישה לקטגוריות הדרגות ולקטגוריית הארכיון. בלי זה הוא לא יכול לפתוח חדר חדש או להעביר חדר
 * בקטגוריה שחסומה ל-@everyone. רק ההרשאה של הבוט עצמו נוספת, שום הרשאה אחרת לא משתנה. מחזיר הערות לדוח.
 */
export async function ensureBotCategoryAccess(g: Guild): Promise<string[]> {
  const notes: string[] = [];
  const ranks = await prisma.rankConfig.findMany({ where: { categoryId: { not: null } } });
  const { archiveCategoryId } = await getSettings();
  const ids = [...new Set([...ranks.map((r) => r.categoryId!), ...(archiveCategoryId ? [archiveCategoryId] : [])])];
  const me = g.members.me!.id;
  const want: Overwrite = { id: me, type: OverwriteType.Member, allow: bits(BOT_ALLOW), deny: 0n };
  for (const id of ids) {
    const cat = await g.channels.fetch(id).catch(() => null);
    if (!cat || !("permissionOverwrites" in cat)) { notes.push(`קטגוריה <#${id}> לא נמצאה`); continue; }
    if (!missingOverwrites(cat as unknown as TextChannel, [want]).length) continue;
    if (env.dryRun()) { notes.push(`[dry-run] הבוט יוסיף לעצמו גישה לקטגוריה <#${id}>`); continue; }
    try {
      await cat.permissionOverwrites.edit(me, overwriteOptions(want), { type: OverwriteType.Member, reason: "staff bot: access to rank category" });
      notes.push(`✅ לבוט נוספה גישה לקטגוריה <#${id}>`);
    } catch (e) {
      notes.push(`❌ קטגוריה <#${id}>: ${(e as Error).message}`);
    }
  }
  return notes;
}

/** ההרשאות שהבוט צריך שיהיו בחדר וחסרות בו. הרשאות אחרות (גם כאלה שנוספו ידנית) לא נבדקות ולא נמחקות. */
function missingOverwrites(ch: TextChannel, want: Overwrite[]): Overwrite[] {
  const have = ch.permissionOverwrites.cache;
  return want.filter((w) => {
    const h = have.get(w.id);
    return !h || (h.allow.bitfield & w.allow) !== w.allow || (h.deny.bitfield & w.deny) !== w.deny;
  });
}

/** הרשאה לעריכה: רק הביטים שהבוט צריך (true / false). ביטים אחרים באותה הרשאה נשארים כמו שהם. */
function overwriteOptions(o: Overwrite): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const [flag, bit] of Object.entries(PermissionFlagsBits)) {
    if (o.allow & bit) out[flag] = true;
    else if (o.deny & bit) out[flag] = false;
  }
  return out;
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
  try {
    let ch = staff.personalChannelId
      ? ((await g.channels.fetch(staff.personalChannelId).catch(() => null)) as TextChannel | null)
      : null;
    let linked = false;
    if (!ch) {
      // חדר קיים (נפתח לפני הבוט)? מקשרים אליו במקום לפתוח כפול (רק במערכת, בלי שינוי בדיסקורד)
      const existing = await findPersonalChannel(g, member, await prisma.rankConfig.findMany(), staff.niceName);
      if (existing?.type === ChannelType.GuildText) {
        ch = existing;
        linked = true;
        await prisma.staffMember.update({ where: { id: staff.id }, data: { personalChannelId: ch.id } });
      }
    }
    if (ch) {
      const overwrites = await personalOverwrites(g, member.id, false);
      const moves = ch.parentId !== rank.categoryId;
      const renames = ch.name !== name;
      const missing = missingOverwrites(ch, overwrites);
      if (dry) {
        const what = [moves && `יועבר לקטגוריה <#${rank.categoryId}>`, renames && `שם: ${ch.name} ← ${name}`, missing.length && `יתווספו ${missing.length} הרשאות`];
        res.notes.push(`[dry-run] חדר קיים <#${ch.id}>${linked ? " (זוהה וקושר)" : ""}: ${what.filter(Boolean).join(" · ") || "אין שינוי"}`);
        return "dry";
      }
      if (moves) await ch.setParent(rank.categoryId, { lockPermissions: false });
      if (renames) await ch.setName(name);
      // רק מוסיפים ומתקנים את מה שהבוט צריך. הרשאות שנוספו ידנית נשארות
      for (const o of missing) {
        await ch.permissionOverwrites.edit(o.id, overwriteOptions(o), { type: o.type, reason: "staff bot: personal room access" });
      }
      return moves || renames || missing.length ? "moved" : "ok";
    }
    if (dry) {
      res.notes.push(`[dry-run] ייפתח חדר חדש: ${name}`);
      return "dry";
    }
    const overwrites = await personalOverwrites(g, member.id, true);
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

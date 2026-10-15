import { ChannelType, OverwriteType, PermissionFlagsBits, type Guild } from "discord.js";
import { getSettings, LOG_KINDS, updateSettings, type LogKind } from "@ng/core";
import { env } from "./env.js";

export const LOG_CHANNEL_NAMES: Record<LogKind, string> = {
  errors: "〔❗〕שגיאות-בוט",
  join: "〔📥〕הכנסות-לצוות",
  promote: "〔⬆️〕העלאות-בדרגה",
  demote: "〔⬇️〕הורדות-והסרות",
  warnings: "〔⚠️〕אזהרות",
  blacklist: "〔⛔〕רשימה-שחורה",
  leaves: "〔🗓️〕היעדרויות",
  maintenance: "〔⚙️〕הגדרות-ותחזוקה",
  leaveRequests: "〔📝〕בקשות-היעדרות",
};

export const LOG_KIND_LABELS: Record<LogKind, string> = {
  errors: "שגיאות", join: "הכנסות לצוות", promote: "העלאות בדרגה", demote: "הורדות והסרות",
  warnings: "אזהרות", blacklist: "רשימה שחורה", leaves: "היעדרויות", maintenance: "הגדרות ותחזוקה", leaveRequests: "בקשות היעדרות",
};

/**
 * יוצר ערוצי לוג שחסרים, בקטגוריה (ברירת מחדל: הקטגוריה של ערוץ ההתראות).
 * הרשאות: @everyone חסום, הבוט כותב, רול הגישה לבוט קורא בלבד.
 * ערוץ שכבר מוגדר וקיים לא נוצר שוב.
 */
export async function ensureLogChannels(guild: Guild, categoryId?: string | null): Promise<{ created: LogKind[]; existing: LogKind[] }> {
  const { logChannels, alertChannelId } = await getSettings();
  const parent = categoryId
    ?? (alertChannelId ? (await guild.channels.fetch(alertChannelId).catch(() => null))?.parentId : null)
    ?? null;
  const manager = env.managerRoleId();
  const next = { ...logChannels };
  const created: LogKind[] = [];
  const existing: LogKind[] = [];

  for (const kind of LOG_KINDS) {
    const current = next[kind] ? await guild.channels.fetch(next[kind]!).catch(() => null) : null;
    if (current) { existing.push(kind); continue; }
    // Dry-Run: לא יוצרים ערוצים. אפשר לחבר ערוץ קיים (type + channel)
    if (env.dryRun()) { console.log(`[dry-run] log channel ${kind} not created`); continue; }
    const ch = await guild.channels.create({
      name: LOG_CHANNEL_NAMES[kind],
      type: ChannelType.GuildText,
      parent: parent ?? undefined,
      topic: `לוג אוטומטי של בוט הצוות: ${LOG_KIND_LABELS[kind]}`,
      permissionOverwrites: [
        { id: guild.roles.everyone.id, type: OverwriteType.Role, deny: [PermissionFlagsBits.ViewChannel] },
        { id: guild.members.me!.id, type: OverwriteType.Member, allow: [
          PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks,
          PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels,
        ] },
        ...(manager ? [{
          id: manager, type: OverwriteType.Role,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
          deny: [PermissionFlagsBits.SendMessages],
        }] : []),
      ],
      reason: "staff bot: log channels",
    });
    next[kind] = ch.id;
    created.push(kind);
  }
  await updateSettings({ logChannels: next });
  return { created, existing };
}

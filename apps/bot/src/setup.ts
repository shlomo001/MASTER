import {
  ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
  type ChatInputCommandInteraction, type GuildMember,
} from "discord.js";
import { audit, getSettings, NgError, updateSettings } from "@ng/core";
import { env, setOverrides } from "./env.js";
import { brandEmbed, replyEmbed, withBrandFiles } from "./brand.js";

export const setupCommand = new SlashCommandBuilder()
  .setName("setup")
  .setDescription("הגדרה ראשונה: יצירת רול ניהול הבוט וערוץ התראות")
  .addChannelOption((o) => o.setName("category").setDescription("קטגוריה לערוץ ההתראות")
    .addChannelTypes(ChannelType.GuildCategory))
  .addRoleOption((o) => o.setName("role").setDescription("רול קיים לשימוש במקום ליצור חדש"))
  .addChannelOption((o) => o.setName("channel").setDescription("ערוץ קיים להתראות במקום ליצור חדש")
    .addChannelTypes(ChannelType.GuildText))
  .toJSON();

const ROLE_NAME = "『🤖』ניהול בוט צוות";
const CHANNEL_NAME = "〔🤖〕התראות-בוט-צוות";

/** טוען את ההגדרות מה-DB לזיכרון. נקרא בעלייה ואחרי /setup. */
export async function loadOverrides() {
  const s = await getSettings();
  setOverrides({ managerRoleId: s.managerRoleId, alertChannelId: s.alertChannelId, reportChannelId: s.reportChannelId });
}

/** רק בעל השרת או Administrator. יוצר (או משתמש בקיים) רול ניהול + ערוץ התראות, ונותן את הרול למפעיל. */
export async function handleSetup(i: ChatInputCommandInteraction) {
  const g = i.guild!;
  const member = i.member as GuildMember;
  if (g.ownerId !== i.user.id && !member.permissions.has(PermissionFlagsBits.Administrator)) {
    return i.reply(withBrandFiles({ embeds: [replyEmbed("setup", "❌ רק בעל השרת או אדמיניסטרטור יכולים להריץ /setup.")], flags: MessageFlags.Ephemeral }));
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const lines: string[] = [];
  try {
    const current = await getSettings();

    // רול
    let role = i.options.getRole("role")
      ?? (current.managerRoleId ? await g.roles.fetch(current.managerRoleId).catch(() => null) : null);
    // Dry-Run: לא יוצרים רול או ערוץ ולא נותנים רול. אפשר לבחור רול וערוץ קיימים
    if (!role && env.dryRun()) throw new NgError("הבוט במצב בדיקה (Dry-Run) ולא יוצר רול. בחר רול קיים באפשרות role.");
    if (!role) {
      role = await g.roles.create({ name: ROLE_NAME, permissions: [], mentionable: false, reason: `/setup by ${i.user.tag}` });
      lines.push(`✅ נוצר רול ${role}`);
    } else {
      lines.push(`ℹ️ רול ניהול: ${role}`);
    }
    if (!member.roles.cache.has(role.id) && env.dryRun()) {
      lines.push("ℹ️ במצב בדיקה הרול לא ניתן לך. אפשר לתת אותו ידנית");
    } else if (!member.roles.cache.has(role.id)) {
      await member.roles.add(role.id, "/setup");
      lines.push("✅ הרול ניתן לך");
    }

    // ערוץ
    let channel = i.options.getChannel("channel")
      ?? (current.alertChannelId ? await g.channels.fetch(current.alertChannelId).catch(() => null) : null);
    if (!channel && env.dryRun()) throw new NgError("הבוט במצב בדיקה (Dry-Run) ולא יוצר ערוץ. בחר ערוץ התראות קיים באפשרות channel.");
    if (!channel) {
      const parent = i.options.getChannel("category");
      channel = await g.channels.create({
        name: CHANNEL_NAME,
        type: ChannelType.GuildText,
        parent: parent?.id,
        topic: "התראות ודוחות של בוט הצוות",
        permissionOverwrites: [
          { id: g.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          { id: role.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
          { id: g.members.me!.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory] },
        ],
        reason: `/setup by ${i.user.tag}`,
      });
      lines.push(`✅ נוצר ערוץ ${channel}`);
    } else {
      lines.push(`ℹ️ ערוץ התראות: ${channel}`);
    }

    await updateSettings({
      managerRoleId: role.id,
      alertChannelId: channel.id,
      reportChannelId: current.reportChannelId ?? channel.id,
    });
    await loadOverrides();
    await audit({ id: i.user.id, source: "DISCORD" }, "setup", undefined, { roleId: role.id, channelId: channel.id });
    lines.push("", `ההגדרות נשמרו. הרצה הבאה: \`/status\`${env.dryRun() ? "\n⚠️ הבוט במצב Dry-Run" : ""}`);
    await i.editReply(withBrandFiles({ embeds: [brandEmbed({ tone: "success", title: "הגדרה ראשונה", description: lines.join("\n") })] }));
  } catch (e) {
    await i.editReply(withBrandFiles({ embeds: [brandEmbed({ tone: "danger", title: "הגדרה ראשונה", description: `${lines.join("\n")}\n❌ ${(e as Error).message}` })] }));
  }
}

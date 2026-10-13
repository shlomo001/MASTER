import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle,
  type ButtonInteraction, type Client, type GuildMember, type ModalSubmitInteraction,
} from "discord.js";
import { prisma, type LeaveRequest, type RankConfig, type StaffMember } from "@ng/db";
import { daysInclusive, decideLeaveRequest, formatDayIL, getSettings, NgError, type Actor, type DiscordGateway } from "@ng/core";
import { env } from "./env.js";
import { reportError } from "./errors.js";

type FullRequest = LeaveRequest & { staff: StaffMember & { rank: RankConfig } };

const isManager = (m: GuildMember | null) => !!m && !!env.managerRoleId() && m.roles.cache.has(env.managerRoleId());

export function requestEmbed(req: FullRequest): EmbedBuilder {
  const days = daysInclusive(req.fromDate, req.toDate);
  const e = new EmbedBuilder()
    .setTitle(`📝 בקשת חופשה #${req.number}`)
    .setDescription(`<@${req.staff.discordId}> · ${req.staff.niceName} · ${req.staff.rank.displayName}`)
    .addFields(
      { name: "מתאריך", value: formatDayIL(req.fromDate), inline: true },
      { name: "עד", value: formatDayIL(req.toDate), inline: true },
      { name: "ימים", value: String(days), inline: true },
      { name: "סיבה", value: req.reason.slice(0, 1024) },
    )
    .setTimestamp(req.createdAt);
  if (req.status === "PENDING") return e.setColor(0x5865f2);
  const by = req.decidedBy ? `<@${req.decidedBy}>` : "-";
  if (req.status === "APPROVED") return e.setColor(0x57f287).addFields({ name: "✅ אושרה", value: `על ידי ${by}` });
  return e.setColor(0xed4245).addFields({ name: "❌ נדחתה", value: `על ידי ${by}${req.denyReason ? `\nסיבה: ${req.denyReason}` : ""}` });
}

const buttons = (id: string) => new ActionRowBuilder<ButtonBuilder>().addComponents(
  new ButtonBuilder().setCustomId(`leave:approve:${id}`).setLabel("אשר").setEmoji("✅").setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(`leave:deny:${id}`).setLabel("דחה").setEmoji("❌").setStyle(ButtonStyle.Danger),
);

/** שולח את הבקשה לערוץ בקשות החופשה עם כפתורי אישור / דחייה. */
export async function postLeaveRequest(client: Client, req: FullRequest): Promise<boolean> {
  const id = (await getSettings()).logChannels.leaveRequests;
  if (!id) {
    await reportError(`בקשת חופשה #${req.number}`, "לא הוגדר ערוץ בקשות חופשה (/config logs)");
    return false;
  }
  const ch = await client.channels.fetch(id).catch(() => null);
  if (!ch?.isTextBased() || !("send" in ch)) {
    await reportError(`בקשת חופשה #${req.number}`, `אין גישה לערוץ בקשות החופשה ${id}`);
    return false;
  }
  const msg = await ch.send({ embeds: [requestEmbed(req)], components: [buttons(req.id)], allowedMentions: { parse: [] } });
  await prisma.leaveRequest.update({ where: { id: req.id }, data: { messageId: msg.id, channelId: msg.channelId } });
  return true;
}

/** כפתורי אישור / דחייה. דחייה פותחת חלון לסיבה. */
export async function handleLeaveButton(i: ButtonInteraction, gw: DiscordGateway) {
  if (!isManager(i.member as GuildMember | null)) {
    return i.reply({ content: "רק מי שיש לו את רול הגישה לבוט יכול לאשר או לדחות.", flags: MessageFlags.Ephemeral });
  }
  const [, action, id] = i.customId.split(":");
  if (action === "deny") {
    const modal = new ModalBuilder().setCustomId(`leavedeny:${id}`).setTitle("דחיית בקשת חופשה").addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("reason").setLabel("סיבה (לא חובה, תישלח למבקש)").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500),
      ),
    );
    return i.showModal(modal);
  }
  await decide(i, id!, true, undefined, gw);
}

export async function handleLeaveDenyModal(i: ModalSubmitInteraction, gw: DiscordGateway) {
  if (!isManager(i.member as GuildMember | null)) {
    return i.reply({ content: "אין הרשאה.", flags: MessageFlags.Ephemeral });
  }
  const id = i.customId.split(":")[1]!;
  const reason = i.fields.getTextInputValue("reason").trim() || undefined;
  await decide(i, id, false, reason, gw);
}

async function decide(i: ButtonInteraction | ModalSubmitInteraction, id: string, approve: boolean, reason: string | undefined, gw: DiscordGateway) {
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  try {
    await decideLeaveRequest(actor, id, approve, reason, gw);
  } catch (e) {
    if (!(e instanceof NgError)) await reportError(`החלטה על בקשת חופשה · על ידי <@${i.user.id}>`, e);
    return i.reply({ content: `❌ ${e instanceof NgError ? e.message : "שגיאה פנימית"}`, flags: MessageFlags.Ephemeral });
  }
  const req = await prisma.leaveRequest.findUnique({ where: { id }, include: { staff: { include: { rank: true } } } });
  const payload = { embeds: req ? [requestEmbed(req)] : [], components: [] };
  if (i.isButton()) return i.update(payload);
  if (i.isFromMessage()) return i.update(payload);
  return i.reply({ content: approve ? "✅ אושרה" : "❌ נדחתה", flags: MessageFlags.Ephemeral });
}

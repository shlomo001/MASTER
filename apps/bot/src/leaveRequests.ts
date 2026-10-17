import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
  type ButtonInteraction, type Client, type GuildMember, type ModalSubmitInteraction, type StringSelectMenuInteraction,
} from "discord.js";
import { prisma, type LeaveRequest, type RankConfig, type StaffMember } from "@ng/db";
import {
  cancelLeaveRequest, daysInclusive, decideLeaveRequest, formatDayIL, getSettings, leaveRange, myLeaves, NgError, parseRequestDate,
  requestLeave, type Actor, type DiscordGateway,
} from "@ng/core";
import { env } from "./env.js";
import { reportError } from "./errors.js";
import { can } from "./access.js";
import { approvalPing } from "./approvals.js";
import { decorate, filesIfMissing, replyEmbed, withBrandFiles } from "./brand.js";

type FullRequest = LeaveRequest & { staff: StaffMember & { rank: RankConfig } };

/** אישור ודחייה של בקשות: לפי הרשאת ההיעדרויות במטריצה */
const isManager = (m: GuildMember | null) => can(m, "absences");

export function requestEmbed(req: FullRequest): EmbedBuilder {
  const days = daysInclusive(req.fromDate, req.toDate);
  const e = new EmbedBuilder()
    .setTitle(`📝 בקשת היעדרות #${req.number}`)
    .setDescription(`<@${req.staff.discordId}> · ${req.staff.niceName} · ${req.staff.rank.displayName}`)
    .addFields(
      { name: "מתאריך", value: formatDayIL(req.fromDate), inline: true },
      { name: "עד", value: formatDayIL(req.toDate), inline: true },
      { name: "ימים", value: String(days), inline: true },
      { name: "סיבה", value: req.reason.slice(0, 1024) },
    )
    .setTimestamp(req.createdAt);
  if (req.status === "PENDING") return decorate(e.setColor(0x5865f2));
  const by = req.decidedBy ? `<@${req.decidedBy}>` : "-";
  if (req.status === "APPROVED") return decorate(e.setColor(0x57f287).addFields({ name: "✅ אושרה", value: `על ידי ${by}` }));
  if (req.status === "CANCELLED") return decorate(e.setColor(0x99aab5).addFields({ name: "🚫 בוטלה", value: "על ידי המבקש" }));
  return decorate(e.setColor(0xed4245).addFields({ name: "❌ נדחתה", value: `על ידי ${by}${req.denyReason ? `\nסיבה: ${req.denyReason}` : ""}` }));
}

const buttons = (id: string) => new ActionRowBuilder<ButtonBuilder>().addComponents(
  new ButtonBuilder().setCustomId(`leave:approve:${id}`).setLabel("אשר").setEmoji("✅").setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(`leave:deny:${id}`).setLabel("דחה").setEmoji("❌").setStyle(ButtonStyle.Danger),
);

/** שולח את הבקשה לערוץ בקשות ההיעדרות עם כפתורי אישור / דחייה. */
export async function postLeaveRequest(client: Client, req: FullRequest): Promise<boolean> {
  // Dry-Run: הבקשה נשמרת במערכת, אבל לא נשלחת לערוץ
  if (env.dryRun()) return console.log(`[dry-run] leave request #${req.number} not posted`), false;
  const id = (await getSettings()).logChannels.leaveRequests;
  if (!id) {
    await reportError(`בקשת היעדרות #${req.number}`, "לא הוגדר ערוץ בקשות היעדרות (/config logs)");
    return false;
  }
  const ch = await client.channels.fetch(id).catch(() => null);
  if (!ch?.isTextBased() || !("send" in ch)) {
    await reportError(`בקשת היעדרות #${req.number}`, `אין גישה לערוץ בקשות ההיעדרות ${id}`);
    return false;
  }
  // מחכה להחלטת הנהלה: מתייג את רול האחראים (אם הוגדר)
  const msg = await ch.send(withBrandFiles({ embeds: [requestEmbed(req)], components: [buttons(req.id)], ...(await approvalPing()) }));
  await prisma.leaveRequest.update({ where: { id: req.id }, data: { messageId: msg.id, channelId: msg.channelId } });
  return true;
}

/** כפתורי אישור / דחייה. דחייה פותחת חלון לסיבה. */
export async function handleLeaveButton(i: ButtonInteraction, gw: DiscordGateway) {
  if (!(await isManager(i.member as GuildMember | null))) {
    return i.reply(withBrandFiles({ embeds: [replyEmbed("leave.decide", "❌ אין לך הרשאה לאשר או לדחות בקשות היעדרות.")], flags: MessageFlags.Ephemeral }));
  }
  const [, action, id] = i.customId.split(":");
  if (action === "deny") {
    const modal = new ModalBuilder().setCustomId(`leavedeny:${id}`).setTitle("דחיית בקשת היעדרות").addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId("reason").setLabel("סיבה (לא חובה, תישלח למבקש)").setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500),
      ),
    );
    return i.showModal(modal);
  }
  await decide(i, id!, true, undefined, gw);
}

export async function handleLeaveDenyModal(i: ModalSubmitInteraction, gw: DiscordGateway) {
  if (!(await isManager(i.member as GuildMember | null))) {
    return i.reply(withBrandFiles({ embeds: [replyEmbed("leave.decide", "❌ אין לך הרשאה לדחות בקשות היעדרות.")], flags: MessageFlags.Ephemeral }));
  }
  const id = i.customId.split(":")[1]!;
  const reason = i.fields.getTextInputValue("reason").trim() || undefined;
  await decide(i, id, false, reason, gw);
}

async function decide(i: ButtonInteraction | ModalSubmitInteraction, id: string, approve: boolean, reason: string | undefined, gw: DiscordGateway) {
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  // קודם מאשרים קבלה לדיסקורד: ההחלטה שולחת הודעות פרטיות (עם הלוגו), וזה לוקח יותר מ-3 השניות שיש לנו
  const onMessage = i.isButton() || i.isFromMessage();
  if (onMessage) await i.deferUpdate();
  else await i.deferReply({ flags: MessageFlags.Ephemeral });

  let error: string | null = null;
  try {
    await decideLeaveRequest(actor, id, approve, reason, gw);
  } catch (e) {
    if (!(e instanceof NgError)) await reportError(`החלטה על בקשת היעדרות · על ידי <@${i.user.id}>`, e);
    error = e instanceof NgError ? e.message : "שגיאה פנימית";
  }
  if (!onMessage) {
    return i.editReply(withBrandFiles({ embeds: [replyEmbed("leave.decide", error ? `❌ ${error}` : approve ? "✅ הבקשה אושרה." : "✅ הבקשה נדחתה.")] }));
  }
  // ההודעה בערוץ מתעדכנת למצב האמיתי, גם אם מישהו אחר כבר החליט (כך לא נשארים כפתורים על בקשה סגורה)
  const req = await prisma.leaveRequest.findUnique({ where: { id }, include: { staff: { include: { rank: true } } } });
  await i.editReply(req
    ? { embeds: [requestEmbed(req)], components: req.status === "PENDING" ? [buttons(req.id)] : [], files: i.message ? filesIfMissing(i.message) : [] }
    : { components: [] });
  if (error) await i.followUp(withBrandFiles({ embeds: [replyEmbed("leave.decide", `❌ ${error}`)], flags: MessageFlags.Ephemeral as const }));
}

// ---------- הודעה קבועה עם כפתורים לחברי הצוות ----------

/** ההודעה שההנהלה מפרסמת פעם אחת (/leave panel). הכפתורים עובדים גם אחרי הפעלה מחדש של הבוט. */
export function leavePanelMessage() {
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle("🗓️ היעדרויות צוות · בקשות וניהול")
    .setDescription([
      "**📝 בקשת היעדרות** · ממלאים מתאריך, עד תאריך וסיבה. הבקשה נשלחת להנהלה לאישור, ותקבל הודעה פרטית על ההחלטה.",
      "**📋 ההיעדרויות שלי** · הבקשות שלך שממתינות וההיעדרויות הקרובות שלך.",
      "**❌ ביטול בקשה** · ביטול בקשה שעוד לא אושרה.",
      "",
      "רק אתה רואה את התשובות של הכפתורים.",
    ].join("\n"));
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("leavepanel:request").setLabel("בקשת היעדרות").setEmoji("📝").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("leavepanel:mine").setLabel("ההיעדרויות שלי").setEmoji("📋").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("leavepanel:cancel").setLabel("ביטול בקשה").setEmoji("❌").setStyle(ButtonStyle.Danger),
  );
  return withBrandFiles({ embeds: [decorate(embed)], components: [row] });
}

/** בקשת היעדרות, מהפקודה או מהחלון של הכפתור. מחזיר את התשובה למבקש. */
export async function submitLeaveRequest(client: Client, actor: Actor, fromStr: string, toStr: string, reason: string): Promise<string> {
  const fromDay = parseRequestDate(fromStr), toDay = parseRequestDate(toStr);
  if (!fromDay || !toDay) throw new NgError("תאריך לא תקין. כותבים יום.חודש, למשל 14.10 עד 18.10");
  const range = leaveRange(fromDay, toDay);
  const req = await requestLeave(actor, actor.id, range, reason);
  const posted = await postLeaveRequest(client, req);
  return posted
    ? `✅ בקשת היעדרות #${req.number} נשלחה להנהלה: ${range.text}.\nתקבל הודעה פרטית כשהיא תאושר או תידחה.`
    : `⚠️ הבקשה #${req.number} נשמרה (${range.text}), אבל לא הצלחתי לשלוח אותה לערוץ הבקשות. ההנהלה יכולה לראות אותה ב-/leave requests.`;
}

/** מעדכן את ההודעה בערוץ הבקשות (למשל אחרי ביטול) ומוריד ממנה את הכפתורים. */
export async function refreshRequestMessage(client: Client, req: FullRequest) {
  if (!req.channelId || !req.messageId) return;
  if (env.dryRun()) return console.log(`[dry-run] leave request #${req.number} message not updated`);
  const ch = await client.channels.fetch(req.channelId).catch(() => null);
  const msg = ch?.isTextBased() ? await ch.messages.fetch(req.messageId).catch(() => null) : null;
  await msg?.edit({ embeds: [requestEmbed(req)], components: [], files: filesIfMissing(msg) }).catch((e) => reportError(`עדכון בקשת היעדרות #${req.number}`, e));
}

/** כרטיס לתשובה שכבר אושרה קבלתה (deferReply / deferUpdate). */
const card = (key: string, text: string) => withBrandFiles({ embeds: [replyEmbed(key, text)] });
const fail = (e: unknown) => `❌ ${e instanceof NgError ? e.message : "שגיאה פנימית"}`;

/** שלושת הכפתורים. פתוחים לכל חבר צוות, והבדיקה שהוא בצוות נעשית במערכת. */
export async function handleLeavePanelButton(i: ButtonInteraction) {
  const action = i.customId.split(":")[1];

  if (action === "request") {
    const input = (id: string, label: string, placeholder: string, style = TextInputStyle.Short, max = 20) =>
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(placeholder).setStyle(style).setRequired(true).setMaxLength(max));
    return i.showModal(new ModalBuilder().setCustomId("leavereq").setTitle("בקשת היעדרות").addComponents(
      input("from", "מתאריך", "למשל 14.10"),
      input("to", "עד תאריך (כולל)", "למשל 18.10"),
      input("reason", "סיבה", "למשל מילואים / טיול / מבחנים", TextInputStyle.Paragraph, 300),
    ));
  }

  // מכאן: קודם אישור קבלה לדיסקורד (3 שניות), ורק אחר כך העבודה
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  if (action === "mine") {
    try {
      const { pending, leaves } = await myLeaves(i.user.id);
      const lines = [
        ...pending.map((r) => `⏳ **#${r.number}** ${formatDayIL(r.fromDate)} עד ${formatDayIL(r.toDate)} · ממתינה לאישור · ${r.reason}`),
        ...leaves.map((l) => `🗓️ ${formatDayIL(l.fromDate)} עד ${formatDayIL(l.toDate)}${l.fromDate <= new Date() ? " · **עכשיו**" : ""}${l.reason ? ` · ${l.reason}` : ""}`),
      ];
      return i.editReply(card("leave.mine", lines.length ? lines.join("\n") : "אין לך בקשות ממתינות או היעדרויות קרובות."));
    } catch (e) {
      return i.editReply(card("leave.mine", fail(e)));
    }
  }

  if (action === "cancel") {
    try {
      const { pending } = await myLeaves(i.user.id);
      if (!pending.length) return i.editReply(card("leave.cancel", "אין לך בקשות שממתינות לאישור."));
      const menu = new StringSelectMenuBuilder().setCustomId("leavecancel").setPlaceholder("איזו בקשה לבטל?").addOptions(
        pending.slice(0, 25).map((r) => ({
          label: `#${r.number} · ${formatDayIL(r.fromDate)} עד ${formatDayIL(r.toDate)}`.slice(0, 100),
          description: r.reason.slice(0, 100),
          value: r.id,
        })));
      return i.editReply({ ...card("leave.cancel", "בחר את הבקשה שברצונך לבטל:"), components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)] });
    } catch (e) {
      return i.editReply(card("leave.cancel", fail(e)));
    }
  }
}

/** החלון של "בקשת היעדרות". */
export async function handleLeaveRequestModal(i: ModalSubmitInteraction) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  try {
    const text = await submitLeaveRequest(i.client, actor,
      i.fields.getTextInputValue("from"), i.fields.getTextInputValue("to"), i.fields.getTextInputValue("reason").trim());
    await i.editReply(withBrandFiles({ embeds: [replyEmbed("leave.request", text)] }));
  } catch (e) {
    if (!(e instanceof NgError)) await reportError(`בקשת היעדרות מכפתור · <@${i.user.id}>`, e);
    await i.editReply(withBrandFiles({ embeds: [replyEmbed("leave.request", fail(e))] }));
  }
}

/** בחירת בקשה לביטול. */
export async function handleLeaveCancelSelect(i: StringSelectMenuInteraction) {
  const actor: Actor = { id: i.user.id, source: "DISCORD" };
  // אישור קבלה לפני העבודה (כולל עדכון ההודעה בערוץ הבקשות)
  await i.deferUpdate();
  try {
    const req = await cancelLeaveRequest(actor, i.values[0]!);
    await refreshRequestMessage(i.client, req);
    await i.editReply({ embeds: [replyEmbed("leave.cancel", `✅ בקשה #${req.number} (${formatDayIL(req.fromDate)} עד ${formatDayIL(req.toDate)}) בוטלה.`)], components: [], files: filesIfMissing(i.message) });
  } catch (e) {
    if (!(e instanceof NgError)) await reportError(`ביטול בקשת היעדרות · <@${i.user.id}>`, e);
    await i.editReply({ embeds: [replyEmbed("leave.cancel", fail(e))], components: [], files: filesIfMissing(i.message) });
  }
}

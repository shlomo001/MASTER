import { EmbedBuilder, type Embed, type GuildMember, type Message } from "discord.js";
import { prisma } from "@ng/db";
import {
  evaluateActivity, getSettings, importBlockedByLiveRead, NgError, parseLeaderboard, saveSnapshot,
  type Actor, type EmbedLike, type Evaluation, type MemberActivity,
} from "@ng/core";
import { env } from "./env.js";
import { reportError } from "./errors.js";
import { can } from "./access.js";
import { replyEmbed, replyPayload, withBrandFiles } from "./brand.js";

const STATUS_ICON = { ACTIVE: "🟢", PARTIAL: "🟡", INACTIVE: "🔴" } as const;

const toEmbedLike = (e: Embed): EmbedLike => ({
  title: e.title, description: e.description,
  fields: e.fields.map((f) => ({ name: f.name, value: f.value })),
  footer: e.footer ? { text: e.footer.text } : null,
});

/** ה-Embeds של ההודעה: מהודעה שהועברה (Forward) או מההודעה עצמה. */
export function messageEmbeds(message: Message): EmbedLike[] {
  const forwarded = message.messageSnapshots?.first()?.embeds;
  return (forwarded?.length ? forwarded : message.embeds).map(toEmbedLike);
}


export interface ImportResult {
  text: string;
  evaluation?: Evaluation;
}

/** קולט טבלה מהודעה: פענוח, שמירה, ואם יש גם את הטבלה השנייה מאותו שבוע: חישוב ועדכון פעילות. */
export async function importLeaderboardMessage(message: Message, actor: Actor): Promise<ImportResult> {
  if (await importBlockedByLiveRead()) throw new NgError("הטבלאות נקראות אוטומטית מהשרת השני, אז אין צורך להעביר אותן ידנית.");
  const embeds = messageEmbeds(message);
  if (!embeds.length) throw new NgError("אין בהודעה טבלה (Embed). צריך להעביר (Forward) את ההודעה של הבוט");
  const parsed = parseLeaderboard(embeds);
  const sourceUpdatedAt = parsed.updatedAt ?? message.createdAt;
  const { duplicate } = await saveSnapshot(actor, parsed.kind, parsed.rows, sourceUpdatedAt, message.id);

  const staffIds = new Set((await prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, select: { discordId: true } })).map((m) => m.discordId));
  const inStaff = parsed.rows.filter((r) => staffIds.has(r.discordId)).length;
  const kindName = parsed.kind === "REPORTS" ? "רפורטים / שאלות" : "טיקטים";
  const head = duplicate
    ? `ℹ️ טבלת ${kindName} הזו כבר נקלטה.`
    : `✅ קלטתי טבלת ${kindName}: ${parsed.rows.length} מטפלים, ${inStaff} מהצוות. עודכן: ${formatDateTime(sourceUpdatedAt)}`;

  const evaluation = await evaluateActivity(actor, { update: true });
  if (evaluation.error) {
    // חסרה הטבלה השנייה / שבועות שונים: זה מצב רגיל אחרי ההעברה הראשונה
    return { text: `${head}\n⏳ ${evaluation.error}` };
  }
  return { text: `${head}\n📊 הפעילות עודכנה ל-${evaluation.results.length} חברי צוות.`, evaluation };
}

/** מאזין לערוץ הפעילות: כל Forward של טבלה נקלט אוטומטית. */
export async function onActivityMessage(message: Message) {
  if (!message.inGuild() || message.author.bot) return;
  const { activityChannelId } = await getSettings();
  if (!activityChannelId || message.channelId !== activityChannelId) return;
  if (!messageEmbeds(message).length) return; // הודעת טקסט רגילה בערוץ
  if (!(await can(message.member, "activity"))) {
    await message.reply(withBrandFiles({ embeds: [replyEmbed("activity.import", "❌ אין לך הרשאה להעביר טבלאות פעילות.")], allowedMentions: { repliedUser: false } }));
    return;
  }
  try {
    const res = await importLeaderboardMessage(message, { id: message.author.id, source: "DISCORD" });
    await message.reply({
      ...replyPayload("activity.import", { content: res.text, embeds: res.evaluation ? activityEmbeds(res.evaluation, { onlyMissing: true }) : [] }),
      allowedMentions: { parse: [], repliedUser: false },
    });
  } catch (e) {
    const msg = e instanceof NgError ? e.message : "שגיאה פנימית";
    await reportError(`קליטת טבלה · הודעה ${message.url} · על ידי <@${message.author.id}>`, e);
    await message.reply(withBrandFiles({ embeds: [replyEmbed("activity.import", `❌ הטבלה לא נקלטה: ${msg}`)], allowedMentions: { repliedUser: false } }));
  }
}

function line(r: MemberActivity): string {
  if (r.onLeave) return `🗓️ <@${r.discordId}> · ${r.rankName} · **בהיעדרות (נחשב פעיל)**`;
  const parts = r.parts.map((p) => `${p.label} ${p.value}/${p.min}`).join(" · ");
  return `${STATUS_ICON[r.status]} <@${r.discordId}> · ${r.rankName} · **${r.pct}%** · ${parts}${r.questions ? ` · Q ${r.questions}` : ""}`;
}

/** Embeds של תוצאות פעילות. onlyMissing: רק מי שמתחת ל-100%. */
export function activityEmbeds(ev: Evaluation, opts: { onlyMissing: boolean }): EmbedBuilder[] {
  const rows = opts.onlyMissing ? ev.results.filter((r) => r.pct < 100) : ev.results;
  const title = opts.onlyMissing ? `📉 לא עברו את המינימום (${rows.length}/${ev.results.length})` : `📊 פעילות הצוות (${rows.length})`;
  const body = rows.length ? rows.map(line) : [opts.onlyMissing ? "כולם עברו את המינימום 🎉" : "אין נתונים"];
  const embeds: EmbedBuilder[] = [];
  // תיאור של Embed מוגבל ל-4096 תווים, אז מפצלים
  let chunk: string[] = [];
  const flush = () => {
    if (!chunk.length) return;
    embeds.push(new EmbedBuilder().setTitle(embeds.length ? `${title} (המשך)` : title).setDescription(chunk.join("\n")));
    chunk = [];
  };
  for (const l of body) {
    if ([...chunk, l].join("\n").length > 3900) flush();
    chunk.push(l);
  }
  flush();
  const last = embeds[embeds.length - 1]!;
  const footer = [
    ev.reportsAt && `רפורטים: ${formatDateTime(ev.reportsAt)}`,
    ev.ticketsAt && `טיקטים: ${formatDateTime(ev.ticketsAt)}`,
    ev.results.some((r) => r.onLeave) && `בהיעדרות: ${ev.results.filter((r) => r.onLeave).length}`,
    ev.skipped.length && `לא נספרו: ${ev.skipped.length} (לא סלוט / בלי מינימום)`,
  ].filter(Boolean).join(" · ");
  if (footer) last.setFooter({ text: footer });
  return embeds.slice(0, 10);
}

function formatDateTime(d: Date): string {
  const t = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric", year: "numeric" }).format(d).replace(/\//g, ".");
  return `${day} ${t}`;
}


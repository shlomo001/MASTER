import type { Client } from "discord.js";
import { prisma } from "@ng/db";
import { splitDiscord, talkRoomText, type DiscordGateway } from "@ng/core";

/** ערוץ שנמחק או שאין לבוט גישה אליו: אין טעם לנסות שוב. כל שגיאה אחרת (רשת, דיסקורד) נזרקת ומנוסה שוב */
const GONE = new Set([10003, 50001]);

/**
 * סיכום שיחה אישית לחדר האישי של חבר הצוות (talk_room בתור).
 * הטקסט נבנה ממה שנשמר בשיחה. שיחה שהוסרה מהאתר בינתיים לא נשלחת.
 * אין חדר: התראה להנהלה, כדי שידביקו ידנית.
 */
export async function sendTalkRoom(client: Client, gw: DiscordGateway, talkId: string) {
  const talk = await prisma.staffTalk.findUnique({ where: { id: talkId } });
  if (!talk || talk.hiddenAt) return;
  const staff = await prisma.staffMember.findUnique({ where: { discordId: talk.discordId }, select: { niceName: true, personalChannelId: true } });
  const ch = staff?.personalChannelId
    ? await client.channels.fetch(staff.personalChannelId).catch((e: { code?: number }) => { if (e?.code && GONE.has(e.code)) return null; throw e; })
    : null;
  if (!staff || !ch?.isSendable()) {
    await gw.alert({
      tone: "warning",
      title: "📭 הסיכום לא נשלח לחדר האישי",
      description: `שיחה #${talk.number} עם <@${talk.discordId}> נרשמה, אבל לא נמצא לו חדר אישי שהבוט יכול לכתוב בו. את הסיכום מעתיקים מהאתר ומדביקים ידנית.`,
    });
    return;
  }
  const text = talkRoomText(staff.niceName, { raised: talk.raised ?? "", mgmtNotes: talk.mgmtNotes ?? "", summary: talk.summary ?? talk.notes, minChange: talk.minChange });
  // סיכום ארוך: כמה הודעות ברצף. התיוג רק בראשונה
  const parts = splitDiscord(`<@${talk.discordId}>\n${text}`);
  for (const [i, content] of parts.entries()) {
    await ch.send({ content, allowedMentions: i === 0 ? { users: [talk.discordId] } : { parse: [] } });
  }
}

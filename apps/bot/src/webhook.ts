import { PermissionFlagsBits, type Client, type GuildTextBasedChannel, type Webhook } from "discord.js";
import { env } from "./env.js";

/** שליחה בשם מי שביצע: ההתפקדויות לשרת השני וההתפקדות על צפייה בסיט */

const WEBHOOK_NAME = "NewGamers Staff";
const webhooks = new Map<string, Webhook>();

/** ערוץ להתפקדות: ערוץ טקסט בשרת הנכון, ולא פתוח לכולם (@everyone) */
export async function rollCallChannel(client: Client, channelId: string, guildId: string, guildName: string): Promise<GuildTextBasedChannel> {
  const ch = await client.channels.fetch(channelId) as GuildTextBasedChannel | null;
  if (!ch?.isTextBased() || !("fetchWebhooks" in ch)) throw new Error(`הערוץ ${channelId} לא נמצא או שהוא לא ערוץ טקסט`);
  // הגנה: לא שולחים לשרת הלא נכון, ולא לערוץ שפתוח לכולם
  if (ch.guild.id !== guildId) throw new Error(`הערוץ ${channelId} לא ב${guildName}`);
  if (ch.permissionsFor(ch.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) {
    throw new Error(`הערוץ ${channelId} פתוח לכולם (@everyone), ולכן ההודעה לא נשלחה`);
  }
  return ch;
}

/** ה-webhook של הבוט בערוץ. נוצר פעם אחת. */
export async function webhookOf(client: Client, ch: GuildTextBasedChannel): Promise<Webhook> {
  const cached = webhooks.get(ch.id);
  if (cached) return cached;
  if (!("fetchWebhooks" in ch)) throw new Error(`אי אפשר לשלוח webhook בערוץ ${ch.id}`);
  const existing = (await ch.fetchWebhooks()).find((w) => w.owner?.id === client.user?.id && !!w.token);
  const hook = existing ?? await ch.createWebhook({ name: WEBHOOK_NAME });
  webhooks.set(ch.id, hook as Webhook);
  return hook as Webhook;
}

/** השם והתמונה של מי שביצע, מהשרת הראשי. פעולה אוטומטית יוצאת בשם הבוט. */
export async function identityOf(client: Client, actorId: string): Promise<{ username?: string; avatarURL?: string }> {
  if (!/^\d{17,20}$/.test(actorId)) return {};
  const member = await client.guilds.fetch(env.guildId()).then((g) => g.members.fetch(actorId)).catch(() => null);
  if (!member) return {};
  // דיסקורד דוחה webhook עם המילים האלה בשם
  const username = member.displayName.replace(/discord|clyde/gi, "").trim().slice(0, 80);
  return { ...(username ? { username } : {}), avatarURL: member.displayAvatarURL() };
}

import { PermissionFlagsBits, type Client, type GuildTextBasedChannel, type Webhook } from "discord.js";
import { prisma, type AuditLog } from "@ng/db";
import { backoffMs, getSettings, MIRROR_ACTIONS, renderMirror, routeMirror, type MirrorMessage } from "@ng/core";
import { env } from "./env.js";
import { reportError } from "./errors.js";

const INTERVAL_MS = 15_000;
const BATCH = 20;
const MAX_TRIES = 8;
const WEBHOOK_NAME = "NewGamers Staff";

/** כל כמה שניות: שולח התפקדויות חדשות לשרת השני. נפרד מהלוג הראשי, כך שכישלון כאן לא מעכב אותו. */
export function startMirrorRelay(client: Client) {
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    mirrorOnce(client).catch((e) => reportError("התפקדויות לשרת השני", e)).finally(() => { running = false; });
  }, INTERVAL_MS);
}

export async function mirrorOnce(client: Client, now = new Date()) {
  const { mirror, secondGuild } = await getSettings();
  if (!mirror.enabled || !mirror.since || !secondGuild.guildId || env.dryRun()) return;
  const rows = await prisma.auditLog.findMany({
    where: {
      mirroredAt: null, mirrorTries: { lt: MAX_TRIES }, action: { in: [...MIRROR_ACTIONS] }, createdAt: { gte: new Date(mirror.since) },
      OR: [{ nextMirrorAt: null }, { nextMirrorAt: { lte: now } }],
    },
    orderBy: { createdAt: "asc" },
    take: BATCH,
  });
  if (!rows.length) return;
  const ranks = await prisma.rankConfig.findMany();
  const levels = Object.fromEntries(ranks.map((r) => [r.key, r.level]));
  const names = Object.fromEntries(ranks.map((r) => [r.key, r.displayName]));

  for (const row of rows) {
    const kind = routeMirror(row, levels);
    const channelId = kind ? mirror.channels[kind] : null;
    const message = renderMirror(row, levels, names, mirror.blacklistRoleId);
    try {
      if (channelId && message) await send(client, channelId, secondGuild.guildId, row, message);
      // ערוץ שלא הוגדר: מסמנים, כדי שהפעלה מאוחרת שלו לא תציף אותו בעבר
      await prisma.auditLog.update({ where: { id: row.id }, data: { mirroredAt: new Date() } });
    } catch (e) {
      const tries = row.mirrorTries + 1;
      await prisma.auditLog.update({ where: { id: row.id }, data: { mirrorTries: tries, nextMirrorAt: new Date(+now + backoffMs(tries)) } });
      if (tries >= MAX_TRIES) await reportError(`התפקדות לשרת השני · ${row.action} · ערוץ ${kind}`, e);
    }
  }
}

async function send(client: Client, channelId: string, guildId: string, row: AuditLog, message: MirrorMessage) {
  const ch = await client.channels.fetch(channelId) as GuildTextBasedChannel | null;
  if (!ch?.isTextBased() || !("fetchWebhooks" in ch)) throw new Error(`הערוץ ${channelId} לא נמצא או שהוא לא ערוץ טקסט`);
  // הגנה: לא שולחים לשרת הלא נכון, ולא לערוץ שפתוח לכולם
  if (ch.guild.id !== guildId) throw new Error(`הערוץ ${channelId} לא בשרת השני`);
  if (ch.permissionsFor(ch.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) {
    throw new Error(`הערוץ ${channelId} פתוח לכולם (@everyone), ולכן ההודעה לא נשלחה`);
  }
  const hook = await webhookOf(client, ch);
  await hook.send({
    content: message.content,
    ...await identityOf(client, row.actor),
    allowedMentions: { users: message.users, roles: message.roles },
  });
}

const webhooks = new Map<string, Webhook>();

/** ה-webhook של הבוט בערוץ. נוצר פעם אחת. */
async function webhookOf(client: Client, ch: GuildTextBasedChannel): Promise<Webhook> {
  const cached = webhooks.get(ch.id);
  if (cached) return cached;
  if (!("fetchWebhooks" in ch)) throw new Error(`אי אפשר לשלוח webhook בערוץ ${ch.id}`);
  const existing = (await ch.fetchWebhooks()).find((w) => w.owner?.id === client.user?.id && !!w.token);
  const hook = existing ?? await ch.createWebhook({ name: WEBHOOK_NAME });
  webhooks.set(ch.id, hook as Webhook);
  return hook as Webhook;
}

/** השם והתמונה של מי שביצע. פעולה אוטומטית יוצאת בשם הבוט. */
async function identityOf(client: Client, actorId: string): Promise<{ username?: string; avatarURL?: string }> {
  if (!/^\d{17,20}$/.test(actorId)) return {};
  const member = await client.guilds.fetch(env.guildId()).then((g) => g.members.fetch(actorId)).catch(() => null);
  if (!member) return {};
  // דיסקורד דוחה webhook עם המילים האלה בשם
  const username = member.displayName.replace(/discord|clyde/gi, "").trim().slice(0, 80);
  return { ...(username ? { username } : {}), avatarURL: member.displayAvatarURL() };
}

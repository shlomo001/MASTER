import type { Client } from "discord.js";
import { prisma, type AuditLog } from "@ng/db";
import { backoffMs, getSettings, MIRROR_ACTIONS, renderMirror, routeMirror, splitDiscord, type MirrorMessage } from "@ng/core";
import { env } from "./env.js";
import { reportError } from "./errors.js";
import { identityOf, rollCallChannel, webhookOf } from "./webhook.js";

const INTERVAL_MS = 15_000;
const BATCH = 20;
const MAX_TRIES = 8;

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
  const ch = await rollCallChannel(client, channelId, guildId, "שרת השני");
  const hook = await webhookOf(client, ch);
  const identity = await identityOf(client, row.actor);
  // התפקדות ארוכה (שיחה אישית): כמה הודעות ברצף. התיוגים פועלים רק בהודעה הראשונה
  const parts = splitDiscord(message.content);
  for (const [i, content] of parts.entries()) {
    await hook.send({ content, ...identity, allowedMentions: i === 0 ? { users: message.users, roles: message.roles } : { parse: [] } });
  }
}

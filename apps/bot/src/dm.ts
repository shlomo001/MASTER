import { AttachmentBuilder, DiscordAPIError, EmbedBuilder, RESTJSONErrorCodes, type Client, type MessageCreateOptions } from "discord.js";
import {
  broadcastNotice, broadcastRecipientPending, candidateMessagePending, claimBroadcastRecipient, claimCandidateMessage, finishBroadcastRecipient,
  finishCandidateMessage, MAX_ATTEMPTS,
} from "@ng/core";
import { brandFiles, decorate, toPayload } from "./brand.js";
import { env } from "./env.js";

/**
 * הודעה פרטית שמבדילה בין כשל קבוע לכשל זמני.
 * קבוע: ההודעות הפרטיות של האדם חסומות, או שהמשתמש לא קיים. אין טעם לנסות שוב.
 * זמני (רשת, דיסקורד למטה, המתנה ארוכה מדי): נזרק, ותור הפעולות מנסה שוב בהשהיה שגדלה.
 * המתנה רגילה של דיסקורד (429) מטופלת כבר בספרייה: היא מחכה את הזמן שדיסקורד ביקש ושולחת שוב.
 */
const PERMANENT = new Set<number | string>([
  RESTJSONErrorCodes.CannotSendMessagesToThisUser, // 50007: ההודעות הפרטיות חסומות
  RESTJSONErrorCodes.UnknownUser, // 10013
]);

export type DmResult = "sent" | "blocked";

export function isPermanentDmError(e: unknown): boolean {
  return e instanceof DiscordAPIError && PERMANENT.has(e.code);
}

export async function dmStrict(client: Client, discordId: string, payload: MessageCreateOptions): Promise<DmResult> {
  try {
    const user = await client.users.fetch(discordId);
    await user.send(payload);
    return "sent";
  } catch (e) {
    if (isPermanentDmError(e)) return "blocked";
    throw e;
  }
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

/** ההודעה למועמד: כרטיס בעיצוב של הבוט, עם הטקסט והתמונה (מה שיש מהם) */
export function candidatePayload(b: { text: string; image: Uint8Array | null; imageType: string | null }): MessageCreateOptions {
  const e = new EmbedBuilder();
  if (b.text) e.setDescription(b.text.slice(0, 4096));
  const files: AttachmentBuilder[] = [];
  if (b.image && b.imageType) {
    const name = `candidate.${EXT[b.imageType] ?? "png"}`;
    files.push(new AttachmentBuilder(Buffer.from(b.image), { name }));
    e.setImage(`attachment://${name}`);
  }
  return { embeds: [decorate(e, "info")], files: [...brandFiles(), ...files], allowedMentions: { parse: [] } };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * שליחה למועמד אחד מתוך סבב. בטוח לקרוא פעמיים: הודעה שכבר נשלחה, דולגה או נתפסה לא נשלחת שוב.
 * אחרי כל שליחה יש הפסקה קצרה, כך שסבב גדול יוצא בקצב רגוע ולא בבת אחת.
 */
export async function sendCandidateMessage(client: Client, messageId: string, opts: { pauseMs?: number; now?: Date } = {}) {
  const m = await claimCandidateMessage(messageId, opts.now);
  if (!m) {
    // עדיין ממתינה אבל תפוסה (למשל תהליך שקרס באמצע): ננסה שוב אחרי שהתפיסה תפוג. אחרת: כבר טופלה
    if (await candidateMessagePending(messageId)) throw new Error("ההודעה בטיפול כרגע, ננסה שוב");
    return;
  }
  if (env.dryRun()) {
    console.log(`[dry-run] candidate DM ${m.discordId}: ${m.batch.text.split("\n")[0] ?? ""}`);
    await finishCandidateMessage(m.id, "FAILED", "מצב בדיקה (DRY_RUN): לא נשלח");
    return;
  }
  let res: DmResult;
  try {
    res = await dmStrict(client, m.discordId, candidatePayload(m.batch));
  } catch (e) {
    const msg = ((e as Error).message ?? String(e)).slice(0, 300);
    if (m.attempts >= MAX_ATTEMPTS) {
      await finishCandidateMessage(m.id, "FAILED", msg);
      return;
    }
    await finishCandidateMessage(m.id, "PENDING", msg);
    throw e;
  }
  await finishCandidateMessage(m.id, res === "sent" ? "SENT" : "BLOCKED", res === "blocked" ? "ההודעות הפרטיות שלו חסומות" : null);
  await sleep(opts.pauseMs ?? 1_000);
}

/**
 * שליחה לנמען אחד מעמוד ההודעות. כמו למועמד: בטוח לקרוא פעמיים, וסטטוס לכל אדם (נשלח / חסום / נכשל).
 * {שם} בטקסט מוחלף בשם של הנמען.
 */
export async function sendBroadcastMessage(client: Client, recipientId: string, opts: { pauseMs?: number; now?: Date } = {}) {
  const r = await claimBroadcastRecipient(recipientId, opts.now);
  if (!r) {
    if (await broadcastRecipientPending(recipientId)) throw new Error("ההודעה בטיפול כרגע, ננסה שוב");
    return;
  }
  const notice = broadcastNotice(r.broadcast, r.name);
  if (env.dryRun()) {
    console.log(`[dry-run] broadcast DM ${r.discordId}: ${notice.title}`);
    await finishBroadcastRecipient(r.id, "FAILED", "מצב בדיקה (DRY_RUN): לא נשלח");
    return;
  }
  let res: DmResult;
  try {
    res = await dmStrict(client, r.discordId, { ...toPayload(notice), allowedMentions: { parse: [] } });
  } catch (e) {
    const msg = ((e as Error).message ?? String(e)).slice(0, 300);
    if (r.attempts >= MAX_ATTEMPTS) {
      await finishBroadcastRecipient(r.id, "FAILED", msg);
      return;
    }
    await finishBroadcastRecipient(r.id, "PENDING", msg);
    throw e;
  }
  await finishBroadcastRecipient(r.id, res === "sent" ? "SENT" : "BLOCKED", res === "blocked" ? "ההודעות הפרטיות שלו חסומות" : null);
  await sleep(opts.pauseMs ?? 1_000);
}

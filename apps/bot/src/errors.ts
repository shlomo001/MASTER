import { inspect } from "node:util";
import { EmbedBuilder, type Client } from "discord.js";
import { getSettings } from "@ng/core";
import { decorate, withBrandFiles } from "./brand.js";
import { env } from "./env.js";

let client: Client | null = null;
const lastSent = new Map<string, number>();
const DEDUPE_MS = 60_000;

export function initErrorReporting(c: Client) {
  client = c;
}

/** שגיאה של דיסקורד כוללת את כתובת הקריאה, ובכתובת של webhook או של תשובה לפקודה יש טוקן. הוא לא נכנס ללוג */
export const redactTokens = (s: string) =>
  s.replace(/(\/(?:webhooks|interactions)\/\d+\/)[^/\s'"`?]+/g, "$1***");

/**
 * מדווח שגיאה לקונסול ולערוץ השגיאות.
 * context: איפה זה קרה (למשל "/staff add · @user"). אותה שגיאה נשלחת לערוץ לכל היותר פעם בדקה.
 */
export async function reportError(context: string, err: unknown): Promise<void> {
  const message = redactTokens(err instanceof Error ? err.message : String(err));
  console.error(`[error] ${context}: ${redactTokens(inspect(err))}`);
  const key = `${context}|${message}`;
  const now = Date.now();
  if ((lastSent.get(key) ?? 0) > now - DEDUPE_MS) return;
  // Dry-Run: השגיאה רק בלוג של השרת, לא בערוץ
  if (env.dryRun()) return;
  lastSent.set(key, now);
  try {
    const id = (await getSettings()).logChannels.errors;
    if (!id || !client?.isReady()) return;
    const ch = await client.channels.fetch(id).catch(() => null);
    if (!ch?.isTextBased() || !("send" in ch)) return;
    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle("❗ שגיאה")
      .addFields({ name: "איפה", value: context.slice(0, 1024) }, { name: "מה", value: `\`\`\`${message.slice(0, 1000)}\`\`\`` })
      .setTimestamp(new Date());
    const stack = err instanceof Error && err.stack ? redactTokens(err.stack.split("\n").slice(1, 4).join("\n")) : "";
    if (stack) embed.addFields({ name: "מקור", value: `\`\`\`${stack.slice(0, 1000)}\`\`\`` });
    await ch.send(withBrandFiles({ embeds: [decorate(embed)], allowedMentions: { parse: [] } }));
  } catch (e) {
    console.error(`[error] could not post to errors channel: ${redactTokens(inspect(e))}`);
  }
}

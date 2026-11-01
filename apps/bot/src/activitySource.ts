import type { Client, Message } from "discord.js";
import {
  closeActivityWeek, evaluateActivity, getSettings, parseLeaderboard, saveLiveSnapshot, startOfIsraelWeek,
  type Actor, type LeaderboardKind, type ParsedLeaderboard,
} from "@ng/core";
import { reportError } from "./errors.js";
import { messageEmbeds } from "./leaderboard.js";

const SYSTEM: Actor = { id: "system", source: "SYSTEM" };
const HOUR = 3_600_000;

/** הטבלה האחרונה מהסוג הנכון, רק מהבוט שמפרסם אותן. */
async function latestTable(client: Client, channelId: string, kind: LeaderboardKind, authorId: string) {
  const ch = await client.channels.fetch(channelId);
  if (!ch?.isTextBased()) throw new Error(`ערוץ הטבלה ${channelId} לא נמצא או שאין גישה`);
  const fetched = await ch.messages.fetch({ limit: 20 });
  const messages = ([...fetched.values()] as Message[])
    .filter((m) => m.author.id === authorId)
    .sort((a, b) => +(b.editedAt ?? b.createdAt) - +(a.editedAt ?? a.createdAt));
  for (const message of messages) {
    let parsed: ParsedLeaderboard;
    try {
      parsed = parseLeaderboard(messageEmbeds(message));
    } catch {
      continue; // הודעה אחרת של אותו בוט
    }
    if (parsed.kind === kind) return { message, parsed };
  }
  return null;
}

/**
 * קריאה שעתית של שתי הטבלאות מהשרת השני. האחוזים מתעדכנים בכל שעה, והסטטוס רק כשהשבוע נסגר.
 * dryRun: רק רושם מה היה מעדכן, בלי לכתוב למסד.
 */
export async function pollActivitySource(client: Client, now = new Date()) {
  const s = (await getSettings()).activitySource;
  if (!s.enabled || !s.reportsChannelId || !s.ticketsChannelId || !s.reportsAuthorId || !s.ticketsAuthorId) return { read: 0, changed: 0 };
  let read = 0, changed = 0;
  const sources: [string, LeaderboardKind, string][] = [
    [s.reportsChannelId, "REPORTS", s.reportsAuthorId], [s.ticketsChannelId, "TICKETS", s.ticketsAuthorId],
  ];
  for (const [channelId, kind, authorId] of sources) {
    try {
      const table = await latestTable(client, channelId, kind, authorId);
      if (!table) continue;
      read++;
      // קודם זמן העריכה: השעה בתחתית הטבלאות האמיתיות שגויה (נמדד 1.11.2026: הטיקטים 11 שעות אחורה, הרפורטים שעה)
      const updatedAt = table.message.editedAt ?? table.parsed.updatedAt ?? table.message.createdAt;
      if (s.dryRun) {
        const total = table.parsed.rows.reduce((n, r) => n + (r.reports ?? 0) + (r.tickets ?? 0), 0);
        console.log(`[activity-source dry-run] ${kind}: ${table.parsed.rows.length} rows, total ${total}, updated ${updatedAt.toISOString()}, message ${table.message.id}`);
        continue;
      }
      if ((await saveLiveSnapshot(SYSTEM, kind, table.parsed.rows, updatedAt, table.message.id)).changed) changed++;
    } catch (e) {
      await reportError(`קריאת טבלת פעילות מהשרת השני · ${kind}`, e);
    }
  }
  if (changed) {
    const ev = await evaluateActivity(SYSTEM, { update: true, keepStatus: true });
    // שתי הטבלאות כבר בשבוע החדש: השבוע הקודם נסגר, והסטטוס נקבע לפיו
    const thisWeek = startOfIsraelWeek(now);
    if (!ev.error && ev.reportsAt && ev.ticketsAt && ev.reportsAt >= thisWeek && ev.ticketsAt >= thisWeek) {
      await closeActivityWeek(startOfIsraelWeek(new Date(+thisWeek - 12 * HOUR)));
    }
  }
  return { read, changed };
}

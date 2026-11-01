import type { Client, Message } from "discord.js";
import {
  evaluateActivity, getActivityPeriod, getSettings, latestLiveTable, looksLikeReset, parseLeaderboard, recordLiveTable, saveActivityPeriod,
  type Actor, type LeaderboardKind, type LeaderboardRow, type ParsedLeaderboard,
} from "@ng/core";
import { reportError } from "./errors.js";
import { messageEmbeds } from "./leaderboard.js";

const SYSTEM: Actor = { id: "system", source: "SYSTEM" };
/** טבלה אחת התאפסה והשנייה לא, יותר מזה: כנראה שמישהו שכח, ומתריעים */
const PENDING_ALERT_MS = 48 * 3_600_000;

const editTime = (m: Message) => m.editedAt ?? m.createdAt;

function parseAs(message: Message, kind: LeaderboardKind): ParsedLeaderboard | null {
  try {
    const parsed = parseLeaderboard(messageEmbeds(message));
    return parsed.kind === kind ? parsed : null;
  } catch {
    return null; // הודעה אחרת של אותו בוט
  }
}

/** ההודעות של הבוט שמפרסם את הטבלה, מהעריכה האחרונה לראשונה. */
async function tableMessages(client: Client, channelId: string, authorId: string) {
  const ch = await client.channels.fetch(channelId);
  if (!ch?.isTextBased()) throw new Error(`ערוץ הטבלה ${channelId} לא נמצא או שאין גישה`);
  const fetched = await ch.messages.fetch({ limit: 20 });
  return ([...fetched.values()] as Message[])
    .filter((m) => m.author.id === authorId)
    .sort((a, b) => +editTime(b) - +editTime(a));
}

/** במצב ניסיון לא נשמר כלום, ולכן ההשוואה לקריאה הקודמת בזיכרון בלבד */
const dryRunLast = new Map<LeaderboardKind, LeaderboardRow[]>();

/**
 * קריאה של שתי הטבלאות מהשרת השני. האחוזים מתעדכנים בכל קריאה, והסטטוס רק כשהטבלאות מתאפסות.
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
      const messages = await tableMessages(client, channelId, authorId);
      const message = messages.find((m) => parseAs(m, kind));
      if (!message) continue;
      const parsed = parseAs(message, kind)!;
      read++;
      // קודם זמן העריכה: השעה בתחתית הטבלאות האמיתיות שגויה (נמדד 1.11.2026: הטיקטים 11 שעות אחורה, הרפורטים שעה)
      const updatedAt = message.editedAt ?? parsed.updatedAt ?? message.createdAt;
      if (s.dryRun) {
        const total = parsed.rows.reduce((n, r) => n + (r.reports ?? 0) + (r.tickets ?? 0), 0);
        const last = dryRunLast.get(kind);
        console.log(`[activity-source dry-run] ${kind}: ${parsed.rows.length} rows, total ${total}, updated ${updatedAt.toISOString()}, message ${message.id}${last && looksLikeReset(kind, last, parsed.rows) ? ", RESET DETECTED" : ""}`);
        dryRunLast.set(kind, parsed.rows);
        continue;
      }
      // הבוט פתח הודעה חדשה: הקודמת קפואה, ובה המספרים הסופיים אם זה איפוס
      const prevId = (await latestLiveTable(kind))?.messageId.split(":")[0];
      const old = prevId && prevId !== message.id ? messages.find((m) => m.id === prevId) : undefined;
      const oldParsed = old ? parseAs(old, kind) : null;
      const res = await recordLiveTable(SYSTEM, {
        kind, rows: parsed.rows, updatedAt, messageId: message.id,
        ...(old && oldParsed ? { final: { rows: oldParsed.rows, updatedAt: editTime(old), messageId: old.id } } : {}),
      });
      if (res.changed) changed++;
      if (res.reset) console.log(`[activity-source] ${kind} reset detected${res.closed ? ", period closed" : ", waiting for the other table"}`);
    } catch (e) {
      await reportError(`קריאת טבלת פעילות מהשרת השני · ${kind}`, e);
    }
  }
  const period = await getActivityPeriod();
  if (changed && period && !period.pending) {
    await evaluateActivity(SYSTEM, { update: true, keepStatus: true, period: { weekStart: new Date(period.weekStart), start: new Date(period.start) } });
  }
  if (period?.pending && !period.pending.alerted && +now - +new Date(period.pending.at) > PENDING_ALERT_MS) {
    await saveActivityPeriod({ ...period, pending: { ...period.pending, alerted: true } });
    await reportError("טבלאות הפעילות", new Error(`רק טבלת ${period.pending.kind === "REPORTS" ? "הרפורטים" : "הטיקטים"} התאפסה, כבר יותר מיומיים. האחוזים קפואים עד שגם השנייה תתאפס`));
  }
  return { read, changed };
}

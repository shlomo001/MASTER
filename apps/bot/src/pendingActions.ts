import type { Client } from "discord.js";
import { prisma } from "@ng/db";
import {
  claimPending, markDone, markFailed, noticeText, type Actor, type DiscordGateway, type Notice, type QueueKind,
} from "@ng/core";
import { env } from "./env.js";
import { reportError } from "./errors.js";
import { applyChannelDecision, roomAfterRemoval, type ChannelAction } from "./events.js";
import { importLeaderboardMessage } from "./leaderboard.js";
import { postLeaveRequest, refreshRequestMessage } from "./leaveRequests.js";
import { expelMember } from "./removal.js";
import { reconcileRank } from "./reconcile.js";
import { syncMgmt } from "./mgmt.js";

/** תור הפעולות שהאתר רושם (packages/core/src/queue.ts), והבוט מבצע בדיסקורד. */

const INTERVAL_MS = 3_000;
const MAX_TRIES = 5;

type Payload = Record<string, unknown>;
export type Handlers = Record<QueueKind, (payload: Payload) => Promise<void>>;
type Reporter = (context: string, err: unknown) => Promise<void> | void;

/** סיבוב אחד: מבצע את מה שממתין. כשל לא עוצר את הפעולות הבאות. */
export async function processOnce(handlers: Handlers, report: Reporter = reportError) {
  for (const item of await claimPending(20, MAX_TRIES)) {
    try {
      const handler = handlers[item.kind as QueueKind];
      if (!handler) throw new Error(`סוג פעולה לא מוכר: ${item.kind}`);
      await handler(item.payload as Payload);
      await markDone(item.id);
    } catch (e) {
      const row = await markFailed(item.id, (e as Error).message ?? String(e));
      if (row.attempts >= MAX_TRIES) await report(`תור פעולות מהאתר · ${item.kind} · נכשל ${MAX_TRIES} פעמים`, e);
    }
  }
}

/** הביצוע האמיתי בדיסקורד. */
export function discordHandlers(client: Client, gw: DiscordGateway): Handlers {
  const guild = () => client.guilds.fetch(env.guildId());
  const str = (p: Payload, k: string) => String(p[k] ?? "");
  const loadRequest = (id: string) =>
    prisma.leaveRequest.findUnique({ where: { id }, include: { staff: { include: { rank: true } } } });

  return {
    sync_mgmt: async () => {
      await syncMgmt(await guild());
    },
    sync_member: async (p) => {
      // סנכרון ידני מהאתר: קודם הדרגה לפי דיסקורד (אם שונתה שם), ואז הסנכרון הרגיל
      if (p.reconcile === true) await reconcileRank(await guild(), str(p, "discordId"));
      await gw.syncMember(str(p, "discordId"));
    },
    dm: async (p) => {
      const message = p.message as string | Notice;
      const ok = await gw.dm(str(p, "discordId"), message);
      if (!ok) {
        await gw.alert({
          tone: "warning",
          title: "📭 לא ניתן לשלוח הודעה פרטית",
          description: `ההודעה "${noticeText(message).split("\n")[0]}" לא נמסרה ל-<@${str(p, "discordId")}>, כנראה כי ההודעות הפרטיות שלו חסומות.`,
        });
      }
    },
    alert: async (p) => { await gw.alert(p.message as string | Notice); },
    report: async (p) => { await gw.report(p.message as string | Notice); },
    expel_member: async (p) => {
      const id = str(p, "discordId");
      const g = await guild();
      await expelMember(g, id, str(p, "reason") || "staff bot: removed from staff (website)");
      // נחסם ברשימה השחורה: החדר נמחק. אחרת: שאלה להנהלה
      const actor = (p.actor as Actor | undefined) ?? { id: "system", source: "SYSTEM" };
      await roomAfterRemoval(client, g, id, actor, p.blacklisted === true);
    },
    channel_decision: async (p) => {
      const actor = p.actor as Actor;
      const result = await applyChannelDecision(await guild(), str(p, "discordId"), str(p, "action") as ChannelAction, actor);
      await gw.alert({ tone: "success", title: "📁 החלטה על חדר אישי", description: `<@${str(p, "discordId")}>: ${result}\nעל ידי <@${actor.id}> מהאתר` });
    },
    post_leave_request: async (p) => {
      const req = await loadRequest(str(p, "requestId"));
      if (req && !req.messageId) await postLeaveRequest(client, req);
    },
    refresh_leave_request: async (p) => {
      const req = await loadRequest(str(p, "requestId"));
      if (req) await refreshRequestMessage(client, req);
    },
    import_message: async (p) => {
      const ch = await client.channels.fetch(str(p, "channelId")).catch(() => null);
      const msg = ch?.isTextBased() ? await ch.messages.fetch(str(p, "messageId")).catch(() => null) : null;
      if (!msg) throw new Error("ההודעה לא נמצאה, או שאין לבוט גישה לערוץ");
      await importLeaderboardMessage(msg, p.actor as Actor);
    },
  };
}

/** מתחיל לבצע את התור כל כמה שניות. */
export function startPendingActions(client: Client, gw: DiscordGateway) {
  const handlers = discordHandlers(client, gw);
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    processOnce(handlers).catch((e) => reportError("תור פעולות מהאתר", e)).finally(() => { running = false; });
  }, INTERVAL_MS);
}

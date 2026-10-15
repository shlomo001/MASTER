import { prisma } from "@ng/db";
import { evaluateActivity } from "./activity.js";
import { listBlacklist } from "./blacklist.js";
import { untilText } from "./duration.js";
import { day, type Notice } from "./notice.js";
import { eligibleForPromotion } from "./promo.js";
import { listRankHolds } from "./rankHold.js";

/** הדוח השבועי: נשלח לערוץ הדוחות (בוט), מוצג ב-/report ובאתר. */
/** רשימה לשדה בכרטיס (עד 1024 תווים). */
const list = (xs: string[]) => {
  const s = xs.length ? xs.join(", ") : "אין";
  return s.length > 1024 ? `${s.slice(0, 1000)}… (ועוד)` : s;
};

export async function buildWeeklyReport(now = new Date()): Promise<Notice> {
  const weekAgo = new Date(+now - 7 * 86_400_000);
  const [inactive, newMembers, expired, onLeave, promo, holds, blacklist] = await Promise.all([
    prisma.staffMember.findMany({
      where: { status: "ACTIVE", notSlot: false, activity: "INACTIVE" },
      include: { rank: true }, orderBy: { rank: { level: "desc" } },
    }),
    prisma.staffMember.findMany({ where: { joinedAt: { gte: weekAgo }, status: { not: "REMOVED" } } }),
    prisma.warning.findMany({ where: { removeWhy: "expired", removedAt: { gte: weekAgo } }, include: { staff: true } }),
    prisma.leave.findMany({ where: { endedEarly: false, fromDate: { lte: now }, toDate: { gte: now } }, include: { staff: true } }),
    eligibleForPromotion(now),
    listRankHolds(now),
    listBlacklist(now),
  ]);
  const ev = await evaluateActivity({ id: "system", source: "SYSTEM" }, { update: false });
  const below = ev.results.filter((r) => r.pct < 100);
  return {
    tone: "info",
    title: "📊 דוח שבועי · צוות",
    description: `סיכום מצב הצוות נכון ל-${day(now)}.`,
    fields: [
      { name: `🔴 לא פעילים (${inactive.length})`, value: list(inactive.map((m) => `<@${m.discordId}>`)) },
      { name: `📉 לא עברו את המינימום${ev.error ? "" : ` (${below.length})`}`, value: ev.error ?? list(below.map((r) => `<@${r.discordId}> ${r.pct}%`)) },
      { name: `🆕 הצטרפו השבוע (${newMembers.length})`, value: list(newMembers.map((m) => `<@${m.discordId}>`)) },
      { name: `⌛ אזהרות שפגו (${expired.length})`, value: list(expired.map((w) => `<@${w.staff.discordId}>`)) },
      { name: `🗓️ בהיעדרות כעת (${onLeave.length})`, value: list(onLeave.map((l) => `<@${l.staff.discordId}>`)) },
      { name: `⬆️ זכאים לקידום (${promo.length})`, value: list(promo.map((p) => `<@${p.discordId}> (${p.daysInRank} ימים)${p.note ? ` ⚠️ ${p.note}` : ""}`)) },
      { name: `⏸️ קידום מעוכב (${holds.length})`, value: list(holds.map((h) => `<@${h.discordId}> ${untilText(h.expiresAt)}`)) },
      { name: "⛔ רשימה שחורה", value: `${blacklist.length} רשומות פעילות · \`/blacklist list\`` },
    ],
  };
}


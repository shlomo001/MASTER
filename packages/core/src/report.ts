import { prisma } from "@ng/db";
import { evaluateActivity } from "./activity.js";
import { listBlacklist } from "./blacklist.js";
import { untilText } from "./duration.js";
import { day, type Notice, type NoticeItem } from "./notice.js";
import { eligibleForPromotion } from "./promo.js";
import { listRankHolds } from "./rankHold.js";
import type { DiscordGateway } from "./types.js";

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
  // לאתר: אחוז הפעילות של כל אחד השבוע (בהיעדרות: אין אחוז)
  const pct = new Map(ev.results.filter((r) => !r.onLeave).map((r) => [r.discordId, r.pct]));
  const item = (id: string, extra: Omit<NoticeItem, "id"> = {}): NoticeItem =>
    ({ id, ...(pct.has(id) ? { pct: pct.get(id) } : {}), ...extra });
  return {
    tone: "info",
    title: "📊 דוח שבועי · צוות",
    description: `סיכום מצב הצוות נכון ל-${day(now)}.`,
    fields: [
      { name: `🔴 לא פעילים (${inactive.length})`, value: list(inactive.map((m) => `<@${m.discordId}>`)),
        key: "inactive", count: inactive.length, items: inactive.map((m) => item(m.discordId)) },
      { name: `📉 לא עברו את המינימום${ev.error ? "" : ` (${below.length})`}`, value: ev.error ?? list(below.map((r) => `<@${r.discordId}> ${r.pct}%`)),
        // אין טבלאות פעילות תקינות: בלי items, והאתר מציג את ההודעה מ-value
        key: "below", count: below.length, ...(ev.error ? {} : { items: below.map((r) => item(r.discordId)) }) },
      { name: `🆕 הצטרפו השבוע (${newMembers.length})`, value: list(newMembers.map((m) => `<@${m.discordId}>`)),
        key: "joined", count: newMembers.length, items: newMembers.map((m) => item(m.discordId)) },
      { name: `⌛ אזהרות שפגו (${expired.length})`, value: list(expired.map((w) => `<@${w.staff.discordId}>`)),
        key: "expired", count: expired.length, items: expired.map((w) => item(w.staff.discordId)) },
      { name: `🗓️ בהיעדרות כעת (${onLeave.length})`, value: list(onLeave.map((l) => `<@${l.staff.discordId}>`)),
        key: "leave", count: onLeave.length, items: onLeave.map((l) => item(l.staff.discordId, { until: l.toDate.toISOString() })) },
      { name: `⬆️ זכאים לקידום (${promo.length})`, value: list(promo.map((p) => `<@${p.discordId}> (${p.daysInRank} ימים)${p.note ? ` ⚠️ ${p.note}` : ""}`)),
        key: "promo", count: promo.length, items: promo.map((p) => item(p.discordId, { days: p.daysInRank, ...(p.note ? { note: p.note } : {}) })) },
      { name: `⏸️ קידום מעוכב (${holds.length})`, value: list(holds.map((h) => `<@${h.discordId}> ${untilText(h.expiresAt)}`)),
        key: "holds", count: holds.length, items: holds.map((h) => item(h.discordId, h.expiresAt ? { until: h.expiresAt.toISOString() } : {})) },
      { name: "⛔ רשימה שחורה", value: `${blacklist.length} רשומות פעילות · \`/blacklist list\``, key: "blacklist", count: blacklist.length },
    ],
  };
}


/** מספרי הצוות ברגע נתון (נשמרים עם כל דוח בארכיון, לגרפים לאורך זמן). */
export async function teamStats(now = new Date()) {
  const [byActivity, notSlot, onLeave, warnings, holds, blacklist, promo] = await Promise.all([
    prisma.staffMember.groupBy({ by: ["activity"], where: { status: { not: "REMOVED" } }, _count: true }),
    prisma.staffMember.count({ where: { status: { not: "REMOVED" }, notSlot: true } }),
    prisma.leave.count({ where: { endedEarly: false, fromDate: { lte: now }, toDate: { gte: now } } }),
    prisma.warning.count({ where: { active: true, staff: { status: { not: "REMOVED" } } } }),
    listRankHolds(now),
    listBlacklist(now),
    eligibleForPromotion(now),
  ]);
  const n = (a: string) => byActivity.find((x) => x.activity === a)?._count ?? 0;
  return {
    staff: byActivity.reduce((s, x) => s + x._count, 0), active: n("ACTIVE"), partial: n("PARTIAL"), inactive: n("INACTIVE"),
    notSlot, onLeave, warnings, holds: holds.length, blacklist: blacklist.length, promo: promo.length,
  };
}
export type TeamStats = Awaited<ReturnType<typeof teamStats>>;

/** שליחת הדוח השבועי לערוץ הדוחות, עם עותק בארכיון. sentBy: מי שלח (system = אוטומטי). */
export async function publishWeeklyReport(gw: DiscordGateway, sentBy: string, now = new Date()) {
  const [notice, stats] = await Promise.all([buildWeeklyReport(now), teamStats(now)]);
  await prisma.reportArchive.create({ data: { notice: notice as object, stats, sentBy, createdAt: now } });
  await gw.report(notice);
  return notice;
}

export function listReports(limit = 52) {
  return prisma.reportArchive.findMany({ orderBy: { createdAt: "desc" }, take: limit, select: { id: true, createdAt: true, stats: true, sentBy: true } });
}

export function getReport(id: string) {
  return prisma.reportArchive.findUnique({ where: { id } });
}

const WEEK = 7 * 86_400_000;

/**
 * כמה פעולות היו בכל שבוע, מיומן הפעולות. שבועות של 7 ימים אחורה מעכשיו (האחרון = 7 הימים האחרונים).
 * קידום = שינוי דרגה לדרגה גבוהה יותר.
 */
export async function weeklyCounts(weeks: number, now = new Date()) {
  const from = new Date(+now - weeks * WEEK);
  const [rows, ranks] = await Promise.all([
    prisma.auditLog.findMany({
      where: { createdAt: { gt: from, lte: now }, action: { in: ["staff.add", "staff.remove", "warn.give", "staff.setrank", "leave.add", "blacklist.add"] } },
      select: { action: true, payload: true, createdAt: true },
    }),
    prisma.rankConfig.findMany({ select: { key: true, level: true } }),
  ]);
  const level = Object.fromEntries(ranks.map((r) => [r.key, r.level]));
  const out = Array.from({ length: weeks }, (_, k) => ({
    start: new Date(+from + k * WEEK).toISOString(), joins: 0, removals: 0, warnings: 0, promotions: 0, leaves: 0, blacklist: 0,
  }));
  for (const r of rows) {
    const w = out[Math.min(weeks - 1, Math.floor((+r.createdAt - +from - 1) / WEEK))];
    if (!w) continue;
    const p = (r.payload ?? {}) as Record<string, unknown>;
    switch (r.action) {
      case "staff.add": w.joins++; break;
      case "staff.remove": w.removals++; break;
      case "warn.give": w.warnings++; break;
      case "leave.add": w.leaves++; break;
      case "blacklist.add": w.blacklist++; break;
      case "staff.setrank": if ((level[String(p.to)] ?? 0) > (level[String(p.from)] ?? 0)) w.promotions++; break;
    }
  }
  return out;
}

/** סך הדוחות / הטיקטים של הצוות בכל טבלת פעילות שנקלטה (האחרונות), לגרף לאורך זמן. */
export async function activityHistory(limit = 26) {
  const staff = new Set((await prisma.staffMember.findMany({ select: { discordId: true } })).map((s) => s.discordId));
  const snaps = await prisma.activitySnapshot.findMany({
    orderBy: { sourceUpdatedAt: "desc" }, take: limit * 2,
    include: { entries: { select: { discordId: true, reports: true, tickets: true } } },
  });
  const pick = (kind: "REPORTS" | "TICKETS") => snaps.filter((s) => s.kind === kind).slice(0, limit).reverse().map((s) => ({
    at: s.sourceUpdatedAt.toISOString(),
    total: s.entries.filter((e) => staff.has(e.discordId)).reduce((sum, e) => sum + ((kind === "REPORTS" ? e.reports : e.tickets) ?? 0), 0),
  }));
  return { reports: pick("REPORTS"), tickets: pick("TICKETS") };
}

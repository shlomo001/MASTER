import { prisma, type Activity } from "@ng/db";
import { latestNumbers, weekHistory } from "./activity.js";
import { lockView } from "./lock.js";
import { activeWhere, daysLeft } from "./duration.js";
import { myLeaves } from "./leave.js";
import { rankTimeline } from "./promo.js";
import { NgError } from "./types.js";
import { typeLabel, warningSummary } from "./warnings.js";

/** שאילתות לאתר. מחזירות נתונים פשוטים (JSON), בלי עיצוב. */

export interface StaffFilter {
  rankKey?: string;
  activity?: Activity;
}

/** רשימת הצוות, מהבכיר לזוטר, עם סימונים (בהיעדרות, קידום מעוכב). */
export async function listStaff(filter: StaffFilter) {
  const members = await prisma.staffMember.findMany({
    where: {
      status: { not: "REMOVED" },
      ...(filter.rankKey ? { rankKey: filter.rankKey } : {}),
      ...(filter.activity ? { activity: filter.activity } : {}),
    },
    include: { rank: true, rankHolds: { where: activeWhere(), take: 1 } },
    orderBy: [{ rank: { level: "desc" } }, { niceName: "asc" }],
  });
  return members.map((m) => ({
    discordId: m.discordId, niceName: m.niceName, rankKey: m.rankKey, rankName: m.rank.displayName, level: m.rank.level,
    activity: m.activity, activityPct: m.activityPct, notSlot: m.notSlot, notSlotReason: m.notSlotReason,
    status: m.status, onLeave: m.status === "ON_LEAVE", held: m.rankHolds.length > 0,
    joinedAt: m.joinedAt, rankSince: m.rankSince,
  }));
}

const warningView = (w: { id: string; number: number; type: Parameters<typeof typeLabel>[0]; reason: string; issuedAt: Date; expiresAt: Date | null }) => ({
  id: w.id, number: w.number, type: w.type, typeLabel: typeLabel(w.type), reason: w.reason, issuedAt: w.issuedAt, expiresAt: w.expiresAt,
});

/** פרופיל מלא להנהלה: כולל הערות פנימיות ומי עשה מה. */
export async function staffProfile(discordId: string) {
  const now = new Date();
  const m = await prisma.staffMember.findUnique({
    where: { discordId },
    include: {
      rank: true,
      staffNotes: { orderBy: { createdAt: "desc" } },
      rankHolds: { where: activeWhere(now), take: 1 },
    },
  });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const [summary, numbers, timeline, absences, activityWeeks] = await Promise.all([
    warningSummary(discordId), latestNumbers(discordId), rankTimeline(discordId, now),
    m.status === "REMOVED" ? { pending: [], leaves: [] } : myLeaves(discordId, now),
    weekHistory(discordId),
  ]);
  const hold = m.rankHolds[0];
  return {
    discordId: m.discordId, niceName: m.niceName, rankKey: m.rankKey, rankName: m.rank.displayName, status: m.status,
    activity: m.activity, activityPct: m.activityPct, notSlot: m.notSlot, notSlotReason: m.notSlotReason,
    joinedAt: m.joinedAt, rankSince: m.rankSince, personalChannelId: m.personalChannelId,
    score: summary.score, weight: summary.weight,
    // ההסבר וההערות פנימיים: רק כאן, לא בעמוד האישי של חבר הצוות
    warnings: summary.active.map((w) => ({ ...warningView(w), issuedBy: w.issuedBy, detail: w.detail, notes: w.notes })),
    notes: m.staffNotes.map((n) => ({ text: n.text, by: n.by, createdAt: n.createdAt })),
    hold: hold ? { number: hold.number, reason: hold.reason, by: hold.by, createdAt: hold.createdAt, expiresAt: hold.expiresAt, daysLeft: daysLeft(hold.expiresAt, now), ...lockView(hold) } : null,
    absences,
    numbers,
    minimums: { reports: m.rank.minReports, tickets: m.rank.minTickets },
    activityWeeks,
    timeline,
  };
}

/**
 * העמוד האישי של חבר צוות: רק הנתונים שלו.
 * בלי הערות הנהלה ובלי מי עשה מה (מי נתן אזהרה, מי שינה דרגה, מי עיכב, מי החליט).
 */
export async function myProfile(discordId: string) {
  const now = new Date();
  const m = await prisma.staffMember.findUnique({
    where: { discordId },
    include: { rank: true, rankHolds: { where: activeWhere(now), take: 1 } },
  });
  if (!m || m.status === "REMOVED") throw new NgError("רק חבר צוות יכול לראות את העמוד האישי", "FORBIDDEN");
  const [summary, numbers, timeline, mine] = await Promise.all([
    warningSummary(discordId), latestNumbers(discordId), rankTimeline(discordId, now), myLeaves(discordId, now),
  ]);
  const hold = m.rankHolds[0];
  return {
    discordId: m.discordId, niceName: m.niceName, rankName: m.rank.displayName, status: m.status,
    activity: m.activity, activityPct: m.activityPct, notSlot: m.notSlot, joinedAt: m.joinedAt, rankSince: m.rankSince,
    score: summary.score,
    warnings: summary.active.map(warningView),
    hold: hold ? { reason: hold.reason, createdAt: hold.createdAt, expiresAt: hold.expiresAt, daysLeft: daysLeft(hold.expiresAt, now) } : null,
    timeline: {
      segments: timeline.segments.map((s) => ({ rankName: s.rankName, from: s.from, to: s.to, days: s.days, current: s.current })),
      promo: timeline.promo,
    },
    absences: {
      pending: mine.pending.map((r) => ({ id: r.id, number: r.number, fromDate: r.fromDate, toDate: r.toDate, reason: r.reason, createdAt: r.createdAt })),
      leaves: mine.leaves.map((l) => ({ fromDate: l.fromDate, toDate: l.toDate, reason: l.reason })),
    },
    numbers,
    minimums: { reports: m.rank.minReports, tickets: m.rank.minTickets },
  };
}

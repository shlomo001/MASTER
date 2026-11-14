import { prisma } from "@ng/db";
import { blacklistCheck } from "./blacklist.js";
import { activeWhere, daysLeft } from "./duration.js";
import { eligibleForPromotion } from "./promo.js";
import { isActiveWarning } from "./score.js";
import { typeLabel } from "./warnings.js";

const DAY = 86_400_000;
const days = (from: Date, now: Date) => Math.max(0, Math.floor((+now - +from) / DAY));

/**
 * בדיקת ID: כל מה שידוע על אדם, בכרטיס אחד. גם על מי שאף פעם לא היה בצוות.
 * records: רישומי התפקדויות (שיחות והדרכות). mgmt: נתוני הנהלה. רק למי שכבר מורשה לראות אותם.
 */
export async function lookupMember(discordId: string, opts: { records: boolean; mgmt: boolean }, now = new Date()) {
  const staff = await prisma.staffMember.findUnique({
    where: { discordId },
    include: {
      rank: true,
      warnings: { where: { active: true }, orderBy: { issuedAt: "desc" } },
      rankHolds: { where: activeWhere(now), take: 1 },
      leaves: { where: { toDate: { gte: now } }, orderBy: { fromDate: "asc" }, take: 1 },
    },
  });
  const [blacklist, removals, sits, talk, talksDone, records, mgmt] = await Promise.all([
    blacklistCheck(discordId, now),
    prisma.auditLog.findMany({ where: { target: discordId, action: "staff.remove" }, orderBy: { createdAt: "desc" }, take: 10 }),
    prisma.sitWatch.findMany({ where: { hiddenAt: null, OR: [{ helperId: discordId }, { takerId: discordId }] }, select: { helperId: true, takerId: true, sits: true } }),
    prisma.talkNeed.findFirst({ where: { discordId, status: "OPEN" } }),
    prisma.talkNeed.count({ where: { discordId, status: "DONE" } }),
    opts.records
      ? Promise.all([
        prisma.staffTalk.count({ where: { discordId, hiddenAt: null } }),
        prisma.training.count({ where: { hiddenAt: null, trainees: { has: discordId } } }),
      ]).then(([talks, trainings]) => ({ talks, trainings }))
      : null,
    opts.mgmt ? prisma.mgmtMember.findUnique({ where: { discordId }, include: { warnings: { where: { active: true } } } }) : null,
  ]);
  const warnings = (staff?.warnings ?? []).filter((w) => isActiveWarning(w, now));
  const leave = staff?.leaves[0];
  const hold = staff?.rankHolds[0];
  const sum = (key: "helperId" | "takerId") => sits.filter((s) => s[key] === discordId).reduce((n, s) => n + s.sits, 0);
  return {
    discordId,
    state: !staff ? "never" as const : staff.status === "REMOVED" ? "removed" as const : "staff" as const,
    staff: staff ? {
      niceName: staff.niceName, rankKey: staff.rankKey, rankName: staff.rank.displayName, status: staff.status,
      joinedAt: staff.joinedAt, rankSince: staff.rankSince, daysInTeam: days(staff.joinedAt, now), daysInRank: days(staff.rankSince, now),
      activity: staff.activity, activityPct: staff.activityPct, notSlot: staff.notSlot, notSlotReason: staff.notSlotReason,
    } : null,
    warnings: warnings.map((w) => ({ number: w.number, type: w.type, typeLabel: typeLabel(w.type), reason: w.reason, issuedAt: w.issuedAt, expiresAt: w.expiresAt })),
    leave: leave ? { fromDate: leave.fromDate, toDate: leave.toDate, current: leave.fromDate <= now } : null,
    rankHold: hold ? { number: hold.number, reason: hold.reason, expiresAt: hold.expiresAt, daysLeft: daysLeft(hold.expiresAt, now) } : null,
    blacklist: { active: blacklist.active, count: blacklist.history.length },
    removals: removals.map((r) => {
      const p = (r.payload ?? {}) as Record<string, unknown>;
      return { at: r.createdAt, by: r.actor, rank: typeof p.rank === "string" ? p.rank : null, reason: typeof p.reason === "string" ? p.reason : null };
    }),
    sits: { watched: sum("helperId"), took: sum("takerId") },
    talkNeed: talk ? { number: talk.number, serious: talk.serious, reason: talk.reason, createdAt: talk.createdAt } : null,
    talksDone,
    records,
    mgmt: mgmt ? {
      role: mgmt.topRoleName, status: mgmt.status,
      activeWarnings: mgmt.warnings.filter((w) => isActiveWarning(w, now)).length,
    } : null,
  };
}
export type MemberLookup = Awaited<ReturnType<typeof lookupMember>>;

/** "מה מחכה לך" בעמוד הסקירה: מה דורש טיפול, ומה נגמר בשבוע הקרוב */
export async function waitingSummary(now = new Date()) {
  const week = new Date(+now + 7 * DAY);
  const [talks, holds, warnings, eligible] = await Promise.all([
    prisma.talkNeed.findMany({ where: { status: "OPEN" }, select: { serious: true } }),
    prisma.rankHold.findMany({
      where: { liftedAt: null, expiresAt: { gt: now, lte: week }, staff: { status: { not: "REMOVED" } } },
      include: { staff: true }, orderBy: { expiresAt: "asc" },
    }),
    prisma.warning.findMany({
      where: { active: true, expiresAt: { gt: now, lte: week }, staff: { status: { not: "REMOVED" } } },
      include: { staff: true }, orderBy: { expiresAt: "asc" },
    }),
    eligibleForPromotion(now),
  ]);
  return {
    talks: { open: talks.length, serious: talks.filter((t) => t.serious).length },
    holdsEnding: holds.map((h) => ({ number: h.number, discordId: h.staff.discordId, niceName: h.staff.niceName, reason: h.reason, expiresAt: h.expiresAt! })),
    warningsExpiring: warnings.map((w) => ({
      number: w.number, discordId: w.staff.discordId, niceName: w.staff.niceName, type: w.type, typeLabel: typeLabel(w.type), reason: w.reason, expiresAt: w.expiresAt!,
    })),
    promoEligible: eligible.length,
  };
}
export type WaitingSummary = Awaited<ReturnType<typeof waitingSummary>>;

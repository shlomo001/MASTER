import { prisma } from "@ng/db";
import { startOfIsraelWeek } from "./dates.js";
import { promoInclude, promoStateOf } from "./promo.js";
import { getSettings } from "./settings.js";
import { currentSitWeek } from "./sits.js";

/**
 * הנתונים של בונה הרשימות: שורה לכל חבר צוות פעיל. האתר בונה מהם את הטקסט לדיסקורד.
 * current: השבוע שרץ עכשיו. last: השבוע האחרון שנסגר. rank: כל השבועות שנסגרו מאז שקיבל את הדרגה הנוכחית.
 */
export type ListPeriod = "current" | "last" | "rank";

export interface ListWork {
  reports: number;
  tickets: number;
  /** המינימום של התקופה (בכל הזמן בדרגה: סכום המינימום של כל השבועות) */
  minReports: number;
  minTickets: number;
  /** כמה שבועות נספרו, ובכמה מהם עבר את המינימום */
  weeks: number;
  passedWeeks: number;
  /** בהיעדרות באותו שבוע */
  onLeave: boolean;
}

export interface ListMember {
  discordId: string;
  niceName: string;
  rankKey: string;
  rankName: string;
  rankLevel: number;
  daysInRank: number;
  daysInTeam: number;
  notSlot: boolean;
  notSlotReason: string | null;
  onLeave: boolean;
  rankHold: boolean;
  activeWarnings: number;
  promo: { ok: true; to: string; toName: string } | { ok: false; reason: string };
  /** null: אין נתוני פעילות לתקופה */
  work: ListWork | null;
  sits: { watched: number; took: number };
}

const DAY = 86_400_000;
const days = (from: Date, now: Date) => Math.max(0, Math.floor((+now - +from) / DAY));
const passed = (w: { reports: number; tickets: number; minReports: number; minTickets: number }) =>
  w.reports >= w.minReports && w.tickets >= w.minTickets;

/** השבוע שלפני השבוע הנוכחי: האחרון שיש בו נתונים. בלי נתונים בכלל: שבוע אחורה */
async function previousWeek(current: Date) {
  const where = { weekStart: { lt: current } };
  const [a, s] = await Promise.all([
    prisma.activityWeek.findFirst({ where, orderBy: { weekStart: "desc" }, select: { weekStart: true } }),
    prisma.sitWatch.findFirst({ where: { ...where, hiddenAt: null }, orderBy: { weekStart: "desc" }, select: { weekStart: true } }),
  ]);
  const latest = [a?.weekStart, s?.weekStart].filter((d): d is Date => !!d).sort((x, y) => +y - +x)[0];
  return latest ?? new Date(+current - 7 * DAY);
}

export async function listData(period: ListPeriod, now = new Date()) {
  const current = await currentSitWeek(now);
  const weekStart = period === "current" ? current : period === "last" ? await previousWeek(current) : null;
  const [members, ranks, settings, leaves] = await Promise.all([
    prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, include: promoInclude(now), orderBy: { niceName: "asc" } }),
    prisma.rankConfig.findMany({ orderBy: { level: "desc" } }),
    getSettings(),
    prisma.leave.findMany({ where: { fromDate: { lte: now }, toDate: { gte: now } }, select: { staffId: true } }),
  ]);
  const away = new Set(leaves.map((l) => l.staffId));
  const earliest = new Date(Math.min(+now, ...members.map((m) => +m.rankSince)));
  const [weeks, sits] = await Promise.all([
    prisma.activityWeek.findMany({
      where: { staffId: { in: members.map((m) => m.id) }, weekStart: weekStart ?? { lt: current, gte: startOfIsraelWeek(earliest) } },
    }),
    prisma.sitWatch.findMany({
      where: { hiddenAt: null, ...(weekStart ? { weekStart } : { createdAt: { gte: earliest } }) },
      select: { takerId: true, helperId: true, sits: true, createdAt: true },
    }),
  ]);

  const out: ListMember[] = [];
  for (const m of members) {
    const onLeave = m.status === "ON_LEAVE" || away.has(m.id);
    const state = await promoStateOf(m, ranks, settings, now, onLeave);
    const mine = weeks.filter((w) => w.staffId === m.id);
    let work: ListWork | null = null;
    if (weekStart) {
      const w = mine[0];
      if (w) work = { reports: w.reports, tickets: w.tickets, minReports: w.minReports, minTickets: w.minTickets, weeks: 1, passedWeeks: passed(w) ? 1 : 0, onLeave: w.onLeave };
    } else {
      // בדרגה הנוכחית בלבד, ובלי שבועות של היעדרות
      const since = startOfIsraelWeek(m.rankSince);
      const counted = mine.filter((w) => w.rankKey === m.rankKey && +w.weekStart >= +since && !w.onLeave);
      if (counted.length) {
        const sum = (k: "reports" | "tickets" | "minReports" | "minTickets") => counted.reduce((n, w) => n + w[k], 0);
        work = {
          reports: sum("reports"), tickets: sum("tickets"), minReports: sum("minReports"), minTickets: sum("minTickets"),
          weeks: counted.length, passedWeeks: counted.filter(passed).length, onLeave: false,
        };
      }
    }
    const inRank = weekStart ? sits : sits.filter((s) => +s.createdAt >= +m.rankSince);
    const total = (key: "helperId" | "takerId") => inRank.filter((s) => s[key] === m.discordId).reduce((n, s) => n + s.sits, 0);
    out.push({
      discordId: m.discordId, niceName: m.niceName, rankKey: m.rankKey, rankName: m.rank.displayName, rankLevel: m.rank.level,
      daysInRank: days(m.rankSince, now), daysInTeam: days(m.joinedAt, now),
      notSlot: m.notSlot, notSlotReason: m.notSlotReason, onLeave, rankHold: m.rankHolds.length > 0,
      activeWarnings: m.warnings.filter((w) => !w.expiresAt || w.expiresAt > now).length,
      promo: state.ok ? { ok: true, to: state.to, toName: ranks.find((r) => r.key === state.to)?.displayName ?? state.to } : state,
      work,
      sits: { watched: total("helperId"), took: total("takerId") },
    });
  }
  return { period, weekStart, ranks: ranks.map((r) => ({ key: r.key, name: r.displayName, level: r.level, minDays: r.minDaysForPromo })), members: out };
}

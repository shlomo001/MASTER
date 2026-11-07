import { prisma } from "@ng/db";
import { getActivityPeriod, importBlockedByLiveRead } from "./activity.js";
import { audit } from "./audit.js";
import { startOfIsraelWeek } from "./dates.js";
import { isMgmtMember } from "./mgmt.js";
import { parseUserIds } from "./mirror.js";
import { NgError, type Actor } from "./types.js";

/**
 * התפקדות על צפייה בסיט: אדמין ומעלה (או הנהלה) לקח הלפר לצפות בסיט שהוא מנהל.
 * מי שממלא הוא תמיד הלוקח. כל צפייה נשמרת עם הדרגות של אותו יום, ונספרת בשבוע שלה.
 */

export const SIT_MAX = 100;
export const OPINION_MAX = 1000;
/** לוקח שאינו בדרגה בצוות: חבר הנהלה או הבעלים */
export const MGMT_TAKER = "mgmt";
const TAKER_MIN_RANK = "admin";
const HELPER_RANK = "helper";

export interface SitWatchInput {
  /** Discord ID של ההלפר (גם תיוג) */
  helper: string;
  sits: number;
  opinion: string;
}

/** השבוע הנוכחי: מאיפוס לאיפוס כשהטבלאות נקראות אוטומטית, אחרת מיום ראשון */
export async function currentSitWeek(now = new Date()) {
  const period = (await importBlockedByLiveRead()) ? await getActivityPeriod() : null;
  return period ? new Date(period.weekStart) : startOfIsraelWeek(now);
}

/** הדרגה של מי שלוקח, או null אם אינו רשאי. owner: הבעלים של המערכת (נבדק בבוט, לפי OWNER_IDS) */
export async function sitTakerRank(discordId: string, owner = false): Promise<string | null> {
  const [member, min] = await Promise.all([
    prisma.staffMember.findUnique({ where: { discordId }, include: { rank: true } }),
    prisma.rankConfig.findUnique({ where: { key: TAKER_MIN_RANK } }),
  ]);
  if (member && member.status !== "REMOVED" && min && member.rank.level >= min.level) return member.rankKey;
  if (owner || (await isMgmtMember(discordId))) return MGMT_TAKER;
  return null;
}

export async function addSitWatch(actor: Actor, input: SitWatchInput, opts: { owner?: boolean; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const takerRank = await sitTakerRank(actor.id, opts.owner);
  if (!takerRank) throw new NgError("רק אדמין, אדמין ראשי או חבר הנהלה מתפקדים על צפייה בסיט", "FORBIDDEN");
  const ids = parseUserIds(input.helper);
  if (ids.length !== 1) throw new NgError("צריך Discord ID אחד של ההלפר");
  const helperId = ids[0]!;
  if (helperId === actor.id) throw new NgError("אי אפשר להתפקד על עצמך");
  const helper = await prisma.staffMember.findUnique({ where: { discordId: helperId } });
  if (!helper || helper.status === "REMOVED") throw new NgError(`<@${helperId}> לא חבר צוות`, "NOT_FOUND");
  if (helper.rankKey !== HELPER_RANK) throw new NgError(`<@${helperId}> לא הלפר. מתפקדים רק על לקיחת הלפר`);
  if (!Number.isInteger(input.sits) || input.sits < 1 || input.sits > SIT_MAX) {
    throw new NgError(`כמות סיטים צריכה להיות מספר שלם בין 1 ל-${SIT_MAX}`);
  }
  const opinion = input.opinion.trim();
  if (!opinion) throw new NgError("צריך לכתוב חוות דעת. אין? לכתוב xxx");
  if (opinion.length > OPINION_MAX) throw new NgError(`חוות הדעת ארוכה מדי (עד ${OPINION_MAX} תווים)`);
  const weekStart = await currentSitWeek(now);
  return prisma.$transaction(async (tx) => {
    const watch = await tx.sitWatch.create({
      data: { takerId: actor.id, takerRank, helperId, helperRank: helper.rankKey, sits: input.sits, opinion, weekStart, createdAt: now },
    });
    // חוות הדעת לא נכנסת ליומן: היא גלויה רק בעמודי הצפיות
    await audit(actor, "sit.add", helperId, { number: watch.number, sits: watch.sits }, tx);
    return watch;
  });
}

export interface SitHelperRow { discordId: string; sits: number; watches: number }
export interface SitTakerRow extends SitHelperRow { helpers: number }
export interface SitTakerGroup { rankKey: string; rows: SitTakerRow[] }

const bySits = (a: SitHelperRow, b: SitHelperRow) => b.sits - a.sits || b.watches - a.watches || a.discordId.localeCompare(b.discordId);

/**
 * סיכום שבוע: כמה כל הלפר צפה, וכמה כל לוקח לקח, ברשימה נפרדת לכל דרגה (לפי הדרגה של אותו שבוע).
 * הלפרים ואדמינים פעילים שלא עשו כלום מופיעים עם 0, כדי לראות מי עשה מעט.
 */
export async function sitWeek(weekStart: Date) {
  const [rows, ranks, staff] = await Promise.all([
    prisma.sitWatch.findMany({ where: { weekStart, hiddenAt: null } }),
    prisma.rankConfig.findMany({ orderBy: { level: "desc" } }),
    prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, include: { rank: true } }),
  ]);
  const minLevel = ranks.find((r) => r.key === TAKER_MIN_RANK)?.level ?? Infinity;

  const helpers = new Map<string, SitHelperRow>();
  const takers = new Map<string, Map<string, SitTakerRow & { seen: Set<string> }>>();
  for (const r of rows) {
    const h = helpers.get(r.helperId) ?? { discordId: r.helperId, sits: 0, watches: 0 };
    h.sits += r.sits; h.watches++;
    helpers.set(r.helperId, h);
    const group = takers.get(r.takerRank) ?? new Map();
    const t = group.get(r.takerId) ?? { discordId: r.takerId, sits: 0, watches: 0, helpers: 0, seen: new Set<string>() };
    t.sits += r.sits; t.watches++; t.seen.add(r.helperId); t.helpers = t.seen.size;
    group.set(r.takerId, t);
    takers.set(r.takerRank, group);
  }

  const tookThisWeek = new Set(rows.map((r) => r.takerId));
  for (const m of staff) {
    if (m.rankKey === HELPER_RANK && !helpers.has(m.discordId)) helpers.set(m.discordId, { discordId: m.discordId, sits: 0, watches: 0 });
    if (m.rank.level >= minLevel && !tookThisWeek.has(m.discordId)) {
      const group = takers.get(m.rankKey) ?? new Map();
      group.set(m.discordId, { discordId: m.discordId, sits: 0, watches: 0, helpers: 0, seen: new Set() });
      takers.set(m.rankKey, group);
    }
  }

  const order = [...ranks.filter((r) => r.level >= minLevel).map((r) => r.key), MGMT_TAKER];
  return {
    weekStart,
    helpers: [...helpers.values()].sort(bySits),
    takers: order.filter((k) => takers.has(k)).map((rankKey): SitTakerGroup => ({
      rankKey,
      rows: [...takers.get(rankKey)!.values()].map(({ seen: _seen, ...row }) => row).sort(bySits),
    })),
  };
}

/** השבועות שיש בהם צפיות, מהחדש לישן, תמיד יחד עם השבוע הנוכחי */
export async function sitWeeks(now = new Date()) {
  const [current, rows] = await Promise.all([
    currentSitWeek(now),
    prisma.sitWatch.findMany({ where: { hiddenAt: null }, distinct: ["weekStart"], select: { weekStart: true }, orderBy: { weekStart: "desc" }, take: 52 }),
  ]);
  const all = new Map([current, ...rows.map((r) => r.weekStart)].map((d) => [+d, d]));
  return [...all.values()].sort((a, b) => +b - +a);
}

export const listSitWatches = (filter: { weekStart?: Date; helperId?: string; takerId?: string }, limit = 200) =>
  prisma.sitWatch.findMany({ where: { ...filter, hiddenAt: null }, orderBy: { createdAt: "desc" }, take: limit });

/** לכל שבוע: כמה סיטים צפה (כהלפר) וכמה לקח (כלוקח). מהישן לחדש */
export async function memberSitHistory(discordId: string, limit = 12) {
  const rows = await prisma.sitWatch.findMany({
    where: { hiddenAt: null, OR: [{ helperId: discordId }, { takerId: discordId }] },
    select: { weekStart: true, helperId: true, takerId: true, sits: true },
  });
  const weeks = new Map<number, { weekStart: Date; watched: number; took: number }>();
  for (const r of rows) {
    const w = weeks.get(+r.weekStart) ?? { weekStart: r.weekStart, watched: 0, took: 0 };
    if (r.helperId === discordId) w.watched += r.sits;
    if (r.takerId === discordId) w.took += r.sits;
    weeks.set(+r.weekStart, w);
  }
  return [...weeks.values()].sort((a, b) => +a.weekStart - +b.weekStart).slice(-limit);
}

/**
 * מסיר רישום מהאתר ומהספירה. הרשומה נשמרת במסד. פעם שנייה לא משנה כלום.
 * בדיסקורד לא נוגעים: מחיקת ההודעה שם נעשית ידנית בלבד.
 */
export async function hideSitWatch(actor: Actor, id: string) {
  const watch = await prisma.sitWatch.findUnique({ where: { id } });
  if (!watch) throw new NgError("ההתפקדות לא נמצאה", "NOT_FOUND");
  if (watch.hiddenAt) return;
  await prisma.$transaction(async (tx) => {
    await tx.sitWatch.update({ where: { id }, data: { hiddenAt: new Date(), hiddenBy: actor.id } });
    await audit(actor, "sit.hide", watch.helperId, { number: watch.number }, tx);
  });
}

/** אחרי שההתפקדות נשלחה לערוץ */
export const setSitMessage = (id: string, messageId: string) => prisma.sitWatch.update({ where: { id }, data: { messageId } });

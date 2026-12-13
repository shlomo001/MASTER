import { prisma, type Activity, type LeaderboardKind } from "@ng/db";
import { audit } from "./audit.js";
import { startOfIsraelWeek } from "./dates.js";
import type { LeaderboardRow } from "./leaderboard.js";
import { notifyOnce } from "./notifications.js";
import { getSettings, type Settings } from "./settings.js";
import type { Actor } from "./types.js";

const DAY = 86_400_000;
/** שתי טבלאות שההפרש ביניהן גדול מזה כנראה משבועות שונים */
const MAX_GAP_MS = 4 * DAY;

export interface ActivityPart {
  label: "R" | "טיקטים";
  value: number;
  min: number;
  /** 0-100, עד 100 (עודף לא מפצה על מדד אחר) */
  pct: number;
}

export interface ActivityResult {
  pct: number;
  status: Activity;
  parts: ActivityPart[];
}

/** אחוז לכל מדד שיש לו מינימום (עד 100%). */
export function activityParts(min: { minReports: number; minTickets: number }, values: { reports: number; tickets: number }): ActivityPart[] {
  const parts: ActivityPart[] = [];
  const add = (label: ActivityPart["label"], value: number, m: number) => {
    if (m > 0) parts.push({ label, value, min: m, pct: Math.min(100, Math.floor((value / m) * 100)) });
  };
  add("R", values.reports, min.minReports);
  add("טיקטים", values.tickets, min.minTickets);
  return parts;
}

/** אחוז לכל מדד (עד 100%), ממוצע של המדדים שיש להם מינימום, וסטטוס לפי הספים. */
export function computeActivity(
  min: { minReports: number; minTickets: number },
  values: { reports: number; tickets: number },
  thresholds: Settings["activityThresholds"],
): ActivityResult {
  const parts = activityParts(min, values);
  const pct = parts.length ? Math.floor(parts.reduce((s, p) => s + p.pct, 0) / parts.length) : 100;
  const status: Activity = pct >= thresholds.active ? "ACTIVE" : pct >= thresholds.partial ? "PARTIAL" : "INACTIVE";
  return { pct, status, parts };
}

/** שומר טבלה שנקלטה. אותה הודעה פעמיים: מחזיר את מה שכבר נשמר. */
export async function saveSnapshot(
  actor: Actor,
  kind: LeaderboardKind,
  rows: LeaderboardRow[],
  sourceUpdatedAt: Date,
  messageId: string,
) {
  const existing = await prisma.activitySnapshot.findUnique({ where: { messageId } });
  if (existing) return { snapshot: existing, duplicate: true };
  const snapshot = await prisma.activitySnapshot.create({
    data: {
      kind, sourceUpdatedAt, messageId, receivedBy: actor.id,
      entries: { create: rows.map((r) => ({ discordId: r.discordId, place: r.place, reports: r.reports, questions: r.questions, tickets: r.tickets })) },
    },
  });
  await audit(actor, "activity.snapshot", messageId, { kind, rows: rows.length, sourceUpdatedAt });
  return { snapshot, duplicate: false };
}

/** מתחת לזה אי אפשר לדעת אם זה איפוס, למשל כשכמעט אין עדיין נתונים */
const MIN_PEOPLE_FOR_RESET = 3;

type LiveRow = Pick<LeaderboardRow, "discordId" | "reports" | "questions" | "tickets">;
const liveValue = (kind: LeaderboardKind, r: LiveRow | undefined) =>
  kind === "REPORTS" ? (r?.reports ?? 0) + (r?.questions ?? 0) : r?.tickets ?? 0;

/**
 * הטבלאות מתאפסות ידנית, בלי שעה קבועה. בין איפוסים המספרים רק עולים,
 * ולכן אם אצל רוב האנשים המספר ירד בבת אחת, זה איפוס. תיקון של אדם אחד לא נחשב.
 */
export function looksLikeReset(kind: LeaderboardKind, prev: LiveRow[], next: LiveRow[]): boolean {
  const now = new Map(next.map((r) => [r.discordId, r]));
  const had = prev.filter((r) => liveValue(kind, r) > 0);
  if (had.length < MIN_PEOPLE_FOR_RESET) return false;
  const down = had.filter((r) => liveValue(kind, now.get(r.discordId)) < liveValue(kind, r));
  return down.length * 2 >= had.length;
}

/**
 * התאריך שמזהה תקופה בהיסטוריה. איפוס סביב שבת בלילה מקבל את יום ראשון, כמו השבועות הקיימים.
 * איפוס באמצע השבוע, או שני איפוסים באותו שבוע, נשאר עם התאריך המדויק שלו.
 */
export function periodLabel(resetAt: Date, currentWeekStart: Date): Date {
  const sunday = startOfIsraelWeek(new Date(+resetAt + DAY));
  const near = Math.abs(+resetAt - +sunday) <= DAY;
  return near && +sunday !== +currentWeekStart ? sunday : resetAt;
}

/** התקופה הפעילה בקריאה האוטומטית. pending: טבלה אחת התאפסה, ומחכים לשנייה */
export interface ActivityPeriod {
  /** מתי התחילה (האיפוס) */
  start: string;
  /** המפתח שלה ב-ActivityWeek */
  weekStart: string;
  pending: { kind: LeaderboardKind; at: string; alerted?: boolean } | null;
}

const PERIOD_KEY = "activityPeriod";

export async function getActivityPeriod(): Promise<ActivityPeriod | null> {
  const row = await prisma.setting.findUnique({ where: { key: PERIOD_KEY } });
  return (row?.value as unknown as ActivityPeriod | undefined) ?? null;
}

export async function saveActivityPeriod(period: ActivityPeriod) {
  const value = period as unknown as object;
  await prisma.setting.upsert({ where: { key: PERIOD_KEY }, create: { key: PERIOD_KEY, value }, update: { value } });
}

/** הטבלה האחרונה שנקראה אוטומטית (במזהה שלה יש נקודתיים: הודעה ותקופה) */
export function latestLiveTable(kind: LeaderboardKind) {
  return prisma.activitySnapshot.findFirst({
    where: { kind, messageId: { contains: ":" } }, orderBy: { sourceUpdatedAt: "desc" }, include: { entries: true },
  });
}

/** שורה לכל הודעה בכל תקופה. אם הזמן לא השתנה לא נכתב כלום. לא נמחקת אף רשומה */
async function saveLiveSnapshot(actor: Actor, kind: LeaderboardKind, rows: LeaderboardRow[], sourceUpdatedAt: Date, messageId: string, periodStart: string) {
  const key = `${messageId}:${periodStart}`;
  const existing = await prisma.activitySnapshot.findUnique({ where: { messageId: key }, include: { entries: true } });
  if (existing && +existing.sourceUpdatedAt === +sourceUpdatedAt) return false;
  await prisma.$transaction(async (tx) => {
    const snap = existing
      ? await tx.activitySnapshot.update({ where: { id: existing.id }, data: { sourceUpdatedAt } })
      : await tx.activitySnapshot.create({ data: { kind, sourceUpdatedAt, messageId: key, receivedBy: actor.id } });
    const known = new Map((existing?.entries ?? []).map((e) => [e.discordId, e.id]));
    for (const r of rows) {
      const data = { place: r.place, reports: r.reports, questions: r.questions, tickets: r.tickets };
      const id = known.get(r.discordId);
      if (id) await tx.activityEntry.update({ where: { id }, data });
      else await tx.activityEntry.create({ data: { ...data, snapshotId: snap.id, discordId: r.discordId } });
    }
  });
  return true;
}

export interface LiveTable {
  kind: LeaderboardKind;
  rows: LeaderboardRow[];
  updatedAt: Date;
  messageId: string;
  /** ההודעה הקודמת, אם הבוט פתח חדשה. היא קפואה, ולכן יש בה המספרים הסופיים של התקופה */
  final?: { rows: LeaderboardRow[]; updatedAt: Date; messageId: string };
}

/**
 * קריאה של טבלה אחת: שמירה, זיהוי איפוס וסגירת התקופה.
 * טבלה אחת התאפסה: המספרים קופאים. שתיהן התאפסו: התקופה הישנה נסגרת לפי התוצאה שלה, וחדשה מתחילה.
 */
export async function recordLiveTable(actor: Actor, t: LiveTable) {
  let period = await getActivityPeriod();
  if (!period) {
    const start = startOfIsraelWeek(t.updatedAt).toISOString();
    period = { start, weekStart: start, pending: null };
    await saveActivityPeriod(period);
  }
  const prev = await latestLiveTable(t.kind);
  const pendingMine = period.pending?.kind === t.kind;
  const reset = !!prev && !pendingMine && looksLikeReset(t.kind, prev.entries.map((e) => ({ ...e, reports: e.reports ?? undefined, questions: e.questions ?? undefined, tickets: e.tickets ?? undefined })), t.rows);

  if (reset && t.final && !period.pending) {
    await saveLiveSnapshot(actor, t.kind, t.final.rows, t.final.updatedAt, t.final.messageId, period.start);
    await evaluateActivity(actor, { update: true, keepStatus: true, period: { weekStart: new Date(period.weekStart), start: new Date(period.start) } });
  }

  // המספרים של אחרי האיפוס כבר שייכים לתקופה החדשה
  const iso = t.updatedAt.toISOString();
  const periodKey = reset ? period.pending?.at ?? iso : pendingMine ? period.pending!.at : period.start;
  const changed = await saveLiveSnapshot(actor, t.kind, t.rows, t.updatedAt, t.messageId, periodKey);

  let closed = false;
  if (reset && period.pending) {
    const start = new Date(period.pending.at);
    await closeActivityWeek(new Date(period.weekStart));
    await saveActivityPeriod({ start: start.toISOString(), weekStart: periodLabel(start, new Date(period.weekStart)).toISOString(), pending: null });
    closed = true;
  } else if (reset) {
    await saveActivityPeriod({ ...period, pending: { kind: t.kind, at: iso } });
  }
  return { changed, reset, closed };
}

/** הסטטוס של כל חבר צוות נקבע לפי התוצאה של התקופה שנסגרה. פעם אחת לכל תקופה. */
export async function closeActivityWeek(weekStart: Date) {
  if (!(await notifyOnce(`activity-close:${weekStart.toISOString()}`))) return false;
  const rows = await prisma.activityWeek.findMany({ where: { weekStart, staff: { status: { not: "REMOVED" } } } });
  for (const w of rows) await prisma.staffMember.update({ where: { id: w.staffId }, data: { activity: w.status } });
  return true;
}

/** כשהקריאה האוטומטית כותבת, העברה ידנית של טבלה הייתה מערבבת שבועות קלנדריים עם תקופות. */
export async function importBlockedByLiveRead() {
  const { activitySource } = await getSettings();
  return activitySource.enabled && !activitySource.dryRun;
}

export interface MemberActivity extends ActivityResult {
  discordId: string;
  niceName: string;
  rankName: string;
  /** היה בהיעדרות בשבוע של הטבלאות: נחשב פעיל בלי חישוב */
  onLeave?: boolean;
  reports: number;
  questions: number;
  tickets: number;
}

export interface Evaluation {
  /** null כשאי אפשר לחשב (חסרה טבלה / שבועות שונים) */
  error: string | null;
  results: MemberActivity[];
  /** מוחרגים: לא סלוט / בהיעדרות */
  skipped: { discordId: string; niceName: string; why: string }[];
  reportsAt?: Date;
  ticketsAt?: Date;
}

/**
 * מחשב פעילות מהטבלאות האחרונות. update=true מעדכן את הפעילות של כל חבר צוות.
 * keepStatus: הקריאה האוטומטית. מעדכנת אחוזים והיסטוריה בלי לשנות סטטוס ובלי לרשום ביומן.
 * period: מאיפוס לאיפוס, במקום 7 הימים האחרונים.
 */
export async function evaluateActivity(
  actor: Actor,
  opts: { update: boolean; keepStatus?: boolean; period?: { weekStart: Date; start: Date } },
): Promise<Evaluation> {
  const latest = (kind: LeaderboardKind) =>
    prisma.activitySnapshot.findFirst({ where: { kind }, orderBy: { sourceUpdatedAt: "desc" }, include: { entries: true } });
  const [rep, tic] = await Promise.all([latest("REPORTS"), latest("TICKETS")]);
  const empty: Evaluation = { error: null, results: [], skipped: [] };
  if (!rep || !tic) {
    return { ...empty, error: `חסרה טבלת ${!rep ? "רפורטים" : "טיקטים"}. צריך להעביר את שתיהן.` };
  }
  if (Math.abs(+rep.sourceUpdatedAt - +tic.sourceUpdatedAt) > MAX_GAP_MS) {
    return { ...empty, reportsAt: rep.sourceUpdatedAt, ticketsAt: tic.sourceUpdatedAt,
      error: "טבלת הרפורטים וטבלת הטיקטים משבועות שונים (הפרש של יותר מ-4 ימים). צריך להעביר את שתיהן מאותו שבוע." };
  }

  const r = new Map(rep.entries.map((e) => [e.discordId, e]));
  const t = new Map(tic.entries.map((e) => [e.discordId, e]));
  const { activityThresholds } = await getSettings();
  const staff = await prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, include: { rank: true } });
  const now = new Date();
  // השבוע של הטבלאות: 7 הימים שלפני העדכון המאוחר מבין השתיים
  const weekEnd = new Date(Math.max(+rep.sourceUpdatedAt, +tic.sourceUpdatedAt));
  const weekStart = opts.period?.start ?? new Date(+weekEnd - 7 * DAY);
  // השבוע בהיסטוריה: ראשון 00:00 של השבוע שבו עודכנה הטבלה האחרונה
  const week = opts.period?.weekStart ?? startOfIsraelWeek(weekEnd);
  const out: Evaluation = { error: null, results: [], skipped: [], reportsAt: rep.sourceUpdatedAt, ticketsAt: tic.sourceUpdatedAt };
  // שאילתה אחת לכולם: מי היה בהיעדרות בשבוע הטבלאות
  const onLeave = new Set((await prisma.leave.findMany({
    where: { fromDate: { lte: weekEnd }, toDate: { gte: weekStart } }, select: { staffId: true },
  })).map((l) => l.staffId));

  for (const m of staff) {
    if (m.notSlot) { out.skipped.push({ discordId: m.discordId, niceName: m.niceName, why: `לא סלוט${m.notSlotReason ? ` (${m.notSlotReason})` : ""}` }); continue; }
    if (!m.rank.minReports && !m.rank.minTickets) { out.skipped.push({ discordId: m.discordId, niceName: m.niceName, why: `לא הוגדר מינימום ל${m.rank.displayName}` }); continue; }
    const reports = r.get(m.discordId)?.reports ?? 0;
    const questions = r.get(m.discordId)?.questions ?? 0;
    const tickets = t.get(m.discordId)?.tickets ?? 0;
    const base = { discordId: m.discordId, niceName: m.niceName, rankName: m.rank.displayName, reports, questions, tickets };
    if (onLeave.has(m.id)) {
      // יום היעדרות אחד בשבוע = כל השבוע פעיל, בלי חישוב (המספרים מוצגים לידיעה)
      out.results.push({ ...base, onLeave: true, pct: 100, status: "ACTIVE", parts: computeActivity(m.rank, { reports, tickets }, activityThresholds).parts });
      if (opts.update) {
        await prisma.staffMember.update({ where: { id: m.id }, data: { ...(opts.keepStatus ? {} : { activity: "ACTIVE" as const }), activityPct: null, activityUpdatedAt: now } });
        await recordWeek(m, week, { status: "ACTIVE", pct: null, onLeave: true, reports, questions, tickets });
      }
      continue;
    }
    const res = computeActivity(m.rank, { reports, tickets }, activityThresholds);
    out.results.push({ ...base, ...res });
    if (opts.update) {
      await prisma.staffMember.update({ where: { id: m.id }, data: { ...(opts.keepStatus ? {} : { activity: res.status }), activityPct: res.pct, activityUpdatedAt: now } });
      await recordWeek(m, week, { status: res.status, pct: res.pct, onLeave: false, reports, questions, tickets });
    }
  }
  out.results.sort((a, b) => a.pct - b.pct);
  if (opts.update && !opts.keepStatus) {
    await audit(actor, "activity.evaluate", undefined, { members: out.results.length, reports: rep.messageId, tickets: tic.messageId });
  }
  return out;
}

/** מי שלא עבר את המינימום (מתחת ל-100%), מהנמוך לגבוה. */
export async function missingMinimum(actor: Actor) {
  const ev = await evaluateActivity(actor, { update: false });
  return { ...ev, results: ev.results.filter((x) => x.pct < 100) };
}

/** הנתונים האחרונים של אדם אחד (להצגה בפרופיל). */
export async function latestNumbers(discordId: string) {
  const [rep, tic] = await Promise.all(
    (["REPORTS", "TICKETS"] as const).map((kind) =>
      prisma.activityEntry.findFirst({
        where: { discordId, snapshot: { kind } },
        orderBy: { snapshot: { sourceUpdatedAt: "desc" } },
        include: { snapshot: true },
      })),
  );
  return { reports: rep?.reports ?? null, questions: rep?.questions ?? null, tickets: tic?.tickets ?? null };
}

// ---------- היסטוריה שבועית ----------

type WeekValues = { status: Activity; pct: number | null; onLeave: boolean; reports: number; questions: number; tickets: number };

/** שומר את תוצאת השבוע. העברה נוספת באותו שבוע מעדכנת את אותה שורה, כך שהטבלה האחרונה קובעת. */
async function recordWeek(
  m: { id: string; rankKey: string; rank: { minReports: number; minTickets: number } },
  weekStart: Date,
  v: WeekValues,
) {
  const data = { ...v, rankKey: m.rankKey, minReports: m.rank.minReports, minTickets: m.rank.minTickets };
  await prisma.activityWeek.upsert({
    where: { staffId_weekStart: { staffId: m.id, weekStart } },
    create: { staffId: m.id, weekStart, ...data },
    update: data,
  });
}

/** השבועות האחרונים של אדם, מהישן לחדש. */
export async function weekHistory(discordId: string, limit = 12) {
  const weeks = await prisma.activityWeek.findMany({
    where: { staff: { discordId } },
    orderBy: { weekStart: "desc" },
    take: limit,
  });
  return weeks.reverse().map(({ weekStart, rankKey, status, pct, onLeave, reports, questions, tickets, minReports, minTickets }) =>
    ({ weekStart, rankKey, status, pct, onLeave, reports, questions, tickets, minReports, minTickets }));
}

/** השבועות שנשמרו בהיסטוריה, מהחדש לישן (לבחירת שבוע בעמוד הפעילות). */
export async function activityWeekList(limit = 52): Promise<Date[]> {
  const rows = await prisma.activityWeek.groupBy({ by: ["weekStart"], orderBy: { weekStart: "desc" }, take: limit });
  return rows.map((r) => r.weekStart);
}

/**
 * הפעילות של שבוע שנשמר, באותה צורה של evaluateActivity. מהנתונים השמורים בלבד:
 * הדרגה והמינימום של אותו שבוע, גם אם מאז השתנו. כולל מי שהוסר מאז מהצוות.
 */
export async function savedWeekActivity(weekStart: Date): Promise<Evaluation> {
  const [rows, ranks] = await Promise.all([
    prisma.activityWeek.findMany({ where: { weekStart }, include: { staff: true } }),
    prisma.rankConfig.findMany({ select: { key: true, displayName: true } }),
  ]);
  const rankName = new Map(ranks.map((r) => [r.key, r.displayName]));
  const results: MemberActivity[] = rows.map((w) => {
    const parts = activityParts(w, w);
    return {
      discordId: w.staff.discordId, niceName: w.staff.niceName, rankName: rankName.get(w.rankKey) ?? w.rankKey,
      onLeave: w.onLeave || undefined, pct: w.pct ?? 100, status: w.status, parts,
      reports: w.reports, questions: w.questions, tickets: w.tickets,
    };
  });
  results.sort((a, b) => a.pct - b.pct);
  return { error: rows.length ? null : "אין נתונים שמורים לשבוע הזה.", results, skipped: [] };
}

export interface StreakMember {
  discordId: string;
  niceName: string;
  rankName: string;
  /** האחוז בכל אחד מהשבועות, מהישן לחדש */
  weeks: { weekStart: Date; pct: number }[];
}

/**
 * מי שהיה מתחת ל-100% בכל אחד מ-`weeks` השבועות שמסתיימים ב-closedWeekStart (כולל).
 * שבוע בהיעדרות, או שבוע בלי שורה, שובר את הרצף.
 */
export async function checkActivityStreaks(closedWeekStart: Date, weeks: number): Promise<StreakMember[]> {
  if (weeks < 1) return [];
  const starts = Array.from({ length: weeks }, (_, i) => startOfIsraelWeek(new Date(+closedWeekStart - i * 7 * DAY + 12 * 3_600_000)));
  const rows = await prisma.activityWeek.findMany({
    where: { weekStart: { in: starts } },
    include: { staff: { include: { rank: true } } },
  });
  const byStaff = new Map<string, typeof rows>();
  for (const r of rows) byStaff.set(r.staffId, [...(byStaff.get(r.staffId) ?? []), r]);
  const out: StreakMember[] = [];
  for (const list of byStaff.values()) {
    const s = list[0]!.staff;
    if (s.status === "REMOVED" || s.notSlot) continue;
    if (list.length !== weeks) continue;
    if (!list.every((w) => !w.onLeave && w.pct !== null && w.pct < 100)) continue;
    out.push({
      discordId: s.discordId, niceName: s.niceName, rankName: s.rank.displayName,
      weeks: list.sort((a, b) => +a.weekStart - +b.weekStart).map((w) => ({ weekStart: w.weekStart, pct: w.pct! })),
    });
  }
  return out.sort((a, b) => a.niceName.localeCompare(b.niceName));
}

export interface PromoActivityCheck {
  ok: boolean;
  /** כמה שבועות נבדקו */
  required: number;
  /** השבועות שבהם לא היה פעיל */
  inactiveWeeks: { weekStart: Date; status: Activity; pct: number | null }[];
  /** תיאור קצר להתראה */
  text: string;
}

/**
 * האם היה פעיל ב-N השבועות האחרונים (promoActiveWeeks). היעדרות נחשבת פעיל.
 * בלי היסטוריה עדיין: לפי הפעילות הנוכחית.
 */
export async function promotionActivityCheck(discordId: string): Promise<PromoActivityCheck> {
  const { promoActiveWeeks } = await getSettings();
  const required = promoActiveWeeks;
  if (!required) return { ok: true, required, inactiveWeeks: [], text: "" };
  const m = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!m) return { ok: true, required, inactiveWeeks: [], text: "" };
  // התקופה שרצה עכשיו עוד לא נגמרה, ואחרי איפוס כולם בה נמוכים. לכן רק תקופות סגורות
  const { activitySource } = await getSettings();
  const running = activitySource.enabled && !activitySource.dryRun ? await getActivityPeriod() : null;
  const weeks = await prisma.activityWeek.findMany({
    where: { staffId: m.id, ...(running ? { weekStart: { lt: new Date(running.weekStart) } } : {}) },
    orderBy: { weekStart: "desc" }, take: required,
  });
  if (!weeks.length) {
    const ok = m.activity === "ACTIVE";
    return { ok, required, inactiveWeeks: [], text: ok ? "" : `לפי הפעילות הנוכחית הוא ${ACTIVITY_HE[m.activity]}${m.activityPct !== null ? ` (${m.activityPct}%)` : ""}` };
  }
  const inactiveWeeks = weeks.filter((w) => w.status !== "ACTIVE").map((w) => ({ weekStart: w.weekStart, status: w.status, pct: w.pct }));
  const label = (d: Date) => `${d.getUTCDate()}.${d.getUTCMonth() + 1}`;
  return {
    ok: inactiveWeeks.length === 0,
    required,
    inactiveWeeks,
    text: inactiveWeeks.map((w) => `שבוע ${label(new Date(+w.weekStart + 12 * 3_600_000))}: ${ACTIVITY_HE[w.status]}${w.pct !== null ? ` (${w.pct}%)` : ""}`).join(" · "),
  };
}

const ACTIVITY_HE = { ACTIVE: "פעיל", PARTIAL: "פעיל חלקית", INACTIVE: "לא פעיל" } as const;

import { prisma, type Activity, type LeaderboardKind } from "@ng/db";
import { audit } from "./audit.js";
import { leaveOverlapping } from "./leave.js";
import type { LeaderboardRow } from "./leaderboard.js";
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

/** אחוז לכל מדד (עד 100%), ממוצע של המדדים שיש להם מינימום, וסטטוס לפי הספים. */
export function computeActivity(
  min: { minReports: number; minTickets: number },
  values: { reports: number; tickets: number },
  thresholds: Settings["activityThresholds"],
): ActivityResult {
  const parts: ActivityPart[] = [];
  const add = (label: ActivityPart["label"], value: number, m: number) => {
    if (m > 0) parts.push({ label, value, min: m, pct: Math.min(100, Math.floor((value / m) * 100)) });
  };
  add("R", values.reports, min.minReports);
  add("טיקטים", values.tickets, min.minTickets);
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

/** מחשב פעילות מהטבלאות האחרונות. update=true מעדכן את הפעילות של כל חבר צוות. */
export async function evaluateActivity(actor: Actor, opts: { update: boolean }): Promise<Evaluation> {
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
  const weekStart = new Date(+weekEnd - 7 * DAY);
  const out: Evaluation = { error: null, results: [], skipped: [], reportsAt: rep.sourceUpdatedAt, ticketsAt: tic.sourceUpdatedAt };

  for (const m of staff) {
    if (m.notSlot) { out.skipped.push({ discordId: m.discordId, niceName: m.niceName, why: `לא סלוט${m.notSlotReason ? ` (${m.notSlotReason})` : ""}` }); continue; }
    if (!m.rank.minReports && !m.rank.minTickets) { out.skipped.push({ discordId: m.discordId, niceName: m.niceName, why: `לא הוגדר מינימום ל${m.rank.displayName}` }); continue; }
    const reports = r.get(m.discordId)?.reports ?? 0;
    const questions = r.get(m.discordId)?.questions ?? 0;
    const tickets = t.get(m.discordId)?.tickets ?? 0;
    const base = { discordId: m.discordId, niceName: m.niceName, rankName: m.rank.displayName, reports, questions, tickets };
    if (await leaveOverlapping(m.id, weekStart, weekEnd)) {
      // יום היעדרות אחד בשבוע = כל השבוע פעיל, בלי חישוב (המספרים מוצגים לידיעה)
      out.results.push({ ...base, onLeave: true, pct: 100, status: "ACTIVE", parts: computeActivity(m.rank, { reports, tickets }, activityThresholds).parts });
      if (opts.update) {
        await prisma.staffMember.update({ where: { id: m.id }, data: { activity: "ACTIVE", activityPct: null, activityUpdatedAt: now } });
      }
      continue;
    }
    const res = computeActivity(m.rank, { reports, tickets }, activityThresholds);
    out.results.push({ ...base, ...res });
    if (opts.update) {
      await prisma.staffMember.update({ where: { id: m.id }, data: { activity: res.status, activityPct: res.pct, activityUpdatedAt: now } });
    }
  }
  out.results.sort((a, b) => a.pct - b.pct);
  if (opts.update) {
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

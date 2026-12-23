import { prisma, type Prisma, type TalkRoundMode } from "@ng/db";
import { audit } from "./audit.js";
import { NgError, type Actor } from "./types.js";

export * from "./talkLimits.js";

/**
 * שיחות אישיות לצוות: סבב שיחות, מי מדבר עם מי, ומי עוד לא עבר שיחה.
 * השיחות עצמן הן התפקדויות שיחה רגילות (StaffTalk) עם roundId, כך שהן מופיעות גם בעמוד ההתפקדויות ובשרת השני.
 *
 * שיטות חלוקה:
 * - RANKS: כל קבוצה מקבלת דרגות ואחראים. שיוך ידני (TalkAssignment) גובר לאותו אדם.
 * - MANUAL: רק מי ששויך ידנית נכלל בסבב.
 * - GENERAL: כל הצוות, וכל ההנהלה רואה את כולם.
 * מי שמנהל סבבים (הבעלים או talksManager) רואה הכול. מראיין רואה רק את מי ששויך אליו.
 */

/** המדריך לשיחה נשמר עם המדריכים של ההדרכות, במפתח הזה במקום דרגה */
export const TALK_GUIDE_KEY = "personal_talk";

export const ROUND_TITLE_MAX = 120;
export const ROUND_ROOM_MAX = 80;
export const ROUND_GROUPS_MAX = 10;
export const ROUND_INTERVIEWERS_MAX = 10;
export const ROUND_ASSIGNMENTS_MAX = 300;

export interface RoundGroupInput { name: string; rankKeys: string[]; interviewerIds: string[]; room: string }
/** שיוך ידני: אחראי אחד, ואפשר גם אחראי שני מההנהלה. שניהם רואים את חבר הצוות ויכולים לרשום איתו את השיחה */
export interface RoundAssignmentInput { staffDiscordId: string; interviewerId: string; secondInterviewerId?: string | null }

/** האחראים של שיוך ידני, בלי כפילות */
export const assignmentInterviewers = (a: { interviewerId: string; secondInterviewerId?: string | null }) =>
  a.secondInterviewerId && a.secondInterviewerId !== a.interviewerId ? [a.interviewerId, a.secondInterviewerId] : [a.interviewerId];
export interface RoundInput {
  title: string;
  startsAt: Date | null;
  dueAt: Date | null;
  mode: TalkRoundMode;
  groups: RoundGroupInput[];
  assignments: RoundAssignmentInput[];
}

/** הבעלים תמיד. חבר הנהלה פעיל רק אם קיבל את ההרשאה */
export async function canManageTalks(discordId: string, owner: boolean): Promise<boolean> {
  if (owner) return true;
  const m = await prisma.mgmtMember.findUnique({ where: { discordId }, select: { status: true, talksManager: true } });
  return !!m && m.status === "ACTIVE" && m.talksManager;
}

/** חברי ההנהלה, ומי מהם מנהל סבבים. לעמוד ההרשאה של הבעלים */
export function talkManagerList() {
  return prisma.mgmtMember.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ topRolePosition: "desc" }, { name: "asc" }],
    select: { discordId: true, name: true, topRoleName: true, talksManager: true },
  });
}

/** נותן או שולל ניהול סבבים. מי מורשה לבצע נבדק ב-API (רק הבעלים) */
/** נותן או שולל ניהול סבבים, לפי מזהה דיסקורד. מחזיר את השם של חבר ההנהלה */
export async function setTalksManager(actor: Actor, discordId: string, on: boolean) {
  const m = await prisma.mgmtMember.findUnique({ where: { discordId } });
  if (!m || m.status !== "ACTIVE") {
    throw new NgError(`המזהה ${discordId} לא שייך לחבר הנהלה פעיל. אפשר לתת את ההרשאה רק למי שמופיע ברשימת ההנהלה`, "NOT_FOUND");
  }
  if (m.talksManager === on) return { name: m.name, changed: false };
  await prisma.$transaction(async (tx) => {
    await tx.mgmtMember.update({ where: { discordId }, data: { talksManager: on } });
    await audit(actor, on ? "talks.manager.grant" : "talks.manager.revoke", discordId, { name: m.name }, tx);
  });
  return { name: m.name, changed: true };
}

function checkRound(input: RoundInput) {
  if (!input.title.trim()) throw new NgError("צריך כותרת לסבב");
  if (input.startsAt && input.dueAt && input.dueAt < input.startsAt) throw new NgError("הדדליין לפני מועד ההתחלה");
  if (input.mode === "RANKS") {
    if (!input.groups.length) throw new NgError("בחלוקה לפי דרגות צריך לפחות קבוצה אחת");
    const seen = new Set<string>();
    for (const g of input.groups) {
      if (!g.name.trim()) throw new NgError("לכל קבוצה צריך שם");
      if (!g.rankKeys.length) throw new NgError(`בקבוצה "${g.name}" לא נבחרה דרגה`);
      if (!g.interviewerIds.length) throw new NgError(`בקבוצה "${g.name}" אין אחראי`);
      for (const r of g.rankKeys) {
        if (seen.has(r)) throw new NgError("כל דרגה יכולה להיות רק בקבוצה אחת");
        seen.add(r);
      }
    }
  }
  if (input.mode === "MANUAL" && !input.assignments.length) throw new NgError("בחלוקה ידנית צריך לשייך לפחות חבר צוות אחד");
  const staff = new Set<string>();
  for (const a of input.assignments) {
    if (staff.has(a.staffDiscordId)) throw new NgError("אותו חבר צוות שויך פעמיים");
    staff.add(a.staffDiscordId);
  }
}

/** יוצר סבב, או מחליף סבב פתוח (קבוצות ושיוכים נכתבים מחדש). הרשאה נבדקת ב-API */
export async function saveRound(actor: Actor, input: RoundInput, id?: string) {
  checkRound(input);
  const ranks = new Set((await prisma.rankConfig.findMany({ select: { key: true } })).map((r) => r.key));
  for (const g of input.groups) for (const r of g.rankKeys) if (!ranks.has(r)) throw new NgError("אחת הדרגות לא קיימת");
  const groups = input.mode === "RANKS" ? input.groups : [];
  const assignments = input.mode === "GENERAL" ? [] : input.assignments;
  const data = { title: input.title.trim(), startsAt: input.startsAt, dueAt: input.dueAt, mode: input.mode, updatedBy: actor.id };
  const children = (roundId: string) => ({
    groups: groups.map((g, position) => ({
      roundId, position, name: g.name.trim(), rankKeys: g.rankKeys, interviewerIds: [...new Set(g.interviewerIds)], room: g.room.trim(),
    })),
    assignments: assignments.map((a) => {
      const [interviewerId, second] = assignmentInterviewers(a);
      return { roundId, staffDiscordId: a.staffDiscordId, interviewerId: interviewerId!, secondInterviewerId: second ?? null };
    }),
  });

  if (id) {
    const before = await prisma.talkRound.findUnique({ where: { id } });
    if (!before) throw new NgError("הסבב לא נמצא", "NOT_FOUND");
    if (before.closedAt) throw new NgError("הסבב סגור. אי אפשר לשנות אותו");
  }
  return prisma.$transaction(async (tx) => {
    const round = id ? await tx.talkRound.update({ where: { id }, data }) : await tx.talkRound.create({ data: { ...data, createdBy: actor.id } });
    if (id) {
      await tx.talkRoundGroup.deleteMany({ where: { roundId: round.id } });
      await tx.talkAssignment.deleteMany({ where: { roundId: round.id } });
    }
    const c = children(round.id);
    if (c.groups.length) await tx.talkRoundGroup.createMany({ data: c.groups });
    if (c.assignments.length) await tx.talkAssignment.createMany({ data: c.assignments });
    await audit(actor, id ? "talks.round.edit" : "talks.round.add", undefined, {
      number: round.number, title: round.title, mode: round.mode, groups: c.groups.length, assignments: c.assignments.length,
    }, tx);
    return round;
  });
}

/** סגירה מקפיאה את הרשימה: אין רישום חדש ואין שינוי. פעם שנייה לא משנה כלום */
export async function closeRound(actor: Actor, id: string) {
  const r = await prisma.talkRound.findUnique({ where: { id } });
  if (!r) throw new NgError("הסבב לא נמצא", "NOT_FOUND");
  if (r.closedAt) return;
  await prisma.$transaction(async (tx) => {
    await tx.talkRound.update({ where: { id }, data: { closedAt: new Date(), closedBy: actor.id, updatedBy: actor.id } });
    await audit(actor, "talks.round.close", undefined, { number: r.number, title: r.title }, tx);
  });
}

export const listRounds = (limit = 30) => prisma.talkRound.findMany({ orderBy: { createdAt: "desc" }, take: limit });

export function getRound(id: string) {
  return prisma.talkRound.findUnique({
    where: { id },
    include: { groups: { orderBy: { position: "asc" } }, assignments: { orderBy: { staffDiscordId: "asc" } } },
  });
}

export interface RoundMember {
  discordId: string;
  niceName: string;
  rankKey: string;
  rankName: string;
  rankLevel: number;
  /** בהיעדרות עכשיו: לא נספר אם עוד לא דיבר */
  onLeave: boolean;
  /** מי אחראי עליו. ריק בשיטה הכללית = כל ההנהלה */
  interviewerIds: string[];
  /** לאיזה טור בלוח ההתקדמות הוא שייך */
  bucket: string;
  talk: { id: string; number: number; by: string; createdAt: Date; followUp: string | null; followUpDoneAt: Date | null } | null;
}

export interface RoundBucket {
  key: string;
  /** שם הקבוצה. בטור של מראיין אחד: ריק, והשם מגיע מהמזהה */
  name: string;
  interviewerIds: string[];
  room: string;
  done: number;
  total: number;
  pct: number;
}

const pctOf = (done: number, total: number) => (total ? Math.round((100 * done) / total) : 0);

/** מי בסבב ולמי הוא שייך, עם השיחה שלו אם כבר נרשמה */
export async function roundMembers(roundId: string, now = new Date()) {
  const round = await getRound(roundId);
  if (!round) throw new NgError("הסבב לא נמצא", "NOT_FOUND");
  const assigned = new Map(round.assignments.map((a) => [a.staffDiscordId, assignmentInterviewers(a)]));
  const groupOfRank = new Map<string, (typeof round.groups)[number]>();
  for (const g of round.groups) for (const r of g.rankKeys) groupOfRank.set(r, g);

  const staff = await prisma.staffMember.findMany({
    where: round.mode === "MANUAL"
      ? { discordId: { in: [...assigned.keys()] } }
      : { status: { not: "REMOVED" } },
    include: { rank: true, leaves: { where: { fromDate: { lte: now }, toDate: { gte: now } }, select: { id: true } } },
    orderBy: [{ rank: { level: "desc" } }, { niceName: "asc" }],
  });
  const talks = await prisma.staffTalk.findMany({
    where: { roundId, hiddenAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, number: true, discordId: true, by: true, createdAt: true, followUp: true, followUpDoneAt: true },
  });
  const talkOf = new Map(talks.map((t) => [t.discordId, t]));

  const members: RoundMember[] = [];
  for (const s of staff) {
    const manual = assigned.get(s.discordId);
    let interviewerIds: string[];
    let bucket: string;
    if (round.mode === "GENERAL") {
      interviewerIds = [];
      bucket = "all";
    } else if (manual) {
      interviewerIds = manual;
      // שיוך ידני לאחראי של קבוצה נספר בקבוצה שלו. שני אחראים בלי קבוצה: טור משותף לשניהם
      const g = round.mode === "RANKS" ? round.groups.find((x) => manual.some((id) => x.interviewerIds.includes(id))) : undefined;
      bucket = g ? `g:${g.id}` : `i:${[...manual].sort().join("+")}`;
    } else {
      const g = round.mode === "RANKS" ? groupOfRank.get(s.rankKey) : undefined;
      if (!g) continue;
      interviewerIds = g.interviewerIds;
      bucket = `g:${g.id}`;
    }
    const t = talkOf.get(s.discordId);
    members.push({
      discordId: s.discordId, niceName: s.niceName, rankKey: s.rankKey, rankName: s.rank.displayName, rankLevel: s.rank.level,
      onLeave: s.status === "ON_LEAVE" || s.leaves.length > 0, interviewerIds, bucket,
      talk: t ? { id: t.id, number: t.number, by: t.by, createdAt: t.createdAt, followUp: t.followUp, followUpDoneAt: t.followUpDoneAt } : null,
    });
  }
  return { round, members };
}

/** מי בהיעדרות ועוד לא דיבר לא נספר */
const counts = (m: RoundMember) => !!m.talk || !m.onLeave;

/**
 * לוח ההתקדמות: טור לכל קבוצה (או מראיין), מהאחוז הגבוה לנמוך.
 * בשיטה הכללית: טור לכל מי שרשם שיחות, מתוך כל הצוות.
 */
export function roundBuckets(round: { mode: TalkRoundMode; groups: { id: string; name: string; interviewerIds: string[]; room: string }[] }, members: RoundMember[]): RoundBucket[] {
  const counted = members.filter(counts);
  let out: RoundBucket[];
  if (round.mode === "GENERAL") {
    const total = counted.length;
    const by = new Map<string, number>();
    for (const m of counted) if (m.talk) by.set(m.talk.by, (by.get(m.talk.by) ?? 0) + 1);
    out = [...by].map(([id, done]) => ({ key: `i:${id}`, name: "", interviewerIds: [id], room: "", done, total, pct: pctOf(done, total) }));
  } else {
    const map = new Map<string, RoundBucket>();
    for (const g of round.groups) map.set(`g:${g.id}`, { key: `g:${g.id}`, name: g.name, interviewerIds: g.interviewerIds, room: g.room, done: 0, total: 0, pct: 0 });
    for (const m of counted) {
      let b = map.get(m.bucket);
      if (!b) {
        b = { key: m.bucket, name: "", interviewerIds: m.interviewerIds, room: "", done: 0, total: 0, pct: 0 };
        map.set(m.bucket, b);
      }
      b.total++;
      if (m.talk) b.done++;
    }
    out = [...map.values()].filter((b) => b.total > 0).map((b) => ({ ...b, pct: pctOf(b.done, b.total) }));
  }
  return out.sort((a, b) => b.pct - a.pct || b.done - a.done);
}

export function roundTotals(members: RoundMember[]) {
  const counted = members.filter(counts);
  const done = counted.filter((m) => m.talk).length;
  return { done, total: counted.length, pct: pctOf(done, counted.length) };
}

/** מי שהצופה רואה: מנהל סבבים ושיטה כללית רואים הכול, אחרת רק מי ששויך אליו */
export const visibleTo = (mode: TalkRoundMode, viewerId: string, manage: boolean) => (m: RoundMember) =>
  manage || mode === "GENERAL" || m.interviewerIds.includes(viewerId);

/** בדיקה לפני רישום שיחה בסבב: הסבב פתוח, האדם בסבב, והמבצע אחראי עליו (או מנהל) */
export async function roundMemberFor(roundId: string, staffDiscordId: string, actorId: string, manage: boolean, opts: { allowClosed?: boolean } = {}) {
  const { round, members } = await roundMembers(roundId);
  if (round.closedAt && !opts.allowClosed) throw new NgError("הסבב סגור. אי אפשר לרשום בו שיחות");
  const m = members.find((x) => x.discordId === staffDiscordId);
  if (!m) throw new NgError("חבר הצוות לא נמצא בסבב הזה");
  if (!visibleTo(round.mode, actorId, manage)(m)) throw new NgError("חבר הצוות הזה לא משויך אליך בסבב", "FORBIDDEN");
  return { round, member: m };
}

/** מה כדאי לעבור עליו לפני השיחה: פעילות מול המינימום, אזהרות, שיחות קודמות ו"צריכים שיחה" */
export async function talkPrep(discordId: string, now = new Date()) {
  const s = await prisma.staffMember.findUnique({
    where: { discordId },
    include: {
      rank: true,
      warnings: { where: { active: true }, orderBy: { issuedAt: "desc" } },
      leaves: { where: { toDate: { gte: now } }, orderBy: { fromDate: "asc" }, take: 3 },
      activityWeeks: { orderBy: { weekStart: "desc" }, take: 6 },
    },
  });
  if (!s) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const [talks, needs] = await Promise.all([
    prisma.staffTalk.findMany({ where: { discordId, hiddenAt: null }, orderBy: { createdAt: "desc" }, take: 5 }),
    prisma.talkNeed.findMany({ where: { discordId, status: "OPEN" }, orderBy: { createdAt: "desc" } }),
  ]);
  return {
    discordId: s.discordId, niceName: s.niceName, rankName: s.rank.displayName, status: s.status,
    joinedAt: s.joinedAt, rankSince: s.rankSince, activity: s.activity, activityPct: s.activityPct,
    personalChannelId: s.personalChannelId,
    minimum: { reports: s.rank.minReports, tickets: s.rank.minTickets },
    weeks: s.activityWeeks.reverse().map((w) => ({
      weekStart: w.weekStart, status: w.status, pct: w.pct, onLeave: w.onLeave,
      reports: w.reports, tickets: w.tickets, minReports: w.minReports, minTickets: w.minTickets,
    })),
    warnings: s.warnings.map((w) => ({ number: w.number, type: w.type, reason: w.reason, issuedAt: w.issuedAt, expiresAt: w.expiresAt })),
    leaves: s.leaves.map((l) => ({ fromDate: l.fromDate, toDate: l.toDate })),
    talks: talks.map((t) => ({ number: t.number, subject: t.subject, summary: t.summary ?? t.notes, by: t.by, createdAt: t.createdAt })),
    needs: needs.map((n) => ({ number: n.number, reason: n.reason, plan: n.plan, serious: n.serious })),
  };
}

/** סימון נושא מעקב כ"טופל". מי מורשה נבדק ב-API */
export async function completeFollowUp(actor: Actor, talkId: string, db: Prisma.TransactionClient = prisma) {
  const t = await db.staffTalk.findUnique({ where: { id: talkId } });
  if (!t || t.hiddenAt || !t.followUp) throw new NgError("אין נושא מעקב בשיחה הזו", "NOT_FOUND");
  if (t.followUpDoneAt) return t;
  const done = await db.staffTalk.update({ where: { id: talkId }, data: { followUpDoneAt: new Date(), followUpDoneBy: actor.id } });
  await audit(actor, "talks.followup.done", t.discordId, { number: t.number }, db);
  return done;
}

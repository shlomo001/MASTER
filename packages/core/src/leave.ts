import { prisma, type Prisma } from "@ng/db";
import { audit } from "./audit.js";
import { notifyOnce } from "./notifications.js";
import { assertCanActOn } from "./permissions.js";
import { daysInclusive, endOfIsraelDay, formatDayIL, startOfIsraelDay } from "./dates.js";
import { day } from "./notice.js";
import { NgError, type Actor, type DiscordGateway } from "./types.js";

const DAY = 86_400_000;
const SYSTEM: Actor = { id: "system", source: "SYSTEM" };
/** בקשה בדיעבד: עד כמה ימים אחורה */
const MAX_BACKDATE_DAYS = 2;
const MAX_LEAVE_DAYS = 60;

export async function addLeave(
  actor: Actor,
  discordId: string,
  fromDate: Date,
  toDate: Date,
  reason?: string,
  gw?: DiscordGateway,
  opts: { owner?: boolean; beforeCommit?: (tx: Prisma.TransactionClient) => Promise<unknown> } = {},
) {
  if (toDate < fromDate) throw new NgError("תאריך סיום לפני התחלה");
  // היעדרות נחשבת פעילות, ולכן אי אפשר לתת אותה לעצמך. בקשה עוברת דרך requestLeave ואישור של מישהו אחר
  if (actor.id === discordId && actor.source !== "SYSTEM" && !opts.owner) throw new NgError("אי אפשר לרשום היעדרות לעצמך. צריך להגיש בקשה", "FORBIDDEN");
  // כמו אזהרה: רק על מי שבדרגה נמוכה מהמבצע. הבעלים והמערכת פטורים
  if (actor.source !== "SYSTEM" && !opts.owner) await assertCanActOn(actor, discordId);
  const m = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const leave = await prisma.$transaction(async (tx) => {
    await opts.beforeCommit?.(tx);
    const l = await tx.leave.create({
      data: { staffId: m.id, fromDate, toDate, reason, approvedBy: actor.id },
    });
    await audit(actor, "leave.add", discordId, { fromDate, toDate, reason }, tx);
    return l;
  });
  // אם ההיעדרות מתחילה כבר עכשיו: סטטוס 🗓️ והודעה פרטית מיד, בלי לחכות למתזמן
  await syncLeaveStatuses(gw);
  return leave;
}

/** סיום היעדרות מוקדם: מקצר את ההיעדרות לעכשיו ומחזיר לסטטוס פעיל. */
export async function endLeave(actor: Actor, discordId: string, gw?: DiscordGateway) {
  // לסיים היעדרות של עצמך מותר (זה רק מחזיר לפעיל). של אחר: רק אם הוא בדרגה נמוכה מהמבצע
  if (actor.source !== "SYSTEM" && actor.id !== discordId) await assertCanActOn(actor, discordId);
  const m = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const now = new Date();
  const res = await prisma.leave.updateMany({
    where: { staffId: m.id, endedEarly: false, toDate: { gte: now }, fromDate: { lte: now } },
    data: { endedEarly: true, toDate: now },
  });
  if (res.count) {
    await audit(actor, "leave.end", discordId);
    if (m.status === "ON_LEAVE") await prisma.staffMember.update({ where: { id: m.id }, data: { status: "ACTIVE" } });
    await gw?.dm(discordId, {
      tone: "info",
      title: "🔙 ההיעדרות הסתיימה",
      description: "ההיעדרות שלך הסתיימה. שמחים לראות אותך שוב בצוות!",
    });
  }
  return res.count;
}

export async function isOnLeave(staffId: string, now = new Date()): Promise<boolean> {
  const n = await prisma.leave.count({
    where: { staffId, fromDate: { lte: now }, toDate: { gte: now } },
  });
  return n > 0;
}

/** האם הייתה לו היעדרות (ולו יום אחד) בטווח. היעדרות שהסתיימה מוקדם נבדקת לפי הסיום בפועל. */
export async function leaveOverlapping(staffId: string, from: Date, to: Date): Promise<boolean> {
  const n = await prisma.leave.count({ where: { staffId, fromDate: { lte: to }, toDate: { gte: from } } });
  return n > 0;
}

/**
 * מעדכן סטטוסים לפי ההיעדרויות (נקרא כל שעה ואחרי רישום היעדרות):
 * - היעדרות שהתחילה: סטטוס 🗓️ (ON_LEAVE), הודעה פרטית ולוג, פעם אחת.
 * - היעדרות שהגיעה לתאריך הסיום: הודעה פרטית ולוג, פעם אחת.
 * - מי שב-ON_LEAVE ואין לו היעדרות פעילה: חוזר ל-ACTIVE.
 */
export async function syncLeaveStatuses(gw?: DiscordGateway, now = new Date()) {
  const active = await prisma.leave.findMany({
    where: { fromDate: { lte: now }, toDate: { gte: now } },
    include: { staff: true },
  });
  let started = 0;
  for (const l of active) {
    if (l.staff.status === "ACTIVE") {
      await prisma.staffMember.update({ where: { id: l.staffId }, data: { status: "ON_LEAVE" } });
    }
    if (await notifyOnce(`leave-start:${l.id}`)) {
      await audit(SYSTEM, "leave.start", l.staff.discordId, { fromDate: l.fromDate, toDate: l.toDate });
      await gw?.dm(l.staff.discordId, {
        tone: "info",
        title: "🗓️ ההיעדרות שלך התחילה",
        description: "ההיעדרות נכנסה לתוקף. במהלך ההיעדרות הפעילות שלך נחשבת תקינה.",
        fields: [{ name: "עד", value: day(l.toDate), inline: true }],
      });
      started++;
    }
  }

  const ended = await prisma.leave.findMany({
    where: { endedEarly: false, toDate: { lt: now, gte: new Date(now.getTime() - 7 * DAY) } },
    include: { staff: true },
  });
  let finished = 0;
  for (const l of ended) {
    if (await notifyOnce(`leave-ended:${l.id}`)) {
      await audit(SYSTEM, "leave.expire", l.staff.discordId, { fromDate: l.fromDate, toDate: l.toDate });
      await gw?.dm(l.staff.discordId, {
      tone: "info",
      title: "🔙 ההיעדרות הסתיימה",
      description: "ההיעדרות שלך הסתיימה. שמחים לראות אותך שוב בצוות!",
    });
      finished++;
    }
  }

  // חזרה מהיעדרות: ON_LEAVE בלי היעדרות פעילה
  const activeIds = new Set(active.map((l) => l.staffId));
  const back = await prisma.staffMember.findMany({ where: { status: "ON_LEAVE" } });
  for (const m of back) {
    if (!activeIds.has(m.id)) await prisma.staffMember.update({ where: { id: m.id }, data: { status: "ACTIVE" } });
  }
  return { started, finished };
}

// ---------- בקשות היעדרות ----------

export interface LeaveRange { from: Date; to: Date; days: number; text: string }

/** מתאריכים שהוזנו (ימים) לטווח מלא: מתחילת יום ההתחלה עד סוף יום הסיום, בשעון ישראל. */
export function leaveRange(fromDay: Date, toDay: Date, now = new Date()): LeaveRange {
  const from = startOfIsraelDay(fromDay);
  const to = endOfIsraelDay(toDay);
  if (to < from) throw new NgError("תאריך הסיום לפני תאריך ההתחלה. דוגמה: from:14.10 to:18.10");
  if (+from < +startOfIsraelDay(now) - MAX_BACKDATE_DAYS * DAY) {
    throw new NgError(`אפשר לבקש היעדרות בדיעבד עד ${MAX_BACKDATE_DAYS} ימים אחורה`);
  }
  const days = daysInclusive(from, to);
  if (days > MAX_LEAVE_DAYS) throw new NgError(`היעדרות ארוכה מדי (${days} ימים). המקסימום ${MAX_LEAVE_DAYS}`);
  return { from, to, days, text: `${formatDayIL(from)} עד ${formatDayIL(to)} (${days} ${days === 1 ? "יום" : "ימים"})` };
}

export async function requestLeave(actor: Actor, discordId: string, range: LeaveRange, reason: string) {
  const m = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!m || m.status === "REMOVED") throw new NgError("רק חבר צוות יכול לבקש היעדרות", "FORBIDDEN");
  const overlap = await prisma.leaveRequest.findFirst({
    where: { staffId: m.id, status: "PENDING", fromDate: { lte: range.to }, toDate: { gte: range.from } },
  });
  if (overlap) throw new NgError(`כבר יש לך בקשה ממתינה (#${overlap.number}) לתאריכים חופפים`, "CONFLICT");
  const req = await prisma.leaveRequest.create({
    data: { staffId: m.id, fromDate: range.from, toDate: range.to, reason },
    include: { staff: { include: { rank: true } } },
  });
  await audit(actor, "leave.request", discordId, { number: req.number, fromDate: range.from, toDate: range.to, reason });
  return req;
}

const STATUS_WORD = { PENDING: "ממתינה", APPROVED: "אושרה", DENIED: "נדחתה", CANCELLED: "בוטלה" } as const;

/** אישור או דחייה של בקשה. אישור יוצר היעדרות עם התאריכים מהבקשה. */
export async function decideLeaveRequest(
  actor: Actor,
  requestId: string,
  approve: boolean,
  denyReason?: string,
  gw?: DiscordGateway,
) {
  const req = await prisma.leaveRequest.findUnique({ where: { id: requestId }, include: { staff: true } });
  if (!req) throw new NgError("הבקשה לא נמצאה", "NOT_FOUND");
  if (req.status !== "PENDING") throw new NgError(`הבקשה #${req.number} כבר ${STATUS_WORD[req.status]}`, "CONFLICT");
  if (req.staff.discordId === actor.id) throw new NgError("אי אפשר לאשר או לדחות בקשה של עצמך", "FORBIDDEN");
  // בקשה של מי שבדרגה שווה או גבוהה מאשר או דוחה מי שמעליו
  await assertCanActOn(actor, req.staff.discordId);

  // רק אם עדיין ממתינה: שני מנהלים שלוחצים במקביל, רק אחד מצליח. אישור וההיעדרות עצמה: הכול או כלום
  const decide = async (tx: Prisma.TransactionClient) => {
    const { count } = await tx.leaveRequest.updateMany({
      where: { id: req.id, status: "PENDING" },
      data: { status: approve ? "APPROVED" : "DENIED", decidedBy: actor.id, decidedAt: new Date(), denyReason: approve ? null : denyReason },
    });
    if (!count) {
      const cur = await tx.leaveRequest.findUniqueOrThrow({ where: { id: req.id } });
      throw new NgError(`הבקשה #${req.number} כבר ${STATUS_WORD[cur.status]}`, "CONFLICT");
    }
  };
  const dates = [
    { name: "מספר בקשה", value: `#${req.number}`, inline: true },
    { name: "מתאריך", value: day(req.fromDate), inline: true },
    { name: "עד", value: day(req.toDate), inline: true },
  ];
  if (approve) {
    await addLeave(actor, req.staff.discordId, req.fromDate, req.toDate, req.reason, gw, { beforeCommit: decide });
    await gw?.dm(req.staff.discordId, {
      tone: "success",
      title: "✅ בקשת ההיעדרות אושרה",
      description: "בקשת ההיעדרות שלך אושרה על ידי ההנהלה. הסטטוס שלך יתעדכן אוטומטית ביום תחילת ההיעדרות.",
      fields: dates,
    });
  } else {
    await prisma.$transaction(async (tx) => {
      await decide(tx);
      await audit(actor, "leave.deny", req.staff.discordId, { number: req.number, fromDate: req.fromDate, toDate: req.toDate, reason: req.reason, denyReason }, tx);
    });
    await gw?.dm(req.staff.discordId, {
      tone: "danger",
      title: "❌ בקשת ההיעדרות נדחתה",
      description: "בקשת ההיעדרות שלך לא אושרה. לשאלות אפשר לפנות להנהלה.",
      fields: [...dates, ...(denyReason ? [{ name: "סיבת הדחייה", value: denyReason }] : [])],
    });
  }
  return prisma.leaveRequest.findUniqueOrThrow({ where: { id: req.id } });
}

export function pendingLeaveRequests() {
  return prisma.leaveRequest.findMany({
    where: { status: "PENDING" },
    include: { staff: { include: { rank: true } } },
    orderBy: { createdAt: "asc" },
  });
}

/** ביטול בקשה על ידי המבקש עצמו, רק כל עוד היא ממתינה. */
export async function cancelLeaveRequest(actor: Actor, requestId: string) {
  const req = await prisma.leaveRequest.findUnique({ where: { id: requestId }, include: { staff: true } });
  if (!req) throw new NgError("הבקשה לא נמצאה", "NOT_FOUND");
  if (req.staff.discordId !== actor.id) throw new NgError("אפשר לבטל רק בקשה שלך", "FORBIDDEN");
  // רק אם עדיין ממתינה (גם אם ההנהלה מחליטה באותו רגע)
  const { count } = await prisma.leaveRequest.updateMany({
    where: { id: req.id, status: "PENDING" },
    data: { status: "CANCELLED", decidedBy: actor.id, decidedAt: new Date() },
  });
  const updated = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: req.id }, include: { staff: { include: { rank: true } } } });
  if (!count) throw new NgError(`הבקשה #${req.number} כבר ${STATUS_WORD[updated.status]}`, "CONFLICT");
  await audit(actor, "leave.cancel", actor.id, { number: req.number, fromDate: req.fromDate, toDate: req.toDate, reason: req.reason });
  return updated;
}

/** ההיעדרויות של חבר צוות אחד: בקשות שממתינות והיעדרויות נוכחיות / עתידיות. רק שלו. */
export async function myLeaves(discordId: string, now = new Date()) {
  const m = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!m || m.status === "REMOVED") throw new NgError("רק חבר צוות יכול לראות היעדרויות", "FORBIDDEN");
  const [pending, leaves] = await Promise.all([
    prisma.leaveRequest.findMany({ where: { staffId: m.id, status: "PENDING" }, orderBy: { fromDate: "asc" } }),
    prisma.leave.findMany({ where: { staffId: m.id, endedEarly: false, toDate: { gte: now } }, orderBy: { fromDate: "asc" } }),
  ]);
  return { pending, leaves };
}

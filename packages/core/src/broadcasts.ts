import { prisma, type Prisma } from "@ng/db";
import { audit } from "./audit.js";
import { parseCandidateIds } from "./candidates.js";
import type { Notice } from "./notice.js";
import { enqueue } from "./queue.js";
import { getSettings } from "./settings.js";
import { NgError, type Actor } from "./types.js";

/**
 * עמוד ההודעות: הודעה פרטית מהבוט לכמה אנשים בבת אחת, מיד או בזמן שנקבע.
 * למי: דרגה אחת או כמה, כל הצוות, ההנהלה, כולם, או Discord ID שמודבקים. אפשר לשלב.
 * הנמענים נקבעים ברגע השליחה או התזמון, וכל אחד מקבל לכל היותר פעם אחת (ייחודי להודעה + אדם).
 */

export const BROADCAST_MAX_TEXT = 3000;
export const BROADCAST_MAX_TITLE = 100;
export const BROADCAST_MAX_RECIPIENTS = 500;
export const BROADCAST_DEFAULT_TITLE = "📨 הודעה מההנהלה";
/** כמה רחוק אפשר לתזמן */
export const BROADCAST_MAX_AHEAD_MS = 90 * 86_400_000;
/** הבוט היה למטה בזמן שנקבע: עד כמה איחור עוד שולחים. אחרי זה ההודעה מבוטלת (הודעה על "הערב ב-20:00" לא נשלחת למחרת) */
export const BROADCAST_MAX_LATE_MS = 6 * 3_600_000;
/** מקום בטקסט שמוחלף בשם של כל נמען */
export const BROADCAST_NAME_TOKEN = "{שם}";

export interface BroadcastAudience {
  /** כל הצוות הפעיל (כולל מי שבהיעדרות, אלא אם skipOnLeave) */
  allStaff: boolean;
  /** דרגות (rankKey). מתעלמים מהן כשבחרו "כל הצוות" */
  ranks: string[];
  /** כל ההנהלה הפעילה */
  mgmt: boolean;
  /** Discord ID מודבקים, בכל פורמט */
  ids: string;
  /** לא לשלוח למי שבהיעדרות */
  skipOnLeave: boolean;
}

export interface BroadcastPerson {
  discordId: string;
  name: string;
  kind: "staff" | "mgmt" | null;
  rankKey: string | null;
  rankName: string | null;
  onLeave: boolean;
  /** למה לא יקבל. null = יקבל */
  skip: string | null;
}

export const SELF_SKIP = "זה אתה";
export const MGMT_PERM_SKIP = "אין לך הרשאה לשלוח להנהלה";

/**
 * מי ברשימה ומי לא יקבל ולמה. אותם כללים כמו "הודעה לכולם" ברשימת הצוות:
 * חבר צוות רק אם הוא פעיל, ורק אם מותר לפעול עליו (assertCanActOn: לא דרגה שווה או גבוהה, כשהכלל מופעל).
 * הנהלה: רק עם ההרשאה "message.mgmt". מזהה שאינו בצוות ולא בהנהלה: לא נשלח (למועמדים יש עמוד משלהם).
 */
export async function resolveBroadcast(actor: Actor, a: BroadcastAudience, opts: { canMgmt: boolean }): Promise<BroadcastPerson[]> {
  const [settings, staff, mgmt] = await Promise.all([
    getSettings(),
    prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, include: { rank: true } }),
    prisma.mgmtMember.findMany({ where: { status: "ACTIVE" } }),
  ]);
  staff.sort((x, y) => y.rank.level - x.rank.level || x.niceName.localeCompare(y.niceName, "he"));
  mgmt.sort((x, y) => y.topRolePosition - x.topRolePosition || x.name.localeCompare(y.name, "he"));
  const staffBy = new Map(staff.map((s) => [s.discordId, s]));
  const mgmtBy = new Map(mgmt.map((m) => [m.discordId, m]));
  const me = staffBy.get(actor.id);

  const ranks = new Set(a.ranks);
  const order: string[] = [];
  const add = (id: string) => { if (!order.includes(id)) order.push(id); };
  if (a.mgmt) for (const m of mgmt) add(m.discordId);
  for (const s of staff) if (a.allStaff || ranks.has(s.rankKey)) add(s.discordId);
  for (const id of parseCandidateIds(a.ids)) add(id);

  return order.map((id): BroadcastPerson => {
    const s = staffBy.get(id);
    const m = mgmtBy.get(id);
    const onLeave = s?.status === "ON_LEAVE";
    const base = {
      discordId: id, onLeave,
      name: s?.niceName ?? m?.name ?? id,
      kind: s ? "staff" as const : m ? "mgmt" as const : null,
      rankKey: s?.rankKey ?? null,
      rankName: s ? s.rank.displayName : m?.topRoleName ?? null,
    };
    let skip: string | null = null;
    if (id === actor.id) skip = SELF_SKIP;
    else if (s) {
      if (a.skipOnLeave && onLeave) skip = "בהיעדרות";
      // אותו כלל כמו assertCanActOn, בלי שתי שאילתות לכל אדם
      else if (settings.blockSameOrHigherRank && me && me.rank.level <= s.rank.level) skip = "דרגה שווה או גבוהה משלך";
    } else if (m) {
      if (!opts.canMgmt) skip = MGMT_PERM_SKIP;
    } else skip = "לא בצוות ולא בהנהלה";
    return { ...base, skip };
  });
}

/** תיאור קצר של מי נבחר, לרשימה באתר */
export async function audienceLabel(a: BroadcastAudience, excluded: number): Promise<string> {
  const parts: string[] = [];
  if (a.allStaff && a.mgmt) parts.push("כולם כולל הנהלה");
  else {
    if (a.allStaff) parts.push("כל הצוות");
    else if (a.ranks.length) {
      const ranks = await prisma.rankConfig.findMany({ where: { key: { in: a.ranks } }, orderBy: { level: "desc" } });
      parts.push(`דרגות: ${ranks.map((r) => r.displayName).join(", ")}`);
    }
    if (a.mgmt) parts.push("הנהלה");
  }
  const ids = parseCandidateIds(a.ids).length;
  if (ids) parts.push(`${ids} לפי ID`);
  if (a.skipOnLeave) parts.push("בלי מי שבהיעדרות");
  if (excluded) parts.push(`${excluded} הוסרו ידנית`);
  return parts.join(" · ");
}

export interface BroadcastInput {
  title: string;
  text: string;
  showSender: boolean;
  audience: BroadcastAudience;
  /** הוסרו ידנית מהרשימה לפני השליחה */
  exclude: string[];
  /** null = עכשיו */
  sendAt: Date | null;
}

/** יוצר הודעה. מיידית: נכנסת לתור של הבוט באותה טרנזקציה. מתוזמנת: הבוט שולח כשמגיע הזמן (dispatchDueBroadcasts) */
export async function createBroadcast(actor: Actor, input: BroadcastInput, opts: { canMgmt: boolean }, now = new Date()) {
  const text = input.text.trim();
  const title = input.title.trim() || BROADCAST_DEFAULT_TITLE;
  if (!text) throw new NgError("ההודעה ריקה");
  if (text.length > BROADCAST_MAX_TEXT) throw new NgError(`ההודעה ארוכה מדי (עד ${BROADCAST_MAX_TEXT} תווים)`);
  if (title.length > BROADCAST_MAX_TITLE) throw new NgError(`הכותרת ארוכה מדי (עד ${BROADCAST_MAX_TITLE} תווים)`);
  const scheduled = input.sendAt !== null;
  if (input.sendAt) {
    if (+input.sendAt <= +now) throw new NgError("הזמן שנבחר כבר עבר");
    if (+input.sendAt - +now > BROADCAST_MAX_AHEAD_MS) throw new NgError("אפשר לתזמן עד 90 יום קדימה");
  }
  const exclude = new Set(input.exclude);
  const people = (await resolveBroadcast(actor, input.audience, opts)).filter((p) => !exclude.has(p.discordId));
  const send = people.filter((p) => !p.skip);
  // את עצמך ומי שלא בצוות או בהנהלה לא שומרים: הם לא נמענים
  const skipped = people.filter((p) => p.skip && p.kind && p.skip !== SELF_SKIP);
  if (!send.length) throw new NgError("אין למי לשלוח: אף אחד ברשימה לא יכול לקבל את ההודעה");
  if (send.length > BROADCAST_MAX_RECIPIENTS) throw new NgError(`אפשר לשלוח לעד ${BROADCAST_MAX_RECIPIENTS} אנשים בכל הודעה`);
  const audience = await audienceLabel(input.audience, input.exclude.length);

  const b = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const row = await tx.broadcast.create({
      data: {
        title, text, showSender: input.showSender, audience, by: actor.id,
        sendAt: input.sendAt ?? now,
        ...(scheduled ? {} : { status: "SENT" as const, sentAt: now }),
      },
    });
    for (const p of [...send, ...skipped]) {
      const r = await tx.broadcastRecipient.create({
        data: { broadcastId: row.id, discordId: p.discordId, name: p.name, kind: p.kind ?? "staff", ...(p.skip ? { status: "SKIPPED" as const, error: p.skip } : {}) },
      });
      if (!scheduled && !p.skip) await enqueue("broadcast_dm", { recipientId: r.id }, tx);
    }
    await audit(actor, scheduled ? "staff.message.schedule" : "staff.message.broadcast", undefined, {
      number: row.number, title, text, audience, ...(scheduled ? { sendAt: input.sendAt!.toISOString() } : {}),
      to: send.filter((p) => p.kind === "staff").map((p) => ({ id: p.discordId, name: p.name })),
      mgmt: send.filter((p) => p.kind === "mgmt").length,
      // שמות רק של הצוות: אין שמות של ההנהלה בלוגים בדיסקורד
      skipped: skipped.filter((p) => p.kind === "staff").map((p) => p.name),
    }, tx);
    return row;
  });
  return { id: b.id, number: b.number, status: b.status, sendAt: b.sendAt, queued: send.length, skipped: skipped.map((p) => ({ name: p.name, reason: p.skip! })) };
}

/**
 * מעביר לתור את מה שהגיע זמנו. בטוח לקרוא כמה פעמים ומכמה תהליכים: הודעה עוברת ל-SENT פעם אחת בלבד.
 * מי שבינתיים יצא מהצוות או מההנהלה מדולג. הודעה שאיחרה יותר מדי (הבוט היה למטה) מבוטלת, וחוזרת כדי לדווח עליה.
 */
export async function dispatchDueBroadcasts(now = new Date()) {
  const due = await prisma.broadcast.findMany({ where: { status: "SCHEDULED", sendAt: { lte: now } }, orderBy: { sendAt: "asc" }, take: 20 });
  const sent: number[] = [];
  const expired: { number: number; title: string; sendAt: Date; by: string }[] = [];
  for (const b of due) {
    if (+now - +b.sendAt > BROADCAST_MAX_LATE_MS) {
      if (await cancelRow(b.id, { id: "system", source: "SYSTEM" }, "הבוט לא היה זמין בזמן שנקבע, וההודעה כבר לא רלוונטית", now)) {
        expired.push({ number: b.number, title: b.title, sendAt: b.sendAt, by: b.by });
      }
      continue;
    }
    if (await dispatchRow(b.id, now)) sent.push(b.number);
  }
  return { sent, expired };
}

async function dispatchRow(id: string, now: Date) {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const { count } = await tx.broadcast.updateMany({ where: { id, status: "SCHEDULED" }, data: { status: "SENT", sentAt: now } });
    if (!count) return false;
    const recipients = await tx.broadcastRecipient.findMany({ where: { broadcastId: id, status: "PENDING" } });
    const ids = recipients.map((r) => r.discordId);
    const [staff, mgmt] = await Promise.all([
      tx.staffMember.findMany({ where: { discordId: { in: ids }, status: { not: "REMOVED" } }, select: { discordId: true } }),
      tx.mgmtMember.findMany({ where: { discordId: { in: ids }, status: "ACTIVE" }, select: { discordId: true } }),
    ]);
    const still = new Set([...staff, ...mgmt].map((x) => x.discordId));
    let queued = 0;
    for (const r of recipients) {
      if (!still.has(r.discordId)) {
        await tx.broadcastRecipient.update({ where: { id: r.id }, data: { status: "SKIPPED", error: r.kind === "mgmt" ? "כבר לא בהנהלה" : "כבר לא בצוות" } });
        continue;
      }
      await enqueue("broadcast_dm", { recipientId: r.id }, tx);
      queued++;
    }
    const b = await tx.broadcast.findUniqueOrThrow({ where: { id }, select: { number: true, title: true } });
    await audit({ id: "system", source: "SYSTEM" }, "staff.message.dispatch", undefined, { number: b.number, title: b.title, queued, skipped: recipients.length - queued }, tx);
    return true;
  });
}

async function cancelRow(id: string, actor: Actor, why: string, now: Date) {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const { count } = await tx.broadcast.updateMany({
      where: { id, status: "SCHEDULED" },
      data: { status: "CANCELLED", cancelledAt: now, cancelledBy: actor.id, cancelWhy: why },
    });
    if (!count) return false;
    await tx.broadcastRecipient.updateMany({ where: { broadcastId: id, status: "PENDING" }, data: { status: "SKIPPED", error: "ההודעה בוטלה" } });
    const b = await tx.broadcast.findUniqueOrThrow({ where: { id }, select: { number: true, title: true, sendAt: true } });
    await audit(actor, "staff.message.cancel", undefined, { number: b.number, title: b.title, sendAt: b.sendAt.toISOString(), why }, tx);
    return true;
  });
}

/** ביטול הודעה מתוזמנת שעוד לא נשלחה */
export async function cancelBroadcast(actor: Actor, id: string, now = new Date()) {
  if (!(await cancelRow(id, actor, "בוטלה מהאתר", now))) throw new NgError("ההודעה כבר נשלחה, בוטלה או לא קיימת", "NOT_FOUND");
}

/** הודעה מתוזמנת: לשלוח עכשיו במקום לחכות */
export async function sendBroadcastNow(actor: Actor, id: string, now = new Date()) {
  const { count } = await prisma.broadcast.updateMany({ where: { id, status: "SCHEDULED" }, data: { sendAt: now } });
  if (!count || !(await dispatchRow(id, now))) throw new NgError("ההודעה כבר נשלחה, בוטלה או לא קיימת", "NOT_FOUND");
  await audit(actor, "staff.message.sendnow", undefined, { id });
}

const STATUSES = ["PENDING", "SENT", "BLOCKED", "FAILED", "SKIPPED"] as const;

/** ההודעות האחרונות: קודם המתוזמנות (הקרובה ראשונה), ואחריהן השאר מהחדשה לישנה */
export async function listBroadcasts(take = 30) {
  const select = {
    id: true, number: true, title: true, text: true, audience: true, by: true, createdAt: true, sendAt: true, status: true,
    sentAt: true, cancelledAt: true, cancelledBy: true, cancelWhy: true, recipients: { select: { status: true } },
  } as const;
  const [scheduled, rest] = await Promise.all([
    prisma.broadcast.findMany({ where: { status: "SCHEDULED" }, orderBy: { sendAt: "asc" }, select }),
    prisma.broadcast.findMany({ where: { status: { not: "SCHEDULED" } }, orderBy: { createdAt: "desc" }, take, select }),
  ]);
  return [...scheduled, ...rest].map(({ recipients, ...b }) => ({
    ...b,
    counts: Object.fromEntries(STATUSES.map((s) => [s, recipients.filter((r) => r.status === s).length])) as Record<(typeof STATUSES)[number], number>,
  }));
}

export async function broadcastDetail(id: string) {
  const b = await prisma.broadcast.findUnique({
    where: { id },
    include: { recipients: { select: { discordId: true, name: true, kind: true, status: true, error: true, attempts: true, sentAt: true }, orderBy: { id: "asc" } } },
  });
  if (!b) throw new NgError("ההודעה לא נמצאה", "NOT_FOUND");
  return b;
}

/** ההודעה כפי שתגיע לנמען: הכותרת, הטקסט (עם השם במקום {שם}) ומי שלח */
export function broadcastNotice(b: { title: string; text: string; showSender: boolean; by: string }, name: string): Notice {
  return {
    tone: "info",
    title: b.title,
    description: b.text.split(BROADCAST_NAME_TOKEN).join(name).slice(0, 4096),
    fields: b.showSender ? [{ name: "נשלח על ידי", value: `<@${b.by}>` }] : [],
  };
}

/** הבוט: תופס נמען לשליחה. null אם כבר נשלח, דולג או שתהליך אחר שולח לו עכשיו */
export async function claimBroadcastRecipient(id: string, now = new Date(), holdMs = 10 * 60_000) {
  const res = await prisma.broadcastRecipient.updateMany({
    where: { id, status: "PENDING", OR: [{ sendingUntil: null }, { sendingUntil: { lte: now } }] },
    data: { sendingUntil: new Date(+now + holdMs), attempts: { increment: 1 } },
  });
  if (!res.count) return null;
  return prisma.broadcastRecipient.findUnique({ where: { id }, include: { broadcast: true } });
}

export function finishBroadcastRecipient(id: string, status: "SENT" | "BLOCKED" | "FAILED" | "PENDING", error: string | null = null, now = new Date()) {
  return prisma.broadcastRecipient.update({
    where: { id },
    data: { status, error, sendingUntil: null, ...(status === "SENT" ? { sentAt: now } : {}) },
  });
}

export async function broadcastRecipientPending(id: string) {
  return (await prisma.broadcastRecipient.findUnique({ where: { id }, select: { status: true } }))?.status === "PENDING";
}

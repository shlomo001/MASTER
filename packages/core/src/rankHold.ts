import { prisma } from "@ng/db";
import { audit } from "./audit.js";
import { activeWhere, daysLeft, untilText } from "./duration.js";
import { when, type Notice } from "./notice.js";
import { notifyOnce } from "./notifications.js";
import { assertCanPassLock, lockFields, lockView, unlockFields, type RoleLevel } from "./lock.js";
import { assertCanActOn } from "./permissions.js";
import { getSettings } from "./settings.js";
import { NgError, type Actor, type DiscordGateway } from "./types.js";

const DAY = 86_400_000;
const SYSTEM: Actor = { id: "system", source: "SYSTEM" };

/** עיכוב הדרגה הפעיל של חבר צוות, או null. */
export function activeRankHold(staffId: string, now = new Date()) {
  return prisma.rankHold.findFirst({ where: { staffId, ...activeWhere(now) }, orderBy: { createdAt: "desc" } });
}

async function requireStaff(discordId: string) {
  const m = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!m || m.status === "REMOVED") throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  return m;
}

async function dmIfEnabled(gw: DiscordGateway | undefined, discordId: string, notice: Notice) {
  if (gw && (await getSettings()).dm.rankHold) await gw.dm(discordId, notice);
}

const BACK_TO_PROMO = "מעכשיו הזכאות שלך לקידום נבדקת כרגיל.";

/** עיכוב קידום. expiresAt = null לתמיד (עד שמסירים). */
export async function addRankHold(
  actor: Actor, discordId: string, reason: string, expiresAt: Date | null, gw?: DiscordGateway, opts: { lock?: RoleLevel } = {},
) {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const cur = await activeRankHold(m.id);
  if (cur) throw new NgError(`הקידום של <@${discordId}> כבר מעוכב (#${cur.number}) ${untilText(cur.expiresAt)}`, "CONFLICT");
  const hold = await prisma.rankHold.create({
    data: { staffId: m.id, reason, by: actor.id, expiresAt, ...(opts.lock ? lockFields(actor, opts.lock) : {}) },
  });
  await audit(actor, "rankhold.add", discordId, { number: hold.number, reason, expiresAt, ...(opts.lock ? { locked: true } : {}) });
  await dmIfEnabled(gw, discordId, {
    tone: "warning",
    title: "⏸️ הקידום שלך מעוכב",
    description: "ההנהלה החליטה לעכב את הקידום שלך בדרגה. בתקופה זו לא תקודם, והמעמד הנוכחי שלך בצוות נשמר.",
    fields: [
      { name: "עד", value: expiresAt ? when(expiresAt) : "עד להודעה חדשה", inline: true },
      { name: "סיבה", value: reason },
    ],
  });
  return hold;
}

/** הסרה מוקדמת של עיכוב. הרשומה נשמרת עם מי הסיר ולמה. עיכוב נעול: רק מי שבדרגה של הנועל ומעלה (level). */
export async function liftRankHold(actor: Actor, discordId: string, why?: string, gw?: DiscordGateway, level?: RoleLevel) {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const cur = await activeRankHold(m.id);
  if (!cur) throw new NgError(`אין עיכוב דרגה פעיל ל-<@${discordId}>`, "NOT_FOUND");
  assertCanPassLock(cur, level, `העיכוב #${cur.number}`);
  const updated = await prisma.rankHold.update({
    where: { id: cur.id },
    data: { liftedAt: new Date(), liftedBy: actor.id, liftWhy: why },
  });
  await audit(actor, "rankhold.lift", discordId, { number: cur.number, reason: cur.reason, why });
  await dmIfEnabled(gw, discordId, { tone: "success", title: "▶️ עיכוב הקידום הוסר", description: `ההנהלה הסירה את עיכוב הקידום שלך. ${BACK_TO_PROMO}` });
  return updated;
}

/** נעילה / פתיחה של עיכוב קיים. פתיחה (או נעילה מחדש של נעול): רק מי שבדרגה של הנועל ומעלה. */
export async function setRankHoldLock(actor: Actor, discordId: string, locked: boolean, level: RoleLevel) {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const cur = await activeRankHold(m.id);
  if (!cur) throw new NgError(`אין עיכוב דרגה פעיל ל-<@${discordId}>`, "NOT_FOUND");
  assertCanPassLock(cur, level, `העיכוב #${cur.number}`);
  if (!locked && !cur.lockedAt) throw new NgError(`העיכוב #${cur.number} לא נעול`, "CONFLICT");
  const updated = await prisma.rankHold.update({ where: { id: cur.id }, data: locked ? lockFields(actor, level) : unlockFields });
  await audit(actor, locked ? "rankhold.lock" : "rankhold.unlock", discordId, { number: cur.number, reason: cur.reason });
  return updated;
}

/** טבלת המעוכבים: מי שנגמר לו ראשון למעלה, לתמיד בסוף. */
export async function listRankHolds(now = new Date()) {
  const rows = await prisma.rankHold.findMany({
    where: { ...activeWhere(now), staff: { status: { not: "REMOVED" } } },
    include: { staff: { include: { rank: true } } },
    orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
  });
  return rows.map((h) => ({
    id: h.id, number: h.number, discordId: h.staff.discordId, niceName: h.staff.niceName, rankName: h.staff.rank.displayName,
    reason: h.reason, by: h.by, createdAt: h.createdAt, expiresAt: h.expiresAt, daysLeft: daysLeft(h.expiresAt, now), ...lockView(h),
  }));
}

/** עיכובים שהזמן שלהם נגמר: לוג והודעה פרטית, פעם אחת. נקרא מהמתזמן. */
export async function expireRankHolds(gw?: DiscordGateway, now = new Date()) {
  const ended = await prisma.rankHold.findMany({
    where: { liftedAt: null, expiresAt: { lte: now, gte: new Date(+now - 7 * DAY) } },
    include: { staff: true },
  });
  let n = 0;
  for (const h of ended) {
    if (!(await notifyOnce(`rankhold-expire:${h.id}`))) continue;
    await audit(SYSTEM, "rankhold.expire", h.staff.discordId, { number: h.number, reason: h.reason });
    await dmIfEnabled(gw, h.staff.discordId, { tone: "success", title: "⏯️ עיכוב הקידום הסתיים", description: `תקופת עיכוב הקידום שלך הסתיימה. ${BACK_TO_PROMO}` });
    n++;
  }
  return n;
}

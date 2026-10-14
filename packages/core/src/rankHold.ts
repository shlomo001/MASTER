import { prisma } from "@ng/db";
import { audit } from "./audit.js";
import { activeWhere, daysLeft, untilText } from "./duration.js";
import { notifyOnce } from "./notifications.js";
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

async function dmIfEnabled(gw: DiscordGateway | undefined, discordId: string, text: string) {
  if (gw && (await getSettings()).dm.rankHold) await gw.dm(discordId, text);
}

/** עיכוב קידום. expiresAt = null לתמיד (עד שמסירים). */
export async function addRankHold(actor: Actor, discordId: string, reason: string, expiresAt: Date | null, gw?: DiscordGateway) {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const cur = await activeRankHold(m.id);
  if (cur) throw new NgError(`הקידום של <@${discordId}> כבר מעוכב (#${cur.number}) ${untilText(cur.expiresAt)}`, "CONFLICT");
  const hold = await prisma.rankHold.create({ data: { staffId: m.id, reason, by: actor.id, expiresAt } });
  await audit(actor, "rankhold.add", discordId, { number: hold.number, reason, expiresAt });
  await dmIfEnabled(gw, discordId, `⏸️ הקידום שלך מעוכב ${expiresAt ? untilText(expiresAt) : "עד להודעה חדשה"}.\nסיבה: ${reason}`);
  return hold;
}

/** הסרה מוקדמת של עיכוב. הרשומה נשמרת עם מי הסיר ולמה. */
export async function liftRankHold(actor: Actor, discordId: string, why?: string, gw?: DiscordGateway) {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const cur = await activeRankHold(m.id);
  if (!cur) throw new NgError(`אין עיכוב דרגה פעיל ל-<@${discordId}>`, "NOT_FOUND");
  const updated = await prisma.rankHold.update({
    where: { id: cur.id },
    data: { liftedAt: new Date(), liftedBy: actor.id, liftWhy: why },
  });
  await audit(actor, "rankhold.lift", discordId, { number: cur.number, reason: cur.reason, why });
  await dmIfEnabled(gw, discordId, "▶️ עיכוב הקידום שלך הוסר. אתה שוב בחישוב הזכאות לקידום.");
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
    reason: h.reason, by: h.by, createdAt: h.createdAt, expiresAt: h.expiresAt, daysLeft: daysLeft(h.expiresAt, now),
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
    await dmIfEnabled(gw, h.staff.discordId, "⏯️ עיכוב הקידום שלך הסתיים. אתה שוב בחישוב הזכאות לקידום.");
    n++;
  }
  return n;
}

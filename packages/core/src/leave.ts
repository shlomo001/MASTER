import { prisma } from "@ng/db";
import { audit } from "./audit.js";
import { NgError, type Actor } from "./types.js";

export async function addLeave(
  actor: Actor,
  discordId: string,
  fromDate: Date,
  toDate: Date,
  reason?: string,
) {
  if (toDate < fromDate) throw new NgError("תאריך סיום לפני התחלה");
  const m = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const leave = await prisma.leave.create({
    data: { staffId: m.id, fromDate, toDate, reason, approvedBy: actor.id },
  });
  await audit(actor, "leave.add", discordId, { fromDate, toDate, reason });
  return leave;
}

export async function endLeave(actor: Actor, discordId: string) {
  const m = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const now = new Date();
  const res = await prisma.leave.updateMany({
    where: { staffId: m.id, endedEarly: false, toDate: { gte: now }, fromDate: { lte: now } },
    data: { endedEarly: true, toDate: now },
  });
  await audit(actor, "leave.end", discordId);
  return res.count;
}

export async function isOnLeave(staffId: string, now = new Date()): Promise<boolean> {
  const n = await prisma.leave.count({
    where: { staffId, endedEarly: false, fromDate: { lte: now }, toDate: { gte: now } },
  });
  return n > 0;
}

import { prisma } from "@ng/db";
import { audit } from "./audit.js";
import { NgError, type Actor } from "./types.js";

export interface RankPatch {
  displayName?: string;
  roleId?: string | null;
  nickPrefix?: string;
  channelSuffix?: string;
  categoryId?: string | null;
  minDaysForPromo?: number;
  /** הערה למי שמתקדם אל הדרגה הזו (מידע בלבד). null = בלי הערה */
  promoNote?: string | null;
  /** מינימום שבועי */
  minReports?: number;
  minTickets?: number;
}

export async function updateRank(actor: Actor, key: string, patch: RankPatch) {
  const r = await prisma.rankConfig.findUnique({ where: { key } });
  if (!r) throw new NgError("דרגה לא קיימת", "NOT_FOUND");
  const updated = await prisma.rankConfig.update({ where: { key }, data: patch });
  await audit(actor, "rank.update", key, patch);
  return updated;
}

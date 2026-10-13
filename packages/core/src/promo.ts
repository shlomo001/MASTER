import { prisma } from "@ng/db";
import { warningWeight } from "./score.js";
import { getSettings } from "./settings.js";
import { isOnLeave } from "./leave.js";

const DAY = 86_400_000;

export interface PromoCandidate {
  discordId: string;
  niceName: string;
  rankKey: string;
  daysInRank: number;
  nextRank: string;
}

/** זכאי לקידום: פעיל, לא בחופשה, לא "לא סלוט", אין אזהרות פעילות, עבר זמן מינימום, ויש דרגה גבוהה יותר. */
export async function eligibleForPromotion(now = new Date()): Promise<PromoCandidate[]> {
  const [members, ranks, settings] = await Promise.all([
    prisma.staffMember.findMany({
      where: { status: "ACTIVE", notSlot: false, activity: "ACTIVE" },
      include: { rank: true, warnings: { where: { active: true } } },
    }),
    prisma.rankConfig.findMany({ orderBy: { level: "asc" } }),
    getSettings(),
  ]);
  const out: PromoCandidate[] = [];
  for (const m of members) {
    const next = ranks.find((r) => r.level > m.rank.level);
    if (!next) continue;
    const days = Math.floor((now.getTime() - m.rankSince.getTime()) / DAY);
    if (days < m.rank.minDaysForPromo) continue;
    if (warningWeight(m.warnings, settings, now) > 0) continue;
    if (await isOnLeave(m.id, now)) continue;
    out.push({ discordId: m.discordId, niceName: m.niceName, rankKey: m.rankKey, daysInRank: days, nextRank: next.key });
  }
  return out;
}

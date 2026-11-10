import { prisma, type RankConfig, type RankHold, type Source, type StaffMember, type Warning } from "@ng/db";
import { warningWeight } from "./score.js";
import { getSettings, type Settings } from "./settings.js";
import { isOnLeave } from "./leave.js";
import { promotionActivityCheck } from "./activity.js";
import { activeWhere, untilText } from "./duration.js";
import { NgError } from "./types.js";

const DAY = 86_400_000;

export interface PromoCandidate {
  discordId: string;
  niceName: string;
  rankKey: string;
  daysInRank: number;
  nextRank: string;
  /** הערה לקידום לדרגה הבאה, למשל "דורש אישור של הנהלת קהילה ומעלה". מידע בלבד, לא חוסם */
  note: string | null;
}

/** קידום לפני זמן המינימום: לפי נוהל ההנהלה, רק באישור חריג (מחוץ לבוט). מידע בלבד. */
export const EARLY_PROMO_NOTE = "קידום לפני הזמן הנדרש: רק באישור חריג של ההנהלה";

export type PromoState = { ok: true; to: string } | { ok: false; reason: string };
export type PromoMember = StaffMember & { rank: RankConfig; warnings: Warning[]; rankHolds: RankHold[] };

/** מה צריך לטעון על חבר צוות כדי לבדוק קידום */
export const promoInclude = (now: Date) => ({ rank: true, warnings: { where: { active: true } }, rankHolds: { where: activeWhere(now) } }) as const;

/**
 * זכאי לקידום: יש דרגה גבוהה יותר, לא "לא סלוט", לא בהיעדרות, אין עיכוב דרגה, עבר זמן מינימום, פעיל,
 * אין אזהרות פעילות, והיה פעיל בשבועות האחרונים. אחרת: הסיבה הראשונה, בסדר הזה.
 * onLeave: אם כבר ידוע (למשל ברשימה של כולם), כדי לא לשאול את המסד שוב.
 */
export async function promoStateOf(m: PromoMember, ranks: RankConfig[], settings: Settings, now: Date, onLeave?: boolean): Promise<PromoState> {
  if (m.status === "REMOVED") return { ok: false, reason: "הוסר מהצוות" };
  const next = ranks.filter((r) => r.level > m.rank.level).sort((a, b) => a.level - b.level)[0];
  if (!next) return { ok: false, reason: "דרגה עליונה" };
  if (m.notSlot) return { ok: false, reason: "לא סלוט" };
  if (m.status !== "ACTIVE" || (onLeave ?? (await isOnLeave(m.id, now)))) return { ok: false, reason: "בהיעדרות" };
  if (m.rankHolds.length) return { ok: false, reason: "קידום מעוכב" };
  const days = Math.floor((now.getTime() - m.rankSince.getTime()) / DAY);
  if (days < m.rank.minDaysForPromo) return { ok: false, reason: `עוד ${m.rank.minDaysForPromo - days} ימים` };
  if (m.activity !== "ACTIVE") return { ok: false, reason: `פעילות: ${ACTIVITY_LABEL[m.activity]}` };
  if (warningWeight(m.warnings, settings, now) > 0) return { ok: false, reason: "אזהרות פעילות" };
  // לא היה פעיל בשבועות האחרונים: לא מופיע כזכאי (קידום ידני עדיין אפשרי, עם אישור)
  const weeks = await promotionActivityCheck(m.discordId);
  if (!weeks.ok) return { ok: false, reason: `לא פעיל ב-${weeks.required} השבועות האחרונים` };
  return { ok: true, to: next.key };
}

/** האם זכאי לקידום, ואם לא: למה */
export async function promoStatus(discordId: string, now = new Date()): Promise<PromoState> {
  const [m, ranks, settings] = await Promise.all([
    prisma.staffMember.findUnique({ where: { discordId }, include: promoInclude(now) }),
    prisma.rankConfig.findMany(),
    getSettings(),
  ]);
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  return promoStateOf(m, ranks, settings, now);
}

/** כל מי שזכאי לקידום עכשיו (ראו promoStateOf). */
export async function eligibleForPromotion(now = new Date()): Promise<PromoCandidate[]> {
  const [members, ranks, settings] = await Promise.all([
    prisma.staffMember.findMany({ where: { status: "ACTIVE", notSlot: false, activity: "ACTIVE" }, include: promoInclude(now) }),
    prisma.rankConfig.findMany({ orderBy: { level: "asc" } }),
    getSettings(),
  ]);
  const out: PromoCandidate[] = [];
  for (const m of members) {
    const state = await promoStateOf(m, ranks, settings, now);
    if (!state.ok) continue;
    const next = ranks.find((r) => r.key === state.to)!;
    const days = Math.floor((now.getTime() - m.rankSince.getTime()) / DAY);
    out.push({ discordId: m.discordId, niceName: m.niceName, rankKey: m.rankKey, daysInRank: days, nextRank: next.key, note: next.promoNote });
  }
  return out;
}

export interface TimelineSegment {
  rankKey: string;
  rankName: string;
  from: Date;
  /** null = הדרגה הנוכחית */
  to: Date | null;
  days: number;
  current: boolean;
  by: string;
  source: Source;
}

const ACTIVITY_LABEL = { ACTIVE: "פעיל", PARTIAL: "פעיל חלקית", INACTIVE: "לא פעיל" } as const;

/** מעקב דרגה: כל הדרגות לאורך הזמן, כמה ימים בכל אחת, ומה עומד בין האדם לקידום הבא. */
export async function rankTimeline(discordId: string, now = new Date()) {
  const m = await prisma.staffMember.findUnique({
    where: { discordId },
    include: {
      rank: true,
      history: { orderBy: { changedAt: "asc" } },
      warnings: { where: { active: true } },
      rankHolds: { where: activeWhere(now), orderBy: { createdAt: "desc" } },
    },
  });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const [ranks, settings] = await Promise.all([prisma.rankConfig.findMany({ orderBy: { level: "asc" } }), getSettings()]);
  const name = (key: string) => ranks.find((r) => r.key === key)?.displayName ?? key;

  const segments: TimelineSegment[] = m.history.map((h, i) => {
    const next = m.history[i + 1];
    const to = next?.changedAt ?? null;
    return {
      rankKey: h.toRank, rankName: name(h.toRank), from: h.changedAt, to,
      days: Math.floor((+(to ?? now) - +h.changedAt) / DAY), current: !next, by: h.by, source: h.source,
    };
  });

  const next = ranks.find((r) => r.level > m.rank.level) ?? null;
  const daysInRank = Math.floor((+now - +m.rankSince) / DAY);
  const minDays = m.rank.minDaysForPromo;
  const hold = m.rankHolds[0] ?? null;
  const blockers: string[] = [];
  if (m.status === "REMOVED") blockers.push("הוסר מהצוות");
  if (m.notSlot) blockers.push("לא סלוט");
  if (m.activity !== "ACTIVE") blockers.push(`פעילות: ${ACTIVITY_LABEL[m.activity]}`);
  else {
    const weeks = await promotionActivityCheck(m.discordId);
    if (!weeks.ok) blockers.push(`לא פעיל ב-${weeks.required} השבועות האחרונים${weeks.text ? ` (${weeks.text})` : ""}`);
  }
  if (warningWeight(m.warnings, settings, now) > 0) blockers.push(`אזהרות פעילות: ${m.warnings.length}`);
  if (await isOnLeave(m.id, now)) blockers.push("בהיעדרות");
  if (hold) blockers.push(`הקידום מעוכב ${untilText(hold.expiresAt)} (${hold.reason})`);

  return {
    discordId: m.discordId,
    niceName: m.niceName,
    rankName: m.rank.displayName,
    joinedAt: m.joinedAt,
    segments,
    hold,
    promo: {
      nextRankKey: next?.key ?? null,
      nextRankName: next?.displayName ?? null,
      minDays,
      daysInRank,
      daysLeft: Math.max(0, minDays - daysInRank),
      eligibleAt: new Date(+m.rankSince + minDays * DAY),
      blockers,
      // הערות בלבד, לא חוסמות: אישור נדרש לדרגה הבאה, וקידום מוקדם רק בחריג
      note: next?.promoNote ?? null,
      earlyNote: next && daysInRank < minDays ? EARLY_PROMO_NOTE : null,
    },
  };
}

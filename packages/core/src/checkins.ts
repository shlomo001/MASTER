import { prisma } from "@ng/db";
import { routeMirror, type MirrorKind } from "./mirror.js";

/**
 * היסטוריית ההתפקדויות של אדם: כל מה שהוא מילא או השתתף בו, מכל הסוגים, בציר זמן אחד.
 * שיחות: מילא או נכח. הדרכות: העביר או מילא. צפיות בסיט: לקח.
 * אזהרות, אזהרות הנהלה, רשימה שחורה, קידומים והורדות: מהיומן, לפי מי שביצע, ורק מה שנחשב התפקדות
 * (אותו כלל של ההתפקדויות בשרת השני: שינוי דרגה בלי סיבה לא נחשב).
 * רישומים שהוסרו מהאתר לא מופיעים.
 */
export type CheckinKind = MirrorKind | "sits";

export interface Checkin {
  kind: CheckinKind;
  number: number | null;
  /** על מי ההתפקדות (חבר הצוות, ההלפר, מי שקיבל אזהרה). בהדרכה: הנבחנים */
  targets: string[];
  /** איך הוא קשור: מילא, נכח, העביר */
  role: "by" | "attended" | "trainer";
  subject: string;
  at: Date;
}

const AUDIT_ACTIONS = ["warn.give", "mgmt.warn.give", "blacklist.add", "staff.setrank", "staff.remove"];

const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));

export async function checkinsBy(discordId: string, limit = 1000): Promise<Checkin[]> {
  const [talks, trainings, sits, audits, ranks] = await Promise.all([
    prisma.staffTalk.findMany({
      where: { hiddenAt: null, OR: [{ by: discordId }, { attendees: { has: discordId } }] },
      orderBy: { createdAt: "desc" }, take: limit,
    }),
    prisma.training.findMany({
      where: { hiddenAt: null, OR: [{ by: discordId }, { trainerId: discordId }] },
      orderBy: { createdAt: "desc" }, take: limit,
    }),
    prisma.sitWatch.findMany({ where: { hiddenAt: null, takerId: discordId }, orderBy: { createdAt: "desc" }, take: limit }),
    prisma.auditLog.findMany({
      where: { actor: discordId, action: { in: AUDIT_ACTIONS } },
      orderBy: { createdAt: "desc" }, take: limit,
    }),
    prisma.rankConfig.findMany(),
  ]);
  const levels = Object.fromEntries(ranks.map((r) => [r.key, r.level]));
  const rankName = (k: unknown) => ranks.find((r) => r.key === k)?.displayName ?? str(k);

  const out: Checkin[] = [
    ...talks.map((t): Checkin => ({
      kind: "talks", number: t.number, targets: [t.discordId], role: t.by === discordId ? "by" : "attended",
      subject: t.subject, at: t.createdAt,
    })),
    ...trainings.map((t): Checkin => ({
      kind: "trainings", number: t.number, targets: t.trainees, role: t.trainerId === discordId ? "trainer" : "by",
      subject: t.subject, at: t.createdAt,
    })),
    ...sits.map((s): Checkin => ({
      kind: "sits", number: s.number, targets: [s.helperId], role: "by", subject: `${s.sits} סיטים`, at: s.createdAt,
    })),
  ];
  for (const a of audits) {
    const kind = routeMirror(a, levels);
    if (!kind) continue;
    const p = (a.payload ?? {}) as Record<string, unknown>;
    const subject = a.action === "staff.setrank" ? `${rankName(p.from)} ← ${rankName(p.to)} · ${str(p.reason)}`
      : a.action === "staff.remove" ? `הוסר מ-${rankName(p.rank)} · ${str(p.reason)}`
      : str(p.reason);
    out.push({
      kind, number: typeof p.number === "number" ? p.number : null, targets: a.target ? [a.target] : [], role: "by",
      subject, at: a.createdAt,
    });
  }
  return out.sort((x, y) => +y.at - +x.at).slice(0, limit);
}

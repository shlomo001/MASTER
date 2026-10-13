import { prisma, type WarningType } from "@ng/db";
import { audit } from "./audit.js";
import { assertCanActOn } from "./permissions.js";
import { computeScore, warningWeight } from "./score.js";
import { getSettings } from "./settings.js";
import { NgError, type Actor, type DiscordGateway } from "./types.js";

const DAY = 86_400_000;

export interface GiveWarningInput {
  discordId: string;
  type?: WarningType;
  reason: string;
  /** תאריך תפוגה מפורש. אם לא נתון: ברירת מחדל לפי סוג. null = ללא תפוגה. */
  expiresAt?: Date | null;
}

export async function giveWarning(actor: Actor, input: GiveWarningInput, gw?: DiscordGateway) {
  const member = await prisma.staffMember.findUnique({ where: { discordId: input.discordId } });
  if (!member) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  await assertCanActOn(actor, input.discordId);
  const settings = await getSettings();
  const type = input.type ?? "SINGLE";
  const days = settings.warnExpiryDays[type];
  const expiresAt =
    input.expiresAt !== undefined ? input.expiresAt : days === null ? null : new Date(Date.now() + days * DAY);
  const warning = await prisma.warning.create({
    data: { staffId: member.id, type, reason: input.reason, issuedBy: actor.id, expiresAt },
  });
  await audit(actor, "warn.give", input.discordId, { type, reason: input.reason, expiresAt });

  if (gw && settings.dm.warnGiven) {
    const ok = await gw.dm(
      input.discordId,
      `קיבלת אזהרה (${typeLabel(type)}): ${input.reason}` +
        (expiresAt ? `\nהאזהרה תרד ב-${fmt(expiresAt)}` : ""),
    );
    if (!ok) await gw.alert(`לא הצלחתי לשלוח DM על אזהרה אל <@${input.discordId}>`);
  }
  const summary = await warningSummary(input.discordId);
  if (gw && summary.weight >= settings.alertWeightThreshold) {
    await gw.alert(
      `⚠️ <@${input.discordId}> הגיע לסף אזהרות (משקל ${summary.weight}, ציון ${summary.score}). נדרשת החלטת הנהלה.`,
    );
  }
  return { warning, summary };
}

export async function removeWarning(actor: Actor, warningId: string, why?: string, gw?: DiscordGateway) {
  const w = await prisma.warning.findUnique({ where: { id: warningId }, include: { staff: true } });
  if (!w || !w.active) throw new NgError("האזהרה לא נמצאה או שכבר לא פעילה", "NOT_FOUND");
  await assertCanActOn(actor, w.staff.discordId);
  const updated = await prisma.warning.update({
    where: { id: warningId },
    data: { active: false, removedBy: actor.id, removedAt: new Date(), removeWhy: why },
  });
  await audit(actor, "warn.remove", w.staff.discordId, { warningId, why });
  const settings = await getSettings();
  if (gw && settings.dm.warnRemoved) await gw.dm(w.staff.discordId, `אזהרה (${typeLabel(w.type)}) הוסרה ממך.`);
  return updated;
}

export async function warningSummary(discordId: string, now = new Date()) {
  const m = await prisma.staffMember.findUnique({
    where: { discordId },
    include: { warnings: { where: { active: true } } },
  });
  if (!m) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  const settings = await getSettings();
  const weight = warningWeight(m.warnings, settings, now);
  const score = m.manualScore ?? computeScore(weight, settings.scoreThresholds);
  return { weight, score, active: m.warnings };
}

/** מסמן אזהרות שפג תוקפן. מחזיר את מה שירד. נקרא מהמתזמן היומי. */
export async function expireWarnings(gw?: DiscordGateway, now = new Date()) {
  const due = await prisma.warning.findMany({
    where: { active: true, expiresAt: { lte: now } },
    include: { staff: true },
  });
  const settings = await getSettings();
  for (const w of due) {
    await prisma.warning.update({
      where: { id: w.id },
      data: { active: false, removedAt: now, removedBy: "system", removeWhy: "expired" },
    });
    await audit({ id: "system", source: "SYSTEM" }, "warn.expire", w.staff.discordId, { warningId: w.id });
    if (gw && settings.dm.warnExpired) {
      await gw.dm(w.staff.discordId, `האזהרה (${typeLabel(w.type)}) שלך ירדה אוטומטית.`);
    }
  }
  return due;
}

/** תזכורת להנהלה על אזהרות שעומדות לרדת. כל אזהרה פעם אחת. */
export async function remindExpiring(gw: DiscordGateway, now = new Date()) {
  const settings = await getSettings();
  const horizon = new Date(now.getTime() + settings.expiryReminderDays * DAY);
  const soon = await prisma.warning.findMany({
    where: { active: true, expiresAt: { gt: now, lte: horizon } },
    include: { staff: true },
  });
  let sent = 0;
  for (const w of soon) {
    const key = `warn-expiring:${w.id}`;
    const exists = await prisma.notificationLog.findUnique({ where: { key } });
    if (exists) continue;
    await prisma.notificationLog.create({ data: { key } });
    await gw.alert(`⏳ אזהרה של <@${w.staff.discordId}> (${typeLabel(w.type)}) יורדת ב-${fmt(w.expiresAt!)}`);
    sent++;
  }
  return sent;
}

export function typeLabel(t: WarningType): string {
  return t === "SINGLE" ? "רגילה" : t === "DOUBLE" ? "כפולה" : "לפני העפה";
}

function fmt(d: Date): string {
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
}

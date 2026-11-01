import { prisma, type WarningType } from "@ng/db";
import { audit } from "./audit.js";
import { when } from "./notice.js";
import { notifyOnce } from "./notifications.js";
import { assertCanActOn } from "./permissions.js";
import { computeScore, SCORE_LABELS, warningWeight } from "./score.js";
import { getSettings } from "./settings.js";
import { NgError, type Actor, type DiscordGateway } from "./types.js";

const DAY = 86_400_000;

export interface GiveWarningInput {
  discordId: string;
  type?: WarningType;
  reason: string;
  detail?: string;
  notes?: string;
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
    data: { staffId: member.id, type, reason: input.reason, detail: input.detail, notes: input.notes, issuedBy: actor.id, expiresAt },
  });
  await audit(actor, "warn.give", input.discordId, {
    number: warning.number, type, reason: input.reason, expiresAt, rank: member.rankKey,
    ...(input.detail ? { detail: input.detail } : {}), ...(input.notes ? { notes: input.notes } : {}),
  });

  if (gw && settings.dm.warnGiven) {
    const ok = await gw.dm(input.discordId, {
      tone: "warning",
      title: "⚠️ נרשמה לך אזהרה",
      description: "נרשמה לך אזהרה בצוות. אם יש לך שאלה לגביה, אפשר לפנות להנהלה.",
      fields: [
        { name: "סוג", value: typeLabel(type), inline: true },
        { name: "בתוקף עד", value: expiresAt ? when(expiresAt) : "ללא תפוגה", inline: true },
        { name: "סיבה", value: input.reason },
      ],
    });
    if (!ok) {
      await gw.alert({
        tone: "warning",
        title: "📭 לא ניתן לשלוח הודעה פרטית",
        description: `ההודעה על האזהרה לא נמסרה ל-<@${input.discordId}>, כנראה כי ההודעות הפרטיות שלו חסומות. מומלץ לעדכן אותו ישירות.`,
      });
    }
  }
  const summary = await warningSummary(input.discordId);
  if (gw && summary.weight >= settings.alertWeightThreshold) {
    await gw.alert({
      tone: "danger",
      title: "🚨 הגעה לסף האזהרות",
      description: `<@${input.discordId}> הגיע לסף האזהרות שנקבע. נדרשת החלטת הנהלה.`,
      fields: [
        { name: "משקל אזהרות", value: String(summary.weight), inline: true },
        { name: "ציון", value: SCORE_LABELS[summary.score] ?? String(summary.score), inline: true },
        { name: "אזהרות פעילות", value: String(summary.active.length), inline: true },
      ],
    });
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
  await audit(actor, "warn.remove", w.staff.discordId, { number: w.number, type: w.type, reason: w.reason, why });
  const settings = await getSettings();
  if (gw && settings.dm.warnRemoved) {
    await gw.dm(w.staff.discordId, {
      tone: "success",
      title: "✅ אזהרה הוסרה",
      description: "אחת האזהרות שלך הוסרה מהרישום.",
      fields: [{ name: "סוג", value: typeLabel(w.type), inline: true }, { name: "האזהרה", value: w.reason }],
    });
  }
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
    await audit({ id: "system", source: "SYSTEM" }, "warn.expire", w.staff.discordId, { number: w.number, type: w.type, reason: w.reason });
    if (gw && settings.dm.warnExpired) {
      await gw.dm(w.staff.discordId, {
        tone: "success",
        title: "⌛ תוקף אזהרה הסתיים",
        description: "תוקף האזהרה הסתיים, והיא הוסרה מהרישום שלך אוטומטית.",
        fields: [{ name: "סוג", value: typeLabel(w.type), inline: true }, { name: "האזהרה", value: w.reason }],
      });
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
    if (!(await notifyOnce(`warn-expiring:${w.id}`))) continue;
    await gw.alert({
      tone: "info",
      title: "⏳ אזהרה עומדת לפוג",
      description: `האזהרה של <@${w.staff.discordId}> תפוג בקרוב ותוסר אוטומטית.`,
      fields: [
        { name: "סוג", value: typeLabel(w.type), inline: true },
        { name: "פוקעת", value: when(w.expiresAt!), inline: true },
        { name: "האזהרה", value: w.reason },
      ],
    });
    sent++;
  }
  return sent;
}

export function typeLabel(t: WarningType): string {
  return t === "SINGLE" ? "רגילה" : t === "DOUBLE" ? "כפולה" : "לפני העפה";
}

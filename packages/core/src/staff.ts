import { addTraining, promotionTraining } from "./talks.js";
import { prisma, type Activity, type Prisma, type StaffMember } from "@ng/db";
import { audit } from "./audit.js";
import { assertCanActOn, assertCanGrantRank } from "./permissions.js";
import type { RoleLevel } from "./lock.js";
import { assertNotBlacklisted } from "./blacklist.js";
import { activeRankHold } from "./rankHold.js";
import { promotionActivityCheck, type PromoActivityCheck } from "./activity.js";
import { untilText } from "./duration.js";
import { getSettings } from "./settings.js";
import { deleteUserSessions } from "./sessions.js";
import { NgError, type Actor, type DiscordGateway, type SyncResult } from "./types.js";

export interface AddStaffInput {
  discordId: string;
  niceName: string;
  rankKey: string;
  /** תאריך כניסה לצוות. אם חסר: עכשיו */
  joinedAt?: Date;
  /** מתי קיבל את הדרגה הנוכחית. אם חסר: עכשיו */
  rankSince?: Date;
  /** חדר אישי קיים לקשר אליו (במקום ליצור חדש) */
  personalChannelId?: string;
  activity?: Activity;
  notSlot?: boolean;
  notSlotReason?: string;
  /** ייבוא של מי שכבר בצוות בשרת (/sync): בלי הודעת "ברוך הבא" */
  imported?: boolean;
}

async function requireRank(key: string) {
  const r = await prisma.rankConfig.findUnique({ where: { key } });
  if (!r) throw new NgError(`דרגה לא קיימת: ${key}`, "NOT_FOUND");
  return r;
}

async function requireStaff(discordId: string) {
  const s = await prisma.staffMember.findUnique({ where: { discordId }, include: { rank: true } });
  if (!s) throw new NgError("חבר הצוות לא נמצא", "NOT_FOUND");
  return s;
}

export async function addStaff(actor: Actor, input: AddStaffInput, gw?: DiscordGateway, opts: { level?: RoleLevel } = {}) {
  const rank = await requireRank(input.rankKey);
  await assertCanGrantRank(actor, rank, input.discordId, opts.level);
  // כל דרך כניסה לצוות (פקודה, ייבוא, רול, אתר) עוברת כאן
  await assertNotBlacklisted(input.discordId);
  const existing = await prisma.staffMember.findUnique({ where: { discordId: input.discordId } });
  if (existing && existing.status !== "REMOVED") throw new NgError("האדם כבר בצוות", "CONFLICT");
  const now = new Date();
  const data = {
    niceName: input.niceName,
    rankKey: input.rankKey,
    joinedAt: input.joinedAt ?? now,
    rankSince: input.rankSince ?? now,
    ...(input.personalChannelId ? { personalChannelId: input.personalChannelId } : {}),
    activity: input.activity ?? "INACTIVE",
    notSlot: input.notSlot ?? false,
    notSlotReason: input.notSlotReason,
    status: "ACTIVE" as const,
  };
  const member = existing
    ? await prisma.staffMember.update({ where: { id: existing.id }, data })
    : await prisma.staffMember.create({ data: { discordId: input.discordId, ...data } });
  await prisma.rankHistory.create({
    data: { staffId: member.id, toRank: input.rankKey, changedAt: data.rankSince, by: actor.id, source: actor.source },
  });
  await audit(actor, "staff.add", input.discordId, { rank: input.rankKey, ...(input.imported ? { via: "import" } : {}) });
  const sync = gw ? await gw.syncMember(input.discordId) : undefined;
  return { member, sync };
}

export async function setRank(
  actor: Actor,
  discordId: string,
  rankKey: string,
  gw?: DiscordGateway,
  opts: {
    skipPermission?: boolean; at?: Date;
    /** קידום של מי שלא היה פעיל בשבועות האחרונים: בלי אישור נזרקת שגיאת NEEDS_CONFIRM */
    confirmInactive?: boolean;
    /** הגובה של המבצע לפי הרולים בדיסקורד */
    level?: RoleLevel;
    reason?: string;
    notes?: string;
  } = {},
) {
  const at = opts.at ?? new Date();
  const [member, rank] = await Promise.all([requireStaff(discordId), requireRank(rankKey)]);
  if (member.rankKey === rankKey) throw new NgError("האדם כבר בדרגה הזו", "CONFLICT");
  // עיכוב דרגה חוסם רק העלאה. הורדה מותרת
  if (rank.level > member.rank.level) {
    const hold = await activeRankHold(member.id);
    if (hold) throw new NgError(`הקידום של <@${discordId}> מעוכב (#${hold.number}) ${untilText(hold.expiresAt)}. סיבה: ${hold.reason}`, "FORBIDDEN");
  }
  if (!opts.skipPermission) {
    await assertCanActOn(actor, discordId);
    await assertCanGrantRank(actor, rank, discordId, opts.level);
  }
  // קידום של מי שלא היה פעיל: לא נחסם, אבל דורש אישור מפורש של מי שמקדם
  let inactive: PromoActivityCheck | null = null;
  if (rank.level > member.rank.level) {
    const check = await promotionActivityCheck(discordId);
    if (!check.ok) {
      if (!opts.confirmInactive) {
        throw new NgError(
          `${member.niceName} לא היה פעיל ב-${check.required} השבועות האחרונים${check.text ? ` (${check.text})` : ""}. לקדם בכל זאת?`,
          "NEEDS_CONFIRM",
        );
      }
      inactive = check;
    }
  }
  // קידום לפני זמן המינימום בדרגה הקודמת: מסומן, ונשלח גם לערוץ החריגים
  const daysInRank = Math.floor((+at - +member.rankSince) / 86_400_000);
  const early = rank.level > member.rank.level && daysInRank < member.rank.minDaysForPromo
    ? { early: { daysInRank, minDays: member.rank.minDaysForPromo } } : {};
  const override = inactive ? { inactiveOverride: { weeks: inactive.required, details: inactive.text } } : {};
  // הדרגה, ההיסטוריה והיומן: הכול או כלום
  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.staffMember.update({
      where: { id: member.id },
      data: { rankKey, rankSince: at, status: "ACTIVE" },
    });
    await tx.rankHistory.create({
      data: { staffId: member.id, fromRank: member.rankKey, toRank: rankKey, changedAt: at, by: actor.id, source: actor.source, reason: opts.reason, notes: opts.notes },
    });
    await audit(actor, "staff.setrank", discordId, {
      from: member.rankKey, to: rankKey, ...early, ...override,
      ...(opts.reason ? { reason: opts.reason } : {}), ...(opts.notes ? { notes: opts.notes } : {}),
    }, tx);
    // רול שניתן ידנית בדיסקורד מגיע בשם "system": אין מי שקידם, ולכן בלי הדרכה
    if (rank.level > member.rank.level && /^\d{17,20}$/.test(actor.id)) {
      await addTraining(actor, promotionTraining(actor.id, discordId, rank.displayName), tx);
    }
    return u;
  });
  const sync = gw ? await gw.syncMember(discordId) : undefined;
  return { member: updated, rank, from: member.rank, sync, inactive };
}

export async function setNiceName(actor: Actor, discordId: string, niceName: string, gw?: DiscordGateway) {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const updated = await prisma.staffMember.update({ where: { id: m.id }, data: { niceName } });
  await audit(actor, "staff.name", discordId, { from: m.niceName, to: niceName });
  const sync = gw ? await gw.syncMember(discordId) : undefined;
  return { member: updated, sync };
}

export async function setActivity(actor: Actor, discordId: string, activity: Activity) {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const updated = await prisma.staffMember.update({ where: { id: m.id }, data: { activity } });
  await audit(actor, "staff.activity", discordId, { from: m.activity, to: activity });
  return updated;
}

export async function setNotSlot(actor: Actor, discordId: string, notSlot: boolean, reason?: string) {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const updated = await prisma.staffMember.update({
    where: { id: m.id },
    data: { notSlot, notSlotReason: notSlot ? reason ?? m.notSlotReason : null },
  });
  await audit(actor, "staff.notslot", discordId, { notSlot, reason });
  return updated;
}

export async function addNote(actor: Actor, discordId: string, text: string) {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const note = await prisma.staffNote.create({ data: { staffId: m.id, text, by: actor.id } });
  await audit(actor, "staff.note", discordId, { text });
  return note;
}

/** הסרה מהצוות. החדר לא נוגעים בו כאן, הבוט שואל אישור. ההיסטוריה נשמרת. */
/** then: מה שחייב לקרות יחד עם ההסרה, למשל הפעולה בתור שמוציאה אותו מדיסקורד */
/** details: מה שנכנס להתפקדות ההורדות. בהסרה אוטומטית אין טופס, ולכן אופציונלי */
export async function removeStaff(
  actor: Actor, discordId: string, then?: (tx: Prisma.TransactionClient) => Promise<unknown>,
  details: { newRole?: string; reason?: string; notes?: string } = {},
): Promise<StaffMember> {
  const m = await requireStaff(discordId);
  await assertCanActOn(actor, discordId);
  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.staffMember.update({ where: { id: m.id }, data: { status: "REMOVED" } });
    await audit(actor, "staff.remove", discordId, { rank: m.rankKey, ...details }, tx);
    await then?.(tx);
    return u;
  });
  // מי שהוסר מתנתק מהאתר. אם יש לו הרשאה אחרת, יתחבר מחדש
  await deleteUserSessions(discordId);
  return updated;
}

export type { SyncResult };

/** הודעה פרטית על שינוי דרגה (אם לא כובתה בהגדרות). משמש את הבוט ואת האתר. */
export async function notifyRankChange(gw: DiscordGateway, discordId: string, from: string, to: string) {
  if (!(await getSettings()).dm.rankChanged) return;
  await gw.dm(discordId, {
    tone: "info",
    title: "📈 הדרגה שלך בצוות עודכנה",
    description: "הדרגה שלך עודכנה. הכינוי, הרולים והחדר האישי שלך מתעדכנים בהתאם.",
    fields: [{ name: "דרגה קודמת", value: from, inline: true }, { name: "דרגה חדשה", value: to, inline: true }],
  });
}

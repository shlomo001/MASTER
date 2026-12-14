import { Prisma, prisma, type TalkNeed } from "@ng/db";
import { getActivityPeriod, importBlockedByLiveRead } from "./activity.js";
import { audit } from "./audit.js";
import { startOfIsraelWeek } from "./dates.js";
import { enqueue } from "./queue.js";
import { isActiveWarning, warningWeight } from "./score.js";
import { getSettings } from "./settings.js";
import { currentSitWeek } from "./sits.js";
import { addTalk } from "./talks.js";
import { NgError, type Actor } from "./types.js";
import type { Notice } from "./notice.js";

/**
 * "צריכים שיחה": חברי צוות שההנהלה צריכה לדבר איתם.
 * אחרי שנסגר שבוע, כל מי שלא עבר מינימום נוסף לבד. אפשר גם להוסיף ידנית.
 * "חמור" (למעלה ברשימה): X שבועות ברצף בלי מינימום (בהגדרות, בהתחלה 2), אזהרות פעילות במשקל 2 ומעלה, או אזהרת "לפני הסרה" פעילה.
 * רק אזהרות פעילות נספרות: אזהרה שפגה או שהוסרה לא נחשבת. שום רשומה לא נמחקת: שיחה שהתקיימה נשמרת, וביטול רק מסתיר.
 */

export const TALK_REASON_MAX = 500;
export const TALK_PLAN_MAX = 1000;
export const TALK_OUTCOME_MAX = 1000;
export const TALK_CANCEL_MAX = 300;

/** משקל אזהרות פעילות שממנו זה "חמור" */
const SERIOUS_WEIGHT = 2;
/** כמה שבועות אחורה בודקים רצף */
const STREAK_LOOKBACK = 8;
/** השבוע שהיה פעיל כשהמערכת התחילה. שבועות שנסגרו לפניו לא נוספים */
const FROM_KEY = "talkNeedsFrom";

export type TalkVia = "web" | "discord";

const passed = (w: { reports: number; tickets: number; minReports: number; minTickets: number }) =>
  w.reports >= w.minReports && w.tickets >= w.minTickets;

const refreshBoard = (tx: Prisma.TransactionClient, repost = false) => enqueue("talk_board", { repost }, tx);

/** הסיבה האוטומטית, למשל "לא עבר מינימום: 12/30 טיקטים · שבועיים ברצף · אזהרה פעילה אחת" */
function autoReason(
  w: { reports: number; tickets: number; minReports: number; minTickets: number },
  streak: number, activeWarnings: number, preRemoval: boolean,
) {
  const missing = [
    w.minReports && w.reports < w.minReports ? `${w.reports}/${w.minReports} רפורטים` : null,
    w.minTickets && w.tickets < w.minTickets ? `${w.tickets}/${w.minTickets} טיקטים` : null,
  ].filter(Boolean).join(", ");
  return [
    `לא עבר מינימום: ${missing}`,
    streak >= 2 ? `${streak === 2 ? "שבועיים" : `${streak} שבועות`} ברצף` : null,
    activeWarnings ? (activeWarnings === 1 ? "אזהרה פעילה אחת" : `${activeWarnings} אזהרות פעילות`) : null,
    preRemoval ? 'אזהרת "לפני הסרה"' : null,
  ].filter(Boolean).join(" · ");
}

/**
 * מוסיף את מי שלא עבר מינימום בשבוע שנסגר. כל שבוע פעם אחת בלבד (גם כשרצים במקביל).
 * מי שכבר ממתין לא נוסף שוב: רק עולה ל"חמור" אם צריך, והסיבה מתעדכנת. null = השבוע כבר טופל.
 */
export async function queueWeek(weekStart: Date, now = new Date()) {
  const [rows, earlier, settings] = await Promise.all([
    prisma.activityWeek.findMany({
      where: { weekStart },
      include: { staff: { include: { rank: true, warnings: { where: { active: true } } } } },
    }),
    prisma.activityWeek.findMany({
      where: { weekStart: { lt: weekStart } }, distinct: ["weekStart"], orderBy: { weekStart: "desc" }, take: STREAK_LOOKBACK, select: { weekStart: true },
    }),
    getSettings(),
  ]);
  const failed = rows.filter((w) => !w.onLeave && w.staff.status !== "REMOVED" && !w.staff.notSlot && !passed(w));
  // הרצף: השבועות שלפני, לפי הסדר. שבוע שעבר, שבוע בהיעדרות או שבוע בלי נתונים שוברים אותו
  const before = await prisma.activityWeek.findMany({
    where: { staffId: { in: failed.map((w) => w.staffId) }, weekStart: { in: earlier.map((e) => e.weekStart) } },
  });
  const candidates = failed.map((w) => {
    let streak = 1;
    for (const { weekStart: ws } of earlier) {
      const prev = before.find((b) => b.staffId === w.staffId && +b.weekStart === +ws);
      if (!prev || prev.onLeave || passed(prev)) break;
      streak++;
    }
    const active = w.staff.warnings.filter((x) => isActiveWarning(x, now));
    const preRemoval = active.some((x) => x.type === "PRE_REMOVAL");
    const serious = streak >= settings.talkNeeds.seriousWeeks || warningWeight(active, settings, now) >= SERIOUS_WEIGHT || preRemoval;
    return { discordId: w.staff.discordId, serious, reason: autoReason(w, streak, active.length, preRemoval) };
  });

  const key = `talk-needs:${weekStart.toISOString()}`;
  try {
    return await prisma.$transaction(async (tx) => {
      // הרישום של השבוע באותה טרנזקציה: כישלון באמצע לא משאיר שבוע שסומן ולא טופל
      await tx.notificationLog.create({ data: { key } });
      let added = 0, updated = 0;
      for (const c of candidates) {
        const cur = await tx.talkNeed.findFirst({ where: { discordId: c.discordId, status: "OPEN" } });
        if (cur) {
          // סיבה אוטומטית שאף אחד לא ערך מתחלפת. מה שמנהל כתב (בהוספה ידנית או בעריכה) נשאר, והסיבה של השבוע נוספת אחריו
          const reason = (cur.auto ? c.reason : `${cur.reason} · ${c.reason}`).slice(0, TALK_REASON_MAX);
          await tx.talkNeed.update({ where: { id: cur.id }, data: { reason, serious: cur.serious || c.serious, updatedBy: "system" } });
          updated++;
        } else {
          await tx.talkNeed.create({ data: { discordId: c.discordId, weekStart, auto: true, serious: c.serious, reason: c.reason, createdBy: "system", updatedBy: "system" } });
          added++;
        }
      }
      if (candidates.length) {
        await audit({ id: "system", source: "SYSTEM" }, "talkneed.auto", undefined, { weekStart: weekStart.toISOString(), added, updated }, tx);
        await refreshBoard(tx, true);
      }
      return { weekStart, added, updated };
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return null;
    throw e;
  }
}

/**
 * נקרא מהבוט כל כמה דקות: אם נסגר שבוע שעוד לא טופל, מוסיף.
 * שבוע שנסגר = השבוע האחרון שיש בו נתוני פעילות, לפני השבוע שרץ עכשיו (מאיפוס לאיפוס, או מיום ראשון).
 * בפעם הראשונה נשמר השבוע שרץ, ושבועות שנסגרו לפניו לא נוספים.
 * כבוי בהגדרות: לא מוסיפים, ונקודת ההתחלה זזה לשבוע שרץ. כשמפעילים שוב, מתחילים מהאיפוס הבא ולא מהשבועות שעברו בינתיים.
 */
export async function runClosedWeek(now = new Date()) {
  const current = await currentSitWeek(now);
  if (!(await getSettings()).talkNeeds.enabled) {
    const value = current.toISOString();
    await prisma.setting.upsert({ where: { key: FROM_KEY }, create: { key: FROM_KEY, value }, update: { value } });
    return null;
  }
  await prisma.setting.createMany({ data: [{ key: FROM_KEY, value: current.toISOString() }], skipDuplicates: true });
  const from = new Date(String((await prisma.setting.findUniqueOrThrow({ where: { key: FROM_KEY } })).value));
  const closed = await prisma.activityWeek.findFirst({ where: { weekStart: { lt: current, gte: from } }, orderBy: { weekStart: "desc" }, select: { weekStart: true } });
  if (!closed) return null;
  return queueWeek(closed.weekStart, now);
}

async function requireOpen(id: string): Promise<TalkNeed> {
  const t = await prisma.talkNeed.findUnique({ where: { id } });
  if (!t || t.status === "CANCELLED") throw new NgError("הרשומה לא נמצאה", "NOT_FOUND");
  if (t.status !== "OPEN") throw new NgError(`כבר סומן שהשיחה התקיימה (#${t.number})`, "CONFLICT");
  return t;
}

const required = (v: string | undefined, max: number, what: string) => {
  const s = (v ?? "").trim();
  if (!s) throw new NgError(`צריך לכתוב ${what}`);
  if (s.length > max) throw new NgError(`${what} ארוך מדי (עד ${max} תווים)`);
  return s;
};
const optional = (v: string | undefined, max: number, what: string) => {
  const s = (v ?? "").trim();
  if (s.length > max) throw new NgError(`${what} ארוך מדי (עד ${max} תווים)`);
  return s;
};

export interface TalkNeedInput { discordId: string; reason: string; plan?: string; serious?: boolean }

/** הוספה ידנית של חבר צוות (לא מי שהוסר). מי שכבר ממתין לא נוסף פעמיים */
export async function addTalkNeed(actor: Actor, input: TalkNeedInput) {
  const reason = required(input.reason, TALK_REASON_MAX, "סיבה");
  const plan = optional(input.plan, TALK_PLAN_MAX, "התוכנית");
  const m = await prisma.staffMember.findUnique({ where: { discordId: input.discordId } });
  if (!m || m.status === "REMOVED") throw new NgError(`<@${input.discordId}> לא חבר צוות`, "NOT_FOUND");
  const cur = await prisma.talkNeed.findFirst({ where: { discordId: input.discordId, status: "OPEN" } });
  if (cur) throw new NgError(`${m.niceName} כבר ממתין לשיחה (#${cur.number})`, "CONFLICT");
  return prisma.$transaction(async (tx) => {
    const t = await tx.talkNeed.create({
      data: { discordId: input.discordId, reason, plan, serious: !!input.serious, createdBy: actor.id, updatedBy: actor.id },
    });
    await audit(actor, "talkneed.add", input.discordId, { number: t.number, serious: t.serious }, tx);
    await refreshBoard(tx);
    return t;
  });
}

/** עדכון הסיבה, התוכנית או "חמור". רק כל עוד ממתין */
export async function updateTalkNeed(actor: Actor, id: string, patch: { reason?: string; plan?: string; serious?: boolean }) {
  const t = await requireOpen(id);
  const data = {
    ...(patch.reason !== undefined ? { reason: required(patch.reason, TALK_REASON_MAX, "סיבה") } : {}),
    ...(patch.plan !== undefined ? { plan: optional(patch.plan, TALK_PLAN_MAX, "התוכנית") } : {}),
    ...(patch.serious !== undefined ? { serious: patch.serious } : {}),
  };
  const changed = Object.keys(data).filter((k) => data[k as keyof typeof data] !== t[k as keyof typeof data]);
  if (!changed.length) return t;
  return prisma.$transaction(async (tx) => {
    // סיבה שמנהל ערך כבר לא "אוטומטית": בשבוע הבא היא נשמרת, והסיבה החדשה נוספת אחריה
    const u = await tx.talkNeed.update({ where: { id }, data: { ...data, ...(changed.includes("reason") ? { auto: false } : {}), updatedBy: actor.id } });
    await audit(actor, "talkneed.update", t.discordId, { number: t.number, changed }, tx);
    await refreshBoard(tx);
    return u;
  });
}

/** עד כמה אנשים מההנהלה נכחו (כמו ב-/talk add) */
export const TALK_ATTENDEES_MAX = 30;
/** נושא ההתפקדות: הסיבה, עד האורך של /talk add */
const SUBJECT_MAX = 300;

/**
 * השיחה התקיימה: מה יצא ממנה (חובה). פעם אחת בלבד, גם כששניים מסמנים בו זמנית.
 * נרשמת גם התפקדות שיחה, כמו /talk add (עמוד ההתפקדויות והשרת השני): הנושא הוא הסיבה, וההערות הן מה שיצא.
 * attendees: מי מההנהלה נכח. ריק = רק מי שסימן.
 */
export async function completeTalkNeed(actor: Actor, id: string, outcome: string, via: TalkVia, attendees: string[] = []) {
  const text = required(outcome, TALK_OUTCOME_MAX, "מה יצא מהשיחה");
  const present = [...new Set(attendees.length ? attendees : [actor.id])];
  if (present.length > TALK_ATTENDEES_MAX) throw new NgError(`אפשר לציין עד ${TALK_ATTENDEES_MAX} אנשים שנכחו`);
  if (present.some((p) => !/^\d{17,20}$/.test(p))) throw new NgError("מי שנכח: צריך תיוגים או מזהים של דיסקורד");
  const t = await requireOpen(id);
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.talkNeed.updateMany({
      where: { id, status: "OPEN" },
      data: { status: "DONE", outcome: text, doneBy: actor.id, doneAt: new Date(), doneVia: via, updatedBy: actor.id },
    });
    if (!count) throw new NgError(`כבר סומן שהשיחה התקיימה (#${t.number})`, "CONFLICT");
    const talk = await addTalk(actor, { discordId: t.discordId, subject: t.reason.slice(0, SUBJECT_MAX), attendees: present, notes: text }, tx);
    await audit(actor, "talkneed.done", t.discordId, { number: t.number, via, talk: talk.number }, tx);
    await refreshBoard(tx);
    return { ...(await tx.talkNeed.findUniqueOrThrow({ where: { id } })), talkNumber: talk.number };
  });
}

/** ביטול (נוסף בטעות): מוסתר מהרשימה, והרשומה נשמרת */
export async function cancelTalkNeed(actor: Actor, id: string, why: string) {
  const text = required(why, TALK_CANCEL_MAX, "סיבה לביטול");
  const t = await requireOpen(id);
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.talkNeed.updateMany({
      where: { id, status: "OPEN" },
      data: { status: "CANCELLED", cancelledBy: actor.id, cancelledAt: new Date(), cancelWhy: text, updatedBy: actor.id },
    });
    if (!count) throw new NgError(`כבר סומן שהשיחה התקיימה (#${t.number})`, "CONFLICT");
    await audit(actor, "talkneed.cancel", t.discordId, { number: t.number, why: text }, tx);
    await refreshBoard(tx);
  });
}

// ---------- תזכורת בהודעה פרטית ----------

/** עד כמה זמן קדימה אפשר לקבוע תזכורת */
export const TALK_REMIND_MAX_DAYS = 180;
const DAY_MS = 86_400_000;

/**
 * קביעת תזכורת (או ביטולה, at = null). בזמן שנקבע הבוט שולח הודעה פרטית למי שקבע אותה,
 * פעם אחת, וכל עוד השיחה עדיין ממתינה. קביעה מחדש מחליפה את הקודמת.
 */
export async function setTalkReminder(actor: Actor, id: string, at: Date | null, now = new Date()) {
  const t = await requireOpen(id);
  if (at) {
    if (Number.isNaN(+at)) throw new NgError("מועד התזכורת לא תקין");
    if (+at <= +now + 60_000) throw new NgError("מועד התזכורת צריך להיות בעתיד");
    if (+at > +now + TALK_REMIND_MAX_DAYS * DAY_MS) throw new NgError(`אפשר לקבוע תזכורת עד ${TALK_REMIND_MAX_DAYS} ימים קדימה`);
  } else if (!t.remindAt) return t;
  return prisma.$transaction(async (tx) => {
    const u = await tx.talkNeed.update({
      where: { id },
      data: { remindAt: at, remindTo: at ? actor.id : null, remindedAt: null, updatedBy: actor.id },
    });
    await audit(actor, "talkneed.remind", t.discordId, { number: t.number, at: at?.toISOString() ?? null }, tx);
    return u;
  });
}

/**
 * נקרא מהבוט כל כמה דקות: תזכורות שהגיע זמנן. כל אחת נשלחת פעם אחת (גם כששני תהליכים רצים),
 * דרך התור, כך שכישלון זמני בדיסקורד ינוסה שוב. שיחה שכבר התקיימה או בוטלה לא מזכירה.
 */
export async function sendDueTalkReminders(now = new Date()) {
  const due = await prisma.talkNeed.findMany({ where: { status: "OPEN", remindedAt: null, remindTo: { not: null }, remindAt: { lte: now } } });
  if (!due.length) return 0;
  const staff = await prisma.staffMember.findMany({ where: { discordId: { in: due.map((t) => t.discordId) } }, include: { rank: true } });
  let sent = 0;
  for (const t of due) {
    const m = staff.find((x) => x.discordId === t.discordId);
    const ok = await prisma.$transaction(async (tx) => {
      const { count } = await tx.talkNeed.updateMany({ where: { id: t.id, status: "OPEN", remindedAt: null, remindAt: t.remindAt }, data: { remindedAt: now } });
      if (!count) return false;
      const message: Notice = {
        tone: t.serious ? "danger" : "warning",
        title: `⏰ תזכורת: שיחה עם ${m?.niceName ?? "חבר צוות"}`,
        description: `ביקשת תזכורת לשיחה עם <@${t.discordId}>. היא עדיין ממתינה ב"צריכים שיחה".`,
        fields: [
          ...(m ? [{ name: "דרגה", value: m.rank.displayName, inline: true }] : []),
          { name: "רשומה", value: `#${t.number}${t.serious ? " · חמור" : ""}`, inline: true },
          { name: "סיבה", value: t.reason.slice(0, 1000) },
          ...(t.plan ? [{ name: "תוכנית לשיחה", value: t.plan.slice(0, 1000) }] : []),
        ],
      };
      await enqueue("dm", { discordId: t.remindTo, message }, tx);
      return true;
    });
    if (ok) sent++;
  }
  return sent;
}

export interface TalkNeedView {
  id: string; number: number; discordId: string;
  niceName: string | null; rankKey: string | null; rankName: string | null; rankLevel: number;
  serious: boolean; auto: boolean; weekStart: Date | null; reason: string; plan: string;
  status: TalkNeed["status"]; outcome: string | null; doneBy: string | null; doneAt: Date | null; doneVia: string | null;
  createdBy: string; createdAt: Date;
  /** תזכורת שעוד לא נשלחה: מתי ולמי */
  remindAt: Date | null; remindTo: string | null;
}

async function views(rows: TalkNeed[]): Promise<TalkNeedView[]> {
  const staff = await prisma.staffMember.findMany({ where: { discordId: { in: rows.map((r) => r.discordId) } }, include: { rank: true } });
  return rows.map((r) => {
    const m = staff.find((s) => s.discordId === r.discordId);
    return {
      id: r.id, number: r.number, discordId: r.discordId,
      niceName: m?.niceName ?? null, rankKey: m?.rankKey ?? null, rankName: m?.rank.displayName ?? null, rankLevel: m?.rank.level ?? 0,
      serious: r.serious, auto: r.auto, weekStart: r.weekStart, reason: r.reason, plan: r.plan,
      status: r.status, outcome: r.outcome, doneBy: r.doneBy, doneAt: r.doneAt, doneVia: r.doneVia, createdBy: r.createdBy, createdAt: r.createdAt,
      remindAt: r.remindedAt ? null : r.remindAt, remindTo: r.remindedAt ? null : r.remindTo,
    };
  });
}

/** תחילת השבוע הנוכחי: האיפוס האחרון כשהטבלאות נקראות אוטומטית, אחרת יום ראשון */
async function weekBegan(now: Date) {
  const period = (await importBlockedByLiveRead()) ? await getActivityPeriod() : null;
  return period ? new Date(period.start) : startOfIsraelWeek(now);
}

/** הרשימה: החמורים, אחריהם הממתינים מהדרגה הגבוהה לנמוכה, ומי שעבר שיחה השבוע */
export async function talkNeedList(now = new Date()) {
  const since = await weekBegan(now);
  const [open, done] = await Promise.all([
    prisma.talkNeed.findMany({ where: { status: "OPEN" }, orderBy: { number: "asc" } }).then(views),
    prisma.talkNeed.findMany({ where: { status: "DONE", doneAt: { gte: since } }, orderBy: { doneAt: "asc" } }).then(views),
  ]);
  open.sort((a, b) => Number(b.serious) - Number(a.serious) || b.rankLevel - a.rankLevel || a.number - b.number);
  done.sort((a, b) => b.rankLevel - a.rankLevel || +a.doneAt! - +b.doneAt!);
  return { open, done, since };
}
export type TalkNeedList = Awaited<ReturnType<typeof talkNeedList>>;

/** כל מה שנדרש עם חבר צוות (בלי מה שבוטל), מהחדש לישן. לעמוד שלו בהנהלה */
export async function memberTalkNeeds(discordId: string, limit = 20) {
  return views(await prisma.talkNeed.findMany({
    where: { discordId, status: { not: "CANCELLED" } }, orderBy: { createdAt: "desc" }, take: limit,
  }));
}

/** רשומה אחת שעדיין ממתינה, לחלון "מה יצא מהשיחה" בדיסקורד */
export const openTalkNeed = (id: string) => prisma.talkNeed.findFirst({ where: { id, status: "OPEN" } });

/** פרסום מחדש מהאתר: הבוט שולח הודעה חדשה, והתפריט בישנה מושבת */
export async function repostTalkBoard(actor: Actor) {
  const { talkBoardChannelId } = await getSettings();
  if (!talkBoardChannelId) throw new NgError('קודם בוחרים ערוץ ל"צריכים שיחה" בעמוד ההגדרות');
  await prisma.$transaction(async (tx) => {
    await audit(actor, "talkneed.board", undefined, { channelId: talkBoardChannelId }, tx);
    await refreshBoard(tx, true);
  });
}

// ---------- ההודעה בדיסקורד: איפה היא עכשיו ----------

const BOARD_KEY = "talkBoard";
export interface TalkBoardRef { channelId: string; messageId: string; postedAt: string }

export async function getTalkBoardRef(): Promise<TalkBoardRef | null> {
  const row = await prisma.setting.findUnique({ where: { key: BOARD_KEY } });
  return (row?.value as unknown as TalkBoardRef | undefined) ?? null;
}

export async function saveTalkBoardRef(ref: TalkBoardRef) {
  const value = ref as unknown as object;
  await prisma.setting.upsert({ where: { key: BOARD_KEY }, create: { key: BOARD_KEY, value }, update: { value } });
}

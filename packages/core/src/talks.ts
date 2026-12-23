import { prisma, type Prisma } from "@ng/db";
import { audit } from "./audit.js";
import { enqueue } from "./queue.js";
import { NgError, type Actor } from "./types.js";

/** התפקדויות של ההנהלה: שיחות עם חברי צוות והדרכות. מי מורשה נבדק בבוט וב-API. */

export interface TalkInput { discordId: string; subject: string; attendees: string[]; notes: string }

/** שיחה אישית בסבב: שלושת שדות הסיכום, ושני שדות רשות */
export interface RoundTalkFields { roundId: string; raised: string; mgmtNotes: string; summary: string; minChange: string; followUp: string }

const orNull = (v: string | undefined) => (v?.trim() ? v.trim() : null);

/**
 * opts.quick: "בוצעה שיחה" מעמוד השיחות. רישום שיחה רגיל (נושא, נכחו, הערות) שנספר בסבב,
 * בלי שדות הסיכום. ההתפקדות לשרת השני יוצאת בפורמט של רישום שיחה רגיל.
 */
export async function addTalk(actor: Actor, input: TalkInput & Partial<RoundTalkFields>, db?: Prisma.TransactionClient, opts: { quick?: boolean } = {}) {
  if (!input.attendees.length) throw new NgError("צריך לציין מי מההנהלה נכח בשיחה");
  const round = input.roundId
    ? { roundId: input.roundId, raised: orNull(input.raised), mgmtNotes: orNull(input.mgmtNotes), summary: orNull(input.summary), minChange: orNull(input.minChange), followUp: orNull(input.followUp) }
    : null;
  if (round && !opts.quick && (!round.raised || !round.summary)) throw new NgError("צריך למלא את הדברים שעלו בשיחה ואת הסיכום");
  const write = async (tx: Prisma.TransactionClient) => {
    // אותו אדם פעם אחת בסבב. שיחה שהוסרה מהאתר מפנה את המקום
    if (round && await tx.staffTalk.count({ where: { roundId: round.roundId, discordId: input.discordId, hiddenAt: null } })) {
      throw new NgError("כבר נרשמה שיחה עם חבר הצוות הזה בסבב");
    }
    const { discordId, subject, attendees, notes } = input;
    const talk = await tx.staffTalk.create({ data: { discordId, subject, attendees, notes, by: actor.id, ...round } });
    await audit(actor, "talk.add", discordId, {
      number: talk.number, subject, attendees, notes,
      ...(round ? { roundId: round.roundId, raised: round.raised, mgmtNotes: round.mgmtNotes, summary: round.summary, minChange: round.minChange, followUp: round.followUp } : {}),
    }, tx);
    return talk;
  };
  return db ? write(db) : prisma.$transaction(write, { isolationLevel: "Serializable" });
}

/** מה קרה עם הסיכום לחדר האישי: נשלח לבוט, אין לחבר הצוות חדר, או שלא ביקשו לשלוח */
export type TalkRoomResult = "queued" | "no_room" | "off";

/**
 * שיחה אישית בסבב: ההתפקדות (כמו addTalk), ואם ביקשו גם הסיכום לחדר האישי.
 * שניהם באותה טרנזקציה: אין סיכום בחדר בלי התפקדות, ולא נשלחת התפקדות כפולה אם השליחה נכשלה.
 * הבוט שולח (talk_room בתור) לפי מה שנשמר בשיחה, לא לפי מה שהדפדפן הציג.
 */
export async function addRoundTalk(actor: Actor, input: TalkInput & RoundTalkFields, opts: { sendToRoom: boolean }) {
  return prisma.$transaction(async (tx) => {
    const talk = await addTalk(actor, input, tx);
    let room: TalkRoomResult = "off";
    if (opts.sendToRoom) {
      const staff = await tx.staffMember.findUnique({ where: { discordId: input.discordId }, select: { personalChannelId: true } });
      if (staff?.personalChannelId) {
        await enqueue("talk_room", { talkId: talk.id }, tx);
        room = "queued";
      } else room = "no_room";
    }
    return { talk, room };
  }, { isolationLevel: "Serializable" });
}

/**
 * התפקדות שיגור: אין טבלה משלה. הרישום ביומן הפעולות, ומשם נשלח לערוץ השיגורים בשרת השני.
 * אף שדה לא חובה, אבל טופס ריק לגמרי לא נשלח.
 */
export interface TeleportInput { by: string; reason: string; detail: string; items: string; to: string; where: string }

export async function addTeleport(actor: Actor, input: TeleportInput, db: Prisma.TransactionClient = prisma) {
  const { by, ...rest } = input;
  if (!Object.values(rest).some((v) => v.trim())) throw new NgError("הטופס ריק. צריך למלא לפחות שדה אחד");
  const toId = input.to.match(/(?<!\d)\d{17,20}(?!\d)/)?.[0];
  await audit(actor, "teleport.add", toId, { by, reason: rest.reason.trim(), detail: rest.detail.trim(), items: rest.items.trim(), to: rest.to.trim(), where: rest.where.trim() }, db);
}

/** התפקדות איוונט של ההנהלה: כמו שיגור, ביומן ומשם לערוץ התפקדות האיוונטים בשרת השני. אף שדה לא חובה */
export interface EventInput { attendees: string[]; staff: string[]; name: string; summary: string; teleported: string; start: string; end: string; notice: string; prize: string }

export async function addEventRecord(actor: Actor, input: EventInput, db: Prisma.TransactionClient = prisma) {
  const { attendees, staff, ...rest } = input;
  if (!attendees.length && !staff.length && !Object.values(rest).some((v) => v.trim())) throw new NgError("הטופס ריק. צריך למלא לפחות שדה אחד");
  const clean = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v.trim()]));
  await audit(actor, "event.add", undefined, { attendees, staff, ...clean }, db);
}

export interface TrainingInput { trainerId: string; trainees: string[]; subject: string; notes: string }

export async function addTraining(actor: Actor, input: TrainingInput, db?: Prisma.TransactionClient) {
  if (!input.trainees.length) throw new NgError("צריך לציין לפחות נבחן אחד");
  const write = async (tx: Prisma.TransactionClient) => {
    const training = await tx.training.create({ data: { ...input, by: actor.id } });
    await audit(actor, "training.add", input.trainerId, { number: training.number, trainees: input.trainees, subject: input.subject, notes: input.notes }, tx);
    return training;
  };
  return db ? write(db) : prisma.$transaction(write);
}

/** בקידום מהבוט או מהאתר נרשמת הדרכה לדרגה החדשה. אם המציאות שונה, מי שקידם מוחק ומתפקד ידנית */
export const promotionTraining = (actorId: string, discordId: string, rankName: string): TrainingInput => ({
  trainerId: actorId, trainees: [discordId], subject: `הדרכה ${rankName}`, notes: "xxx",
});

export const listTalks = (limit = 200) => prisma.staffTalk.findMany({ where: { hiddenAt: null }, orderBy: { createdAt: "desc" }, take: limit });
export const listTrainings = (limit = 200) => prisma.training.findMany({ where: { hiddenAt: null }, orderBy: { createdAt: "desc" }, take: limit });

/**
 * מסיר רישום מהאתר ומהרשימות. הרשומה נשמרת במסד ואפשר לשחזר אותה. פעם שנייה לא משנה כלום.
 * בדיסקורד לא נוגעים: מחיקת ההודעה שם נעשית ידנית בלבד.
 */
export async function hideTalk(actor: Actor, id: string) {
  const talk = await prisma.staffTalk.findUnique({ where: { id } });
  if (!talk) throw new NgError("השיחה לא נמצאה", "NOT_FOUND");
  if (talk.hiddenAt) return;
  await prisma.$transaction(async (tx) => {
    await tx.staffTalk.update({ where: { id }, data: { hiddenAt: new Date(), hiddenBy: actor.id } });
    await audit(actor, "talk.hide", talk.discordId, { number: talk.number }, tx);
  });
}

export async function hideTraining(actor: Actor, id: string) {
  const training = await prisma.training.findUnique({ where: { id } });
  if (!training) throw new NgError("ההדרכה לא נמצאה", "NOT_FOUND");
  if (training.hiddenAt) return;
  await prisma.$transaction(async (tx) => {
    await tx.training.update({ where: { id }, data: { hiddenAt: new Date(), hiddenBy: actor.id } });
    await audit(actor, "training.hide", training.trainerId, { number: training.number }, tx);
  });
}

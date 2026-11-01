import { prisma } from "@ng/db";
import { audit } from "./audit.js";
import { NgError, type Actor } from "./types.js";

/** התפקדויות של ההנהלה: שיחות עם חברי צוות והדרכות. מי מורשה נבדק בבוט וב-API. */

export interface TalkInput { discordId: string; subject: string; attendees: string[]; notes: string }

export async function addTalk(actor: Actor, input: TalkInput) {
  if (!input.attendees.length) throw new NgError("צריך לציין מי מההנהלה נכח בשיחה");
  return prisma.$transaction(async (tx) => {
    const talk = await tx.staffTalk.create({ data: { ...input, by: actor.id } });
    await audit(actor, "talk.add", input.discordId, { number: talk.number, subject: input.subject, attendees: input.attendees, notes: input.notes }, tx);
    return talk;
  });
}

export interface TrainingInput { trainerId: string; trainees: string[]; subject: string; notes: string }

export async function addTraining(actor: Actor, input: TrainingInput) {
  if (!input.trainees.length) throw new NgError("צריך לציין לפחות נבחן אחד");
  return prisma.$transaction(async (tx) => {
    const training = await tx.training.create({ data: { ...input, by: actor.id } });
    await audit(actor, "training.add", input.trainerId, { number: training.number, trainees: input.trainees, subject: input.subject, notes: input.notes }, tx);
    return training;
  });
}

export const listTalks = (limit = 200) => prisma.staffTalk.findMany({ orderBy: { createdAt: "desc" }, take: limit });
export const listTrainings = (limit = 200) => prisma.training.findMany({ orderBy: { createdAt: "desc" }, take: limit });

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prisma, type Prisma } from "@ng/db";
import { activeBlacklist } from "./blacklist.js";
import { audit } from "./audit.js";
import { enqueue } from "./queue.js";
import { NgError, type Actor } from "./types.js";

/**
 * הודעות למועמדים: מי שעוד לא בצוות (התקבל לצוות, הוזמן להדרכה) מקבל הודעה פרטית מהבוט.
 * לכל סוג יש תבנית (טקסט + תמונה). כל שליחה היא סבב, עם סטטוס לכל אדם: אף אחד לא מקבל אותה הודעה פעמיים.
 */
export const CANDIDATE_KINDS = ["accepted", "training"] as const;
export type CandidateKind = (typeof CANDIDATE_KINDS)[number];
export const CANDIDATE_LABELS: Record<CandidateKind, string> = { accepted: "התקבל לצוות", training: "הדרכה" };

/** מגבלת דיסקורד לתיאור בכרטיס היא 4096 תווים. משאירים מקום */
export const CANDIDATE_MAX_TEXT = 4000;
/** דיסקורד מקבל עד 20MB. נשארים נמוך, כי התמונה עוברת דרך האתר ונשמרת במסד */
export const CANDIDATE_MAX_IMAGE = 5 * 1024 * 1024;
export const CANDIDATE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
/** כמה אנשים בסבב אחד */
export const CANDIDATE_MAX_IDS = 100;

const DEFAULT_TEXT: Record<CandidateKind, string> = {
  accepted: [
    "ברוך הבא לצוות של New Gamers",
    "",
    "שמחים להודיע שהתקבלת לצוות השרת לאחר בדיקה של ההתנהלות והרצינות שלך.",
    "",
    "אנחנו מאמינים שתוכל לתרום הרבה לשרת ה־FiveM ולעזור לשמור על חוויית משחק טובה, הוגנת וכיפית לכל השחקנים.",
    "",
    "לקבלת מענה או טיפול בפניות יש לפתוח טיקט בשרת הדיסקורד.",
    "",
    "מאחלים לך הצלחה בתפקיד החדש, צוות New Gamers",
  ].join("\n"),
  training: "",
};
const DEFAULT_IMAGE_FILE: Partial<Record<CandidateKind, string>> = { accepted: "candidate-welcome.png" };
const ASSETS = resolve(dirname(fileURLToPath(import.meta.url)), "../assets");

/**
 * כל Discord ID ברשימה שהודבקה: מספר של 17 עד 20 ספרות, בכל פורמט (שורות, מספור "1.", תיוגים, פסיקים).
 * כפילויות נמחקות, והסדר נשמר.
 */
export function parseCandidateIds(input: string): string[] {
  const out: string[] = [];
  for (const m of input.matchAll(/(?<!\d)\d{17,20}(?!\d)/g)) if (!out.includes(m[0])) out.push(m[0]);
  return out;
}

/** התבנית של הסוג. בפעם הראשונה נוצרת עם ברירת המחדל (הטקסט והתמונה שנשלחו לנו) */
export async function candidateTemplate(kind: CandidateKind) {
  const cur = await prisma.candidateTemplate.findUnique({ where: { kind } });
  if (cur) return cur;
  const file = DEFAULT_IMAGE_FILE[kind];
  let image: Buffer | null = null;
  try { image = file ? readFileSync(resolve(ASSETS, file)) : null; } catch { image = null; }
  return prisma.candidateTemplate.upsert({
    where: { kind },
    create: { kind, text: DEFAULT_TEXT[kind], ...(image ? { image: new Uint8Array(image), imageType: "image/png" } : {}) },
    update: {},
  });
}

export async function saveCandidateText(actor: Actor, kind: CandidateKind, text: string) {
  if (text.length > CANDIDATE_MAX_TEXT) throw new NgError(`הטקסט ארוך מדי (עד ${CANDIDATE_MAX_TEXT} תווים)`);
  await candidateTemplate(kind);
  await prisma.candidateTemplate.update({ where: { kind }, data: { text, updatedBy: actor.id } });
  await audit(actor, "candidates.template", undefined, { kind, what: "text" });
}

export async function saveCandidateImage(actor: Actor, kind: CandidateKind, image: { bytes: Uint8Array; type: string } | null) {
  if (image) {
    if (!(CANDIDATE_IMAGE_TYPES as readonly string[]).includes(image.type)) throw new NgError("אפשר להעלות רק PNG, JPG, GIF או WEBP");
    if (image.bytes.length > CANDIDATE_MAX_IMAGE) throw new NgError("התמונה גדולה מדי (עד 5MB)");
    if (!image.bytes.length) throw new NgError("הקובץ ריק");
  }
  await candidateTemplate(kind);
  await prisma.candidateTemplate.update({
    where: { kind },
    data: { image: image ? new Uint8Array(image.bytes) : null, imageType: image?.type ?? null, updatedBy: actor.id },
  });
  await audit(actor, "candidates.template", undefined, { kind, what: image ? "image" : "image-removed" });
}

export interface CandidateTarget { discordId: string; inServer: boolean }

/**
 * סבב שליחה: מי שלא בשרת או ברשימה השחורה מסומן "דולג" ולא מקבל. כל השאר נכנסים לתור של הבוט.
 * הטקסט והתמונה נשמרים בסבב עצמו, כך ששינוי בתבנית אחר כך לא משנה הודעה שכבר בדרך.
 */
export async function sendCandidateBatch(actor: Actor, input: {
  kind: CandidateKind; text: string; withImage: boolean; targets: CandidateTarget[];
}) {
  const text = input.text.trim();
  if (text.length > CANDIDATE_MAX_TEXT) throw new NgError(`הטקסט ארוך מדי (עד ${CANDIDATE_MAX_TEXT} תווים)`);
  if (!input.targets.length) throw new NgError("לא נמצא אף Discord ID ברשימה");
  if (input.targets.length > CANDIDATE_MAX_IDS) throw new NgError(`אפשר לשלוח לעד ${CANDIDATE_MAX_IDS} אנשים בכל פעם`);
  const tpl = await candidateTemplate(input.kind);
  const image = input.withImage && tpl.image ? { image: tpl.image, imageType: tpl.imageType } : {};
  if (!text && !("image" in image)) throw new NgError("אין מה לשלוח: הטקסט ריק ואין תמונה");

  const skips = new Map<string, string>();
  for (const t of input.targets) {
    if (!t.inServer) skips.set(t.discordId, "לא נמצא בשרת הדיסקורד");
    else if (await activeBlacklist(t.discordId)) skips.set(t.discordId, "ברשימה השחורה");
  }
  const batch = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const b = await tx.candidateBatch.create({ data: { kind: input.kind, text, by: actor.id, ...image } });
    for (const t of input.targets) {
      const skip = skips.get(t.discordId);
      const m = await tx.candidateMessage.create({
        data: { batchId: b.id, discordId: t.discordId, ...(skip ? { status: "SKIPPED", error: skip } : {}) },
      });
      if (!skip) await enqueue("candidate_dm", { messageId: m.id }, tx);
    }
    return b;
  });
  const queued = input.targets.length - skips.size;
  await audit(actor, "candidates.send", undefined, {
    kind: input.kind, batch: batch.number, text, image: "image" in image, queued, skipped: skips.size,
    to: input.targets.map((t) => t.discordId),
  });
  return { id: batch.id, number: batch.number, queued, skipped: [...skips].map(([discordId, reason]) => ({ discordId, reason })) };
}

/** הסבבים האחרונים עם ספירה לפי סטטוס */
export async function listCandidateBatches(take = 20) {
  const batches = await prisma.candidateBatch.findMany({
    orderBy: { createdAt: "desc" }, take,
    select: { id: true, number: true, kind: true, text: true, imageType: true, by: true, createdAt: true, messages: { select: { status: true } } },
  });
  return batches.map(({ messages, imageType, ...b }) => ({
    ...b,
    hasImage: !!imageType,
    counts: Object.fromEntries((["PENDING", "SENT", "BLOCKED", "FAILED", "SKIPPED"] as const).map((s) => [s, messages.filter((m) => m.status === s).length])),
  }));
}

export async function candidateBatch(id: string) {
  const b = await prisma.candidateBatch.findUnique({
    where: { id },
    select: {
      id: true, number: true, kind: true, text: true, imageType: true, by: true, createdAt: true,
      messages: { select: { discordId: true, status: true, error: true, attempts: true, sentAt: true }, orderBy: { id: "asc" } },
    },
  });
  if (!b) throw new NgError("הסבב לא נמצא", "NOT_FOUND");
  const { imageType, ...rest } = b;
  return { ...rest, hasImage: !!imageType };
}

/** הבוט: תופס הודעה לשליחה. null אם כבר נשלחה, דולגה או שתהליך אחר שולח אותה עכשיו */
export async function claimCandidateMessage(id: string, now = new Date(), holdMs = 10 * 60_000) {
  const res = await prisma.candidateMessage.updateMany({
    where: { id, status: "PENDING", OR: [{ sendingUntil: null }, { sendingUntil: { lte: now } }] },
    data: { sendingUntil: new Date(+now + holdMs), attempts: { increment: 1 } },
  });
  if (!res.count) return null;
  return prisma.candidateMessage.findUnique({ where: { id }, include: { batch: true } });
}

export function finishCandidateMessage(id: string, status: "SENT" | "BLOCKED" | "FAILED" | "PENDING", error: string | null = null, now = new Date()) {
  return prisma.candidateMessage.update({
    where: { id },
    data: { status, error, sendingUntil: null, ...(status === "SENT" ? { sentAt: now } : {}) },
  });
}

export async function candidateMessagePending(id: string) {
  return (await prisma.candidateMessage.findUnique({ where: { id }, select: { status: true } }))?.status === "PENDING";
}

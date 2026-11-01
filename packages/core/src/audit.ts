import { prisma, type Prisma } from "@ng/db";
import type { Actor } from "./types.js";

/** db: טרנזקציה, כשהרישום ביומן חייב להצליח או להיכשל יחד עם השינוי עצמו */
export async function audit(actor: Actor, action: string, target?: string, payload?: object, db: Prisma.TransactionClient = prisma) {
  await db.auditLog.create({
    data: { actor: actor.id, source: actor.source, action, target, payload: payload as object | undefined },
  });
}

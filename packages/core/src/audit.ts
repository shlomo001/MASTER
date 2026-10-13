import { prisma } from "@ng/db";
import type { Actor } from "./types.js";

export async function audit(actor: Actor, action: string, target?: string, payload?: object) {
  await prisma.auditLog.create({
    data: { actor: actor.id, source: actor.source, action, target, payload: payload as object | undefined },
  });
}

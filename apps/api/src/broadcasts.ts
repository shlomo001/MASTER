import type { Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ng/db";
import {
  BROADCAST_DEFAULT_TITLE, BROADCAST_MAX_AHEAD_MS, BROADCAST_MAX_RECIPIENTS, BROADCAST_MAX_TEXT, BROADCAST_MAX_TITLE, BROADCAST_NAME_TOKEN,
  broadcastDetail, cancelBroadcast, createBroadcast, listBroadcasts, resolveBroadcast, sendBroadcastNow,
} from "@ng/core";
import { body, discordId, type Ctx, type Env } from "./http.js";

const audience = z.object({
  allStaff: z.boolean(),
  ranks: z.array(z.string().min(1).max(40)).max(20),
  mgmt: z.boolean(),
  ids: z.string().max(20_000),
  skipOnLeave: z.boolean(),
}).strict();

/** מותר לשלוח גם להנהלה: הרשאה נפרדת בעמוד ההרשאות (בהתחלה כמו "message") */
const canMgmt = (c: Ctx) => c.get("perms").has("message.mgmt");

/**
 * עמוד ההודעות (/api/admin/broadcasts/*). כל הנתיבים בהרשאת "message" (routePerms.ts).
 * האתר לא שולח לדיסקורד: הוא רושם, והבוט שולח אחד אחד (מיד, או כשמגיע הזמן שנקבע).
 * את רשימת הנמענים השרת מחשב מחדש בכל שליחה: לא סומכים על התצוגה המקדימה של הדפדפן.
 */
export function registerBroadcasts(app: Hono<Env>) {
  app.get("/admin/broadcasts", async (c) => {
    const [ranks, staff, mgmt, list] = await Promise.all([
      prisma.rankConfig.findMany({ orderBy: { level: "desc" } }),
      prisma.staffMember.groupBy({ by: ["rankKey"], where: { status: { not: "REMOVED" } }, _count: true }),
      prisma.mgmtMember.count({ where: { status: "ACTIVE" } }),
      listBroadcasts(),
    ]);
    const count = new Map(staff.map((s) => [s.rankKey, s._count]));
    return c.json({
      ranks: ranks.map((r) => ({ key: r.key, name: r.displayName, count: count.get(r.key) ?? 0 })),
      mgmtCount: mgmt,
      canMgmt: canMgmt(c),
      list,
      limits: {
        text: BROADCAST_MAX_TEXT, title: BROADCAST_MAX_TITLE, recipients: BROADCAST_MAX_RECIPIENTS, aheadDays: BROADCAST_MAX_AHEAD_MS / 86_400_000,
        defaultTitle: BROADCAST_DEFAULT_TITLE, nameToken: BROADCAST_NAME_TOKEN,
      },
    });
  });

  // תצוגה מקדימה: מי יקבל ומי לא ולמה
  app.post("/admin/broadcasts/preview", async (c) => {
    const b = await body(c, z.object({ audience }).strict());
    return c.json({ people: await resolveBroadcast(c.get("actor"), b.audience, { canMgmt: canMgmt(c) }) });
  });

  app.post("/admin/broadcasts", async (c) => {
    const b = await body(c, z.object({
      title: z.string().max(BROADCAST_MAX_TITLE + 10),
      text: z.string().max(BROADCAST_MAX_TEXT + 100),
      showSender: z.boolean(),
      audience,
      exclude: z.array(discordId).max(BROADCAST_MAX_RECIPIENTS),
      sendAt: z.iso.datetime({ offset: true }).nullable(),
    }).strict());
    const res = await createBroadcast(c.get("actor"), { ...b, sendAt: b.sendAt ? new Date(b.sendAt) : null }, { canMgmt: canMgmt(c) });
    return c.json(res, 202);
  });

  app.get("/admin/broadcasts/:id", async (c) => c.json(await broadcastDetail(c.req.param("id"))));

  app.post("/admin/broadcasts/:id/cancel", async (c) => {
    await cancelBroadcast(c.get("actor"), c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/admin/broadcasts/:id/send-now", async (c) => {
    await sendBroadcastNow(c.get("actor"), c.req.param("id"));
    return c.json({ ok: true }, 202);
  });
}

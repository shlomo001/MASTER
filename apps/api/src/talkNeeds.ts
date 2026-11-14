import type { Hono } from "hono";
import { z } from "zod";
import {
  addTalkNeed, cancelTalkNeed, completeTalkNeed, getSettings, getTalkBoardRef, lookupMember, repostTalkBoard, talkNeedList,
  TALK_CANCEL_MAX, TALK_OUTCOME_MAX, TALK_PLAN_MAX, TALK_REASON_MAX, updateTalkNeed, waitingSummary,
} from "@ng/core";
import { displayNames } from "./admin.js";
import type { Deps } from "./app.js";
import { body, discordId, text, type Env } from "./http.js";

/**
 * "צריכים שיחה", בדיקת ID ו"מה מחכה לך". ההרשאות לכל נתיב: routePerms.ts
 * (צפייה לכל מי שרואה את אזור ההנהלה, שינוי רק עם "ניהול שיחות").
 */
export function registerTalkNeeds(app: Hono<Env>, deps: Deps) {
  app.get("/admin/talk-needs", async (c) => {
    const [list, { talkBoardChannelId }, board] = await Promise.all([talkNeedList(), getSettings(), getTalkBoardRef()]);
    // מי סימן ומי הוסיף (system = אוטומטי, בלי שם)
    const names = await displayNames(deps, [...list.open, ...list.done].flatMap((t) => [t.createdBy, t.doneBy ?? ""]));
    return c.json({ ...list, canEdit: c.get("perms").has("talks"), channelSet: !!talkBoardChannelId, board, names: Object.fromEntries(names) });
  });

  app.post("/admin/talk-needs", async (c) => {
    const b = await body(c, z.object({
      discordId, reason: text(TALK_REASON_MAX), plan: z.string().trim().max(TALK_PLAN_MAX).optional(), serious: z.boolean().optional(),
    }).strict());
    return c.json(await addTalkNeed(c.get("actor"), b), 201);
  });

  app.patch("/admin/talk-needs/:id", async (c) => {
    const b = await body(c, z.object({
      reason: text(TALK_REASON_MAX).optional(), plan: z.string().trim().max(TALK_PLAN_MAX).optional(), serious: z.boolean().optional(),
    }).strict());
    return c.json(await updateTalkNeed(c.get("actor"), c.req.param("id"), b));
  });

  app.post("/admin/talk-needs/:id/done", async (c) => {
    const b = await body(c, z.object({ outcome: text(TALK_OUTCOME_MAX) }).strict());
    return c.json(await completeTalkNeed(c.get("actor"), c.req.param("id"), b.outcome, "web"));
  });

  app.post("/admin/talk-needs/:id/cancel", async (c) => {
    const b = await body(c, z.object({ why: text(TALK_CANCEL_MAX) }).strict());
    await cancelTalkNeed(c.get("actor"), c.req.param("id"), b.why);
    return c.json({ ok: true });
  });

  // הבוט שולח הודעה חדשה, והתפריט בהודעה הקודמת יורד
  app.post("/admin/talk-needs/board", async (c) => {
    await repostTalkBoard(c.get("actor"));
    return c.json({ ok: true });
  });

  // בדיקת ID: רישומי התפקדויות ונתוני הנהלה רק למי שכבר רואה אותם (עמוד ההתפקדויות ועמוד ההנהלה)
  app.get("/admin/lookup/:id", async (c) => {
    const id = discordId.parse(c.req.param("id"));
    const records = c.get("owner") || c.get("mgmtMember") || c.get("mgmtAdmin");
    const [card, user, member] = await Promise.all([
      lookupMember(id, { records, mgmt: c.get("mgmtAdmin") }),
      deps.discord.user(id).catch(() => null),
      deps.discord.member(id).catch(() => null),
    ]);
    return c.json({ ...card, discordName: user?.name ?? null, serverName: member?.displayName ?? null, inServer: !!member });
  });

  app.get("/admin/waiting", async (c) => c.json(await waitingSummary()));
}

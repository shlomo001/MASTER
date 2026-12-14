import type { Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ng/db";
import {
  addTalkNeed, cancelTalkNeed, NgError, parseUserIds, TALK_ATTENDEES_MAX, completeTalkNeed, getSettings, getTalkBoardRef, lookupMember, repostTalkBoard, setTalkReminder, talkNeedList,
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
    const canEdit = c.get("perms").has("talks");
    const [list, { talkBoardChannelId }, board, members] = await Promise.all([
      talkNeedList(), getSettings(), getTalkBoardRef(),
      // לבחירה בהוספה ידנית: מי שיש לו רק "צריכים שיחה" לא רואה את רשימת הצוות של אזור ההנהלה
      canEdit ? prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, include: { rank: true }, orderBy: [{ rank: { level: "desc" } }, { niceName: "asc" }] }) : null,
    ]);
    // מי סימן ומי הוסיף (system = אוטומטי, בלי שם)
    const names = await displayNames(deps, [...list.open, ...list.done].flatMap((t) => [t.createdBy, t.doneBy ?? "", t.remindTo ?? ""]));
    return c.json({
      ...list, canEdit, channelSet: !!talkBoardChannelId, board, names: Object.fromEntries(names),
      ...(members ? { members: members.map((m) => ({ discordId: m.discordId, niceName: m.niceName, rankName: m.rank.displayName })) } : {}),
    });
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

  // נרשמת גם התפקדות שיחה. מי שנכח: תיוגים או מזהים, וכל אחד חייב להיות משתמש בדיסקורד. ריק = מי שסימן
  app.post("/admin/talk-needs/:id/done", async (c) => {
    const b = await body(c, z.object({ outcome: text(TALK_OUTCOME_MAX), attendees: z.string().max(2000).optional() }).strict());
    const present = parseUserIds(b.attendees ?? "");
    if (present.length > TALK_ATTENDEES_MAX) throw new NgError(`אפשר לציין עד ${TALK_ATTENDEES_MAX} אנשים שנכחו`);
    for (const id of present) {
      if (!(await deps.discord.user(id).catch(() => null))) throw new NgError(`אין בדיסקורד משתמש עם ה-ID ${id}`);
    }
    return c.json(await completeTalkNeed(c.get("actor"), c.req.param("id"), b.outcome, "web", present));
  });

  app.post("/admin/talk-needs/:id/cancel", async (c) => {
    const b = await body(c, z.object({ why: text(TALK_CANCEL_MAX) }).strict());
    await cancelTalkNeed(c.get("actor"), c.req.param("id"), b.why);
    return c.json({ ok: true });
  });

  // תזכורת בהודעה פרטית למי שקבע אותה. at = null מבטל
  app.post("/admin/talk-needs/:id/remind", async (c) => {
    const b = await body(c, z.object({ at: z.iso.datetime({ offset: true }).nullable() }).strict());
    return c.json(await setTalkReminder(c.get("actor"), c.req.param("id"), b.at ? new Date(b.at) : null));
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

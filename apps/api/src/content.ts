import type { Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ng/db";
import {
  COMMAND_SECTIONS, commandsFor, hiddenChapters, hiddenCommands, hideChapter, hideCommand, moveChapter, moveCommand, NgError,
  restoreChapter, restoreCommand, saveChapter, saveCommand, saveGuide, saveParam, trainingGuides,
} from "@ng/core";
import { body, type Ctx, type Env } from "./http.js";

/**
 * עמוד הפקודות (לכל הצוות, לפי הדרגה) ומדריכי ההדרכה (רק מנהלים והנהלה).
 * הקריאה תחת /me (מחובר בלבד). העריכה תחת /admin/content, עם הרשאת content (routePerms.ts).
 */

const opt = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => v || null);
const field = z.string().regex(/^\w{1,20}$/);
const commandSchema = z.object({
  section: z.enum(COMMAND_SECTIONS),
  rankKey: z.string().max(40).nullable(),
  group: z.string().trim().max(60).default(""),
  cmd: z.string().trim().min(1, "צריך לכתוב את הפקודה").max(160),
  alt: opt(60),
  description: z.string().trim().min(1, "צריך לכתוב מה הפקודה עושה").max(500),
  note: opt(500),
  limits: z.record(field, z.object({
    oneWord: z.boolean().optional(), notNum: z.boolean().optional(),
    min: z.number().int().min(1).max(2000).optional(), max: z.number().int().min(1).max(2000).optional(),
  }).strict()).nullable().default(null),
  options: z.record(field, z.array(z.string().trim().min(1).max(60)).max(30)).nullable().default(null),
}).strict();
const paramSchema = z.object({
  label: z.string().trim().min(1, "צריך לכתוב איך השדה נקרא").max(60),
  short: opt(30), placeholder: opt(60), ltr: z.boolean(), num: z.boolean(),
  options: z.array(z.string().trim().min(1).max(60)).max(30),
}).strict();
const chapterSchema = z.object({
  rankKey: z.string().max(40),
  number: z.number().int().min(0).max(999).nullable(),
  title: z.string().trim().min(1, "צריך כותרת לפרק").max(120),
  body: z.string().max(10_000),
}).strict();
const guideSchema = z.object({ title: z.string().trim().min(1, "צריך כותרת למדריך").max(120), about: z.string().trim().max(1000) }).strict();
const moveSchema = z.object({ dir: z.union([z.literal(-1), z.literal(1)]) }).strict();

/** מי שרואה את כל הפקודות ואת ההדרכות: הבעלים, מנהלים (צפייה באזור הניהול) והנהלה */
const seesAll = (c: Ctx) => c.get("owner") || c.get("role") === "manager" || c.get("mgmtMember") || c.get("mgmtAdmin");
const canEdit = (c: Ctx) => c.get("owner") || (c.get("role") === "manager" && c.get("perms").has("content"));

export function registerContent(app: Hono<Env>) {
  app.get("/me/commands", async (c) => {
    let level: number | null = null;
    if (!seesAll(c)) {
      const me = await prisma.staffMember.findUnique({ where: { discordId: c.get("user").discordId }, include: { rank: true } });
      if (!me || me.status === "REMOVED") throw new NgError("עמוד הפקודות זמין רק לחברי הצוות", "FORBIDDEN");
      level = me.rank.level;
    }
    return c.json({ ...(await commandsFor(level)), canEdit: canEdit(c) });
  });

  app.get("/me/trainings", async (c) => {
    if (!seesAll(c)) throw new NgError("ההדרכות זמינות רק למנהלים ולהנהלה", "FORBIDDEN");
    return c.json({ guides: await trainingGuides(), canEdit: canEdit(c) });
  });

  // ---------- עריכה (הרשאת content) ----------
  app.get("/admin/content/hidden", async (c) => c.json({ commands: await hiddenCommands(), chapters: await hiddenChapters() }));

  app.post("/admin/content/commands", async (c) => c.json(await saveCommand(c.get("actor"), await body(c, commandSchema)), 201));
  app.post("/admin/content/commands/:id", async (c) => c.json(await saveCommand(c.get("actor"), await body(c, commandSchema), c.req.param("id"))));
  app.post("/admin/content/commands/:id/hide", async (c) => { await hideCommand(c.get("actor"), c.req.param("id")); return c.json({ ok: true }); });
  app.post("/admin/content/commands/:id/restore", async (c) => { await restoreCommand(c.get("actor"), c.req.param("id")); return c.json({ ok: true }); });
  app.post("/admin/content/commands/:id/move", async (c) => {
    await moveCommand(c.get("actor"), c.req.param("id"), (await body(c, moveSchema)).dir);
    return c.json({ ok: true });
  });

  app.post("/admin/content/params/:name", async (c) => c.json(await saveParam(c.get("actor"), { name: c.req.param("name"), ...(await body(c, paramSchema)) })));
  app.post("/admin/content/guides/:rankKey", async (c) => c.json(await saveGuide(c.get("actor"), c.req.param("rankKey"), await body(c, guideSchema))));

  app.post("/admin/content/chapters", async (c) => c.json(await saveChapter(c.get("actor"), await body(c, chapterSchema)), 201));
  app.post("/admin/content/chapters/:id", async (c) => c.json(await saveChapter(c.get("actor"), await body(c, chapterSchema), c.req.param("id"))));
  app.post("/admin/content/chapters/:id/hide", async (c) => { await hideChapter(c.get("actor"), c.req.param("id")); return c.json({ ok: true }); });
  app.post("/admin/content/chapters/:id/restore", async (c) => { await restoreChapter(c.get("actor"), c.req.param("id")); return c.json({ ok: true }); });
  app.post("/admin/content/chapters/:id/move", async (c) => {
    await moveChapter(c.get("actor"), c.req.param("id"), (await body(c, moveSchema)).dir);
    return c.json({ ok: true });
  });
}

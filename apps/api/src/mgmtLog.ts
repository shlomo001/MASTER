import type { Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import { addEventRecord, addTalk, addTeleport, addTraining, hideTalk, hideTraining, listTalks, listTrainings, NgError, parseUserIds } from "@ng/core";
import { displayNames } from "./admin.js";
import type { Deps } from "./app.js";
import { body, discordId, text, type Env } from "./http.js";

const MAX_PEOPLE = 30;

/** כל חבר הנהלה והבעלים, בלי קשר למטריצת ההרשאות. ההערות יכולות להיות רגישות */
const gate: MiddlewareHandler<Env> = async (c, next) => {
  if (!c.get("owner") && !c.get("mgmtMember") && !c.get("mgmtAdmin")) return c.json({ error: "העמוד הזה זמין רק להנהלה" }, 403);
  await next();
};

/** הסרה מהאתר: מנהל קהילה ומעלה והבעלים */
const hideGate: MiddlewareHandler<Env> = async (c, next) => {
  if (!c.get("owner") && !c.get("mgmtAdmin")) return c.json({ error: "רק מנהל קהילה ומעלה יכול להסיר התפקדות מהאתר" }, 403);
  await next();
};

/** התפקדויות של ההנהלה: שיחות עם חברי צוות והדרכות */
export function registerMgmtLog(app: Hono<Env>, deps: Deps, auth: MiddlewareHandler<Env>) {
  app.use("/mgmt-log/*", auth, gate);

  /** מזהים מטקסט (תיוגים או מספרים), אחרי בדיקה שהם קיימים בדיסקורד */
  async function people(raw: string, what: string) {
    const ids = parseUserIds(raw);
    if (!ids.length) throw new NgError(`צריך לתייג או להדביק את המזהה של ${what}`);
    if (ids.length > MAX_PEOPLE) throw new NgError(`אפשר עד ${MAX_PEOPLE} אנשים`);
    for (const id of ids) {
      if (!(await deps.discord.user(id))) throw new NgError(`אין בדיסקורד משתמש עם ה-ID ${id}. כדאי לבדוק שהמספר הועתק נכון`);
    }
    return ids;
  }

  app.get("/mgmt-log/talks", async (c) => {
    const rows = await listTalks();
    const names = await displayNames(deps, rows.flatMap((t) => [t.discordId, t.by, ...t.attendees]));
    return c.json(rows.map((t) => ({ ...t, name: names.get(t.discordId) ?? null, attendeeNames: t.attendees.map((id) => names.get(id) ?? id) })));
  });

  app.post("/mgmt-log/talks", async (c) => {
    const b = await body(c, z.object({ discordId, subject: text(300), attendees: z.string().max(1000), notes: text(1000) }));
    const t = await addTalk(c.get("actor"), { ...b, attendees: await people(b.attendees, "מי שנכח בשיחה") });
    return c.json({ number: t.number }, 201);
  });

  app.post("/mgmt-log/talks/:id/hide", hideGate, async (c) => {
    await hideTalk(c.get("actor"), c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/mgmt-log/trainings", async (c) => {
    const rows = await listTrainings();
    const names = await displayNames(deps, rows.flatMap((t) => [t.trainerId, t.by, ...t.trainees]));
    return c.json(rows.map((t) => ({ ...t, trainerName: names.get(t.trainerId) ?? null, traineeNames: t.trainees.map((id) => names.get(id) ?? id) })));
  });

  app.post("/mgmt-log/trainings", async (c) => {
    const b = await body(c, z.object({ trainerId: discordId.optional(), trainees: z.string().max(1500), subject: text(300), notes: text(500) }));
    const t = await addTraining(c.get("actor"), {
      trainerId: b.trainerId ?? c.get("actor").id, subject: b.subject, notes: b.notes,
      trainees: await people(b.trainees, "הנבחנים"),
    });
    return c.json({ number: t.number }, 201);
  });

  /** שיגור: נרשם ביומן ונשלח לערוץ השיגורים בשרת השני. by ריק = מי ששלח */
  app.post("/mgmt-log/teleports", async (c) => {
    const opt = (max: number) => z.string().max(max).default("");
    const b = await body(c, z.object({ by: discordId.optional(), reason: opt(300), detail: opt(800), items: opt(800), to: opt(100), where: opt(200) }).strict());
    await addTeleport(c.get("actor"), { ...b, by: b.by ?? c.get("actor").id });
    return c.json({ ok: true }, 201);
  });

  /** התפקדות איוונט: נרשם ביומן ונשלח לערוץ התפקדות האיוונטים בשרת השני */
  app.post("/mgmt-log/events", async (c) => {
    const opt = (max: number) => z.string().max(max).default("");
    const b = await body(c, z.object({
      attendees: opt(1000), staff: opt(1500), name: opt(200), summary: opt(600), teleported: opt(600), start: opt(50), end: opt(50), notice: opt(200), prize: opt(200),
    }).strict());
    const ids = parseUserIds(b.attendees);
    const staff = parseUserIds(b.staff);
    if (ids.length > MAX_PEOPLE || staff.length > MAX_PEOPLE) throw new NgError(`אפשר עד ${MAX_PEOPLE} אנשים בכל שדה`);
    await addEventRecord(c.get("actor"), { ...b, attendees: ids, staff });
    return c.json({ ok: true }, 201);
  });

  app.post("/mgmt-log/trainings/:id/hide", hideGate, async (c) => {
    await hideTraining(c.get("actor"), c.req.param("id"));
    return c.json({ ok: true });
  });
}

import type { Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import {
  addDutySlot, dutyBoard, dutyCycleDetail, dutyPool, dutyStats, ensureDutyCycles, markDutySlot, moveDutySlot, NgError, removeDutySlot,
  reshuffleDutyCycle, saveDutyConfig,
  DUTY_DEFAULT_TEXT, DUTY_GROUP_SIZE, DUTY_MAX_GROUP, DUTY_NAME_MAX, DUTY_NOTE_MAX, DUTY_REMIND_HOUR, DUTY_TEXT_MAX, DUTY_TOKENS, DUTY_WEEKS,
} from "@ng/core";
import { displayNames } from "./admin.js";
import type { Deps } from "./app.js";
import { body, discordId, type Ctx, type Env } from "./http.js";

/** כל ההנהלה והבעלים רואים. בלי קשר למטריצת ההרשאות, כמו עמוד השיחות האישיות */
const gate: MiddlewareHandler<Env> = async (c, next) => {
  if (!c.get("owner") && !c.get("mgmtMember") && !c.get("mgmtAdmin")) return c.json({ error: "העמוד הזה זמין רק להנהלה" }, 403);
  await next();
};

const ownerOnly = (c: Ctx) => {
  if (!c.get("owner")) throw new NgError("רק הבעלים יכולים לערוך את התורנות", "FORBIDDEN");
};

const id = z.string().min(1).max(64);

/** הבעלים שאינם חברי הנהלה פעילים: אפשר להוסיף אותם ידנית לשבוע (לא לערבוב) */
async function dutyOwners(deps: Deps, people: { discordId: string }[]) {
  const ids = deps.config.ownerIds.filter((x) => !people.some((p) => p.discordId === x));
  const names = await displayNames(deps, ids);
  return ids.map((x) => ({ discordId: x, name: names.get(x) ?? "הבעלים" }));
}

/**
 * תורנות הנהלה שבועית (/api/duty/*). כל ההנהלה רואה את הטבלה וההיסטוריה. רק הבעלים עורכים.
 * הטבלה נוצרת גם כאן (ולא רק בבוט), כדי שתופיע מיד אחרי ההעלאה.
 */
export function registerDuty(app: Hono<Env>, deps: Deps, auth: MiddlewareHandler<Env>) {
  app.use("/duty/*", auth, gate);
  app.use("/duty", auth, gate);

  app.get("/duty", async (c) => {
    await ensureDutyCycles();
    const [board, stats] = await Promise.all([dutyBoard(), dutyStats()]);
    const markers = [board.current, board.next].flatMap((cy) => cy?.weeks.flatMap((w) => w.slots.map((s) => s.markedBy ?? "")) ?? []).filter(Boolean);
    const names = await displayNames(deps, markers);
    return c.json({
      ...board, stats, me: c.get("actor").id, canEdit: c.get("owner"), names: Object.fromEntries(names),
      limits: { weeks: DUTY_WEEKS, groupSize: DUTY_GROUP_SIZE, maxGroup: DUTY_MAX_GROUP, remindHour: DUTY_REMIND_HOUR, note: DUTY_NOTE_MAX, name: DUTY_NAME_MAX },
    });
  });

  app.get("/duty/cycles/:id", async (c) => c.json(await dutyCycleDetail(c.req.param("id"))));

  // ---------- רק הבעלים ----------

  /** המאגר והנוסח: מי נכנס לערבוב ולמה */
  app.get("/duty/config", async (c) => {
    ownerOnly(c);
    const p = await dutyPool();
    return c.json({
      roles: p.roles, people: p.people, owners: await dutyOwners(deps, p.people), defaultCeiling: p.defaultCeiling, rolesSet: p.rolesSet,
      reminderText: p.reminderText || DUTY_DEFAULT_TEXT, defaultText: DUTY_DEFAULT_TEXT, tokens: DUTY_TOKENS, textMax: DUTY_TEXT_MAX,
    });
  });

  app.post("/duty/config", async (c) => {
    ownerOnly(c);
    const b = await body(c, z.object({
      roleIds: z.array(z.string().max(30)).max(100).nullable(),
      includeIds: z.array(discordId).max(100),
      excludeIds: z.array(discordId).max(100),
      reminderText: z.string().max(DUTY_TEXT_MAX + 100),
    }).strict());
    await saveDutyConfig(c.get("actor"), b);
    return c.json({ ok: true });
  });

  app.post("/duty/weeks/:id/slots", async (c) => {
    ownerOnly(c);
    const b = await body(c, z.union([z.object({ discordId }).strict(), z.object({ name: z.string().trim().min(1, "צריך שם").max(DUTY_NAME_MAX) }).strict()]));
    const owners = "discordId" in b && deps.config.ownerIds.includes(b.discordId) ? await dutyOwners(deps, []) : [];
    const s = await addDutySlot(c.get("actor"), c.req.param("id"), b, new Date(), owners);
    return c.json({ id: s.id }, 201);
  });

  app.post("/duty/slots/:id/move", async (c) => {
    ownerOnly(c);
    const b = await body(c, z.object({ weekId: id }).strict());
    await moveDutySlot(c.get("actor"), c.req.param("id"), b.weekId);
    return c.json({ ok: true });
  });

  app.post("/duty/slots/:id/remove", async (c) => {
    ownerOnly(c);
    await removeDutySlot(c.get("actor"), c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/duty/slots/:id/mark", async (c) => {
    ownerOnly(c);
    const b = await body(c, z.object({ status: z.enum(["PENDING", "DONE", "MISSED"]), note: z.string().max(DUTY_NOTE_MAX + 50).default("") }).strict());
    await markDutySlot(c.get("actor"), c.req.param("id"), b.status, b.note);
    return c.json({ ok: true });
  });

  app.post("/duty/cycles/:id/reshuffle", async (c) => {
    ownerOnly(c);
    return c.json(await reshuffleDutyCycle(c.get("actor"), c.req.param("id")));
  });
}

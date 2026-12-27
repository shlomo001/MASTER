import type { Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import {
  addEventRecord, addRoundTalk, addTalk, addTeleport, addTraining, canManageTalks, closeRound, completeFollowUp, getRound, hideTalk, hideTraining, listRounds,
  claimMember, clearClaim, listTalks, releaseClaim, transferMember, listTrainings, NgError, parseUserIds, roundBuckets, roundMemberFor, roundMembers, roundTotals, saveRound, setTalksManager,
  TALK_TEXT_MAX, talkGuide, talkManagerList, talkPrep, visibleTo,
  ROUND_ASSIGNMENTS_MAX, ROUND_GROUPS_MAX, ROUND_INTERVIEWERS_MAX, ROUND_ROOM_MAX, ROUND_TITLE_MAX,
} from "@ng/core";
import { prisma } from "@ng/db";
import { displayNames } from "./admin.js";
import type { Deps } from "./app.js";
import { body, discordId, text, type Ctx, type Env } from "./http.js";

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
    const b = await body(c, z.object({ discordId, subject: text(TALK_TEXT_MAX), attendees: z.string().max(1000), notes: text(TALK_TEXT_MAX), roundId: z.string().min(1).max(64).optional() }));
    const { roundId, ...talk } = b;
    const actor = c.get("actor");
    // "בוצעה שיחה" מעמוד השיחות האישיות: אותו טופס, והשיחה נספרת בסבב. רק מי שאחראי עליו בסבב (או מנהל סבבים)
    if (roundId) await roundMemberFor(roundId, talk.discordId, actor.id, await canManageTalks(actor.id, c.get("owner")), { forTalk: true });
    const attendees = await people(talk.attendees, "מי שנכח בשיחה");
    const t = await addTalk(actor, { ...talk, attendees, ...(roundId ? { roundId } : {}) }, undefined, { quick: !!roundId });
    if (roundId) await clearClaim(roundId, talk.discordId);
    return c.json({ number: t.number }, 201);
  });

  // ---------- שיחות אישיות לצוות: סבבים ----------
  // כל ההנהלה רואה את לוח ההתקדמות. מראיין רואה ורושם רק את מי ששויך אליו. ניהול סבבים: הבעלים ומי שקיבל הרשאה

  const manages = (c: Ctx) => canManageTalks(c.get("actor").id, c.get("owner"));
  const requireManage = async (c: Ctx) => {
    if (!(await manages(c))) throw new NgError("רק מי שמנהל סבבי שיחות יכול לעשות את זה", "FORBIDDEN");
  };
  const optional = (max: number) => z.string().trim().max(max).default("");
  const when = z.string().datetime({ offset: true }).nullable().default(null);
  const roundSchema = z.object({
    title: text(ROUND_TITLE_MAX),
    startsAt: when,
    dueAt: when,
    mode: z.enum(["RANKS", "MANUAL", "GENERAL"]),
    groups: z.array(z.object({
      name: text(60),
      rankKeys: z.array(z.string().max(40)).max(20),
      interviewerIds: z.array(discordId).max(ROUND_INTERVIEWERS_MAX),
      room: optional(ROUND_ROOM_MAX),
    }).strict()).max(ROUND_GROUPS_MAX).default([]),
    assignments: z.array(z.object({ staffDiscordId: discordId, interviewerIds: z.array(discordId).min(1).max(ROUND_INTERVIEWERS_MAX) }).strict()).max(ROUND_ASSIGNMENTS_MAX).default([]),
  }).strict();

  /** בודק שכל אחראי קיים בדיסקורד, כדי שמזהה שגוי לא ייכנס לסבב */
  async function checkInterviewers(ids: string[]) {
    for (const id of new Set(ids)) {
      if (!(await deps.discord.user(id))) throw new NgError(`אין בדיסקורד משתמש עם ה-ID ${id}. כדאי לבדוק שהמספר הועתק נכון`);
    }
  }
  const roundInput = async (c: Ctx) => {
    const b = await body(c, roundSchema);
    await checkInterviewers([...b.groups.flatMap((g) => g.interviewerIds), ...b.assignments.flatMap((a) => a.interviewerIds)]);
    return { ...b, startsAt: b.startsAt ? new Date(b.startsAt) : null, dueAt: b.dueAt ? new Date(b.dueAt) : null };
  };

  /** מי אפשר לבחור כאחראי: חברי ההנהלה הפעילים, והבעלים (שלא תמיד ברשימת ההנהלה) */
  async function interviewerChoices() {
    const mgmt = (await talkManagerList()).map(({ discordId, name }) => ({ discordId, name }));
    const extra = deps.config.ownerIds.filter((id) => !mgmt.some((m) => m.discordId === id));
    const names = await displayNames(deps, extra);
    return [...mgmt, ...extra.map((id) => ({ discordId: id, name: names.get(id) ?? id }))];
  }

  app.get("/mgmt-log/rounds", async (c) => {
    const [rounds, canManage, guide] = await Promise.all([listRounds(), manages(c), talkGuide()]);
    // עריכת פרקי המדריך: אותה הרשאה של עריכת ההדרכות
    const canEditGuide = c.get("owner") || (c.get("role") === "manager" && c.get("perms").has("content"));
    return c.json({ rounds, canManage, isOwner: c.get("owner"), canEditGuide, guide });
  });

  /** סבב מלא לעריכה: קבוצות ושיוכים עם שמות */
  app.get("/mgmt-log/rounds/:id", async (c) => {
    await requireManage(c);
    const round = await getRound(c.req.param("id"));
    if (!round) throw new NgError("הסבב לא נמצא", "NOT_FOUND");
    const names = await displayNames(deps, [...round.groups.flatMap((g) => g.interviewerIds), ...round.assignments.flatMap((a) => [a.staffDiscordId, ...a.interviewerIds])]);
    return c.json({ ...round, names: Object.fromEntries(names) });
  });

  /** מה צריך כדי לבנות סבב: הדרגות, חברי הצוות לשיוך ידני, וחברי ההנהלה שאפשר לבחור כמראיינים */
  app.get("/mgmt-log/round-options", async (c) => {
    await requireManage(c);
    const [ranks, staff, mgmt] = await Promise.all([
      prisma.rankConfig.findMany({ orderBy: { level: "desc" }, select: { key: true, displayName: true } }),
      prisma.staffMember.findMany({
        where: { status: { not: "REMOVED" } }, orderBy: [{ rank: { level: "desc" } }, { niceName: "asc" }],
        select: { discordId: true, niceName: true, rankKey: true },
      }),
      interviewerChoices(),
    ]);
    return c.json({ ranks, staff, mgmt });
  });

  app.post("/mgmt-log/rounds", async (c) => {
    await requireManage(c);
    const r = await saveRound(c.get("actor"), await roundInput(c));
    return c.json({ id: r.id, number: r.number }, 201);
  });

  app.post("/mgmt-log/rounds/:id", async (c) => {
    await requireManage(c);
    const r = await saveRound(c.get("actor"), await roundInput(c), c.req.param("id"));
    return c.json({ id: r.id, number: r.number });
  });

  app.post("/mgmt-log/rounds/:id/close", async (c) => {
    await requireManage(c);
    await closeRound(c.get("actor"), c.req.param("id"));
    return c.json({ ok: true });
  });

  /** לוח ההתקדמות (לכולם) ורשימת חברי הצוות (רק מי שהצופה אחראי עליו, או הכול למנהל סבבים) */
  app.get("/mgmt-log/rounds/:id/progress", async (c) => {
    const me = c.get("actor").id;
    const [{ round, members }, canManage] = await Promise.all([roundMembers(c.req.param("id")), manages(c)]);
    const buckets = roundBuckets(round, members);
    const visible = members.filter(visibleTo(round.mode, me, canManage));
    const ids = [...buckets.flatMap((b) => b.interviewerIds), ...visible.flatMap((m) => [...m.interviewerIds, ...(m.talk ? [m.talk.by] : []), ...(m.claim ? [m.claim.by] : [])])];
    const [names, mgmt] = await Promise.all([displayNames(deps, ids), canManage && round.mode !== "GENERAL" && !round.closedAt ? interviewerChoices() : []]);
    const { groups, assignments: _assignments, ...head } = round;
    return c.json({
      round: { ...head, groups: groups.map(({ id, name, rankKeys, interviewerIds, room }) => ({ id, name, rankKeys, interviewerIds, room })) },
      canManage,
      totals: roundTotals(members),
      buckets,
      members: visible,
      mine: members.filter((m) => m.interviewerIds.includes(me)).map((m) => m.discordId),
      names: { ...Object.fromEntries(mgmt.map((m) => [m.discordId, m.name])), ...Object.fromEntries(names) },
      // למנהל סבבים בסבב פתוח: לאן אפשר להעביר (גם מי שעוד אין לו אף אחד)
      mgmt,
    });
  });

  /** מה לעבור עליו לפני השיחה. רק על מי שהצופה אחראי עליו בסבב (או מנהל סבבים) */
  app.get("/mgmt-log/rounds/:id/prep/:discordId", async (c) => {
    const staffId = c.req.param("discordId");
    if (!/^\d{17,20}$/.test(staffId)) throw new NgError("מספר משתמש בדיסקורד לא תקין");
    const { round } = await roundMemberFor(c.req.param("id"), staffId, c.get("actor").id, await manages(c), { allowClosed: true });
    const prep = await talkPrep(staffId);
    const names = await displayNames(deps, prep.talks.map((t) => t.by));
    return c.json({ ...prep, guildId: deps.config.guildId, roundTitle: round.title, names: Object.fromEntries(names) });
  });

  /** התפקדות שיחה אישית: נרשמת כמו /talk add, עם שלושת שדות הסיכום */
  app.post("/mgmt-log/rounds/:id/talks", async (c) => {
    const b = await body(c, z.object({
      discordId,
      attendees: z.string().max(1000).default(""),
      // בלי הגבלה באתר. התקרה רק נגד בקשה ענקית
      raised: text(TALK_TEXT_MAX),
      mgmtNotes: optional(TALK_TEXT_MAX),
      summary: text(TALK_TEXT_MAX),
      minChange: optional(TALK_TEXT_MAX),
      followUp: optional(TALK_TEXT_MAX),
      // הסיכום גם לחדר האישי של חבר הצוות (הבוט שולח)
      sendToRoom: z.boolean().default(false),
    }).strict());
    const actor = c.get("actor");
    const { round } = await roundMemberFor(c.req.param("id"), b.discordId, actor.id, await manages(c), { forTalk: true });
    // מי שרושם תמיד נכח. אפשר להוסיף עוד חברי הנהלה
    const extra = b.attendees.trim() ? await people(b.attendees, "מי שנכח בשיחה") : [];
    const { talk: t, room } = await addRoundTalk(actor, {
      discordId: b.discordId, subject: round.title, attendees: [...new Set([actor.id, ...extra])], notes: b.summary,
      roundId: round.id, raised: b.raised, mgmtNotes: b.mgmtNotes, summary: b.summary, minChange: b.minChange, followUp: b.followUp,
    }, { sendToRoom: b.sendToRoom });
    await clearClaim(round.id, b.discordId);
    return c.json({ id: t.id, number: t.number, room }, 201);
  });

  const staffParam = (c: Ctx) => {
    const id = c.req.param("discordId") ?? "";
    if (!/^\d{17,20}$/.test(id)) throw new NgError("מספר משתמש בדיסקורד לא תקין");
    return id;
  };

  /** "מתחילים שיחה": תופס את חבר הצוות, כדי שאף אחד אחר מההנהלה לא יפתח איתו שיחה במקביל באותו סבב */
  app.post("/mgmt-log/rounds/:id/claim/:discordId", async (c) => {
    await claimMember(c.get("actor").id, c.req.param("id"), staffParam(c), await manages(c));
    return c.json({ ok: true });
  });

  /** שחרור: מי שתפס (חזרה לבחירה), או מנהל סבבים שמשחרר שיחה שנתקעה */
  app.post("/mgmt-log/rounds/:id/release/:discordId", async (c) => {
    await releaseClaim(c.get("actor"), c.req.param("id"), staffParam(c), await manages(c));
    return c.json({ ok: true });
  });

  /** העברה באמצע סבב לאחראים אחרים. רשימה ריקה: חזרה לקבוצה של הדרגה. רק מנהל סבבים */
  app.post("/mgmt-log/rounds/:id/transfer", async (c) => {
    await requireManage(c);
    const b = await body(c, z.object({ staffDiscordId: discordId, interviewerIds: z.array(discordId).max(ROUND_INTERVIEWERS_MAX) }).strict());
    await checkInterviewers(b.interviewerIds);
    await transferMember(c.get("actor"), c.req.param("id"), b.staffDiscordId, b.interviewerIds);
    return c.json({ ok: true });
  });

  /** נושא מעקב טופל: מי שרשם את השיחה, מי שנכח בה, או מנהל סבבים */
  app.post("/mgmt-log/talks/:id/follow-up-done", async (c) => {
    const me = c.get("actor").id;
    const t = await prisma.staffTalk.findUnique({ where: { id: c.req.param("id") }, select: { by: true, attendees: true } });
    if (!t) throw new NgError("השיחה לא נמצאה", "NOT_FOUND");
    if (t.by !== me && !t.attendees.includes(me)) await requireManage(c);
    await completeFollowUp(c.get("actor"), c.req.param("id"));
    return c.json({ ok: true });
  });

  /** הרשאת ניהול סבבים: רק הבעלים רואים, נותנים ושוללים */
  app.get("/mgmt-log/talk-managers", async (c) => {
    if (!c.get("owner")) throw new NgError("רק הבעלים מנהלים את ההרשאה הזו", "FORBIDDEN");
    return c.json(await talkManagerList());
  });

  app.post("/mgmt-log/talk-managers/:discordId", async (c) => {
    if (!c.get("owner")) throw new NgError("רק הבעלים מנהלים את ההרשאה הזו", "FORBIDDEN");
    const { on } = await body(c, z.object({ on: z.boolean() }).strict());
    const id = c.req.param("discordId");
    if (!/^\d{17,20}$/.test(id)) throw new NgError("מספר משתמש בדיסקורד לא תקין");
    return c.json({ ok: true, ...(await setTalksManager(c.get("actor"), id, on)) });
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

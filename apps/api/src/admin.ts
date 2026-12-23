import type { Context, Hono } from "hono";
import { z } from "zod";
import { prisma } from "@ng/db";
import {
  activeBlacklist, blacklistCheck, addLeave, assertCanActOn, addNote, addRankHold, addStaff, addToBlacklist, audit, buildWeeklyReport, decideLeaveRequest,
  eligibleForPromotion, endLeave, endOfIsraelDay, enqueue, evaluateActivity, activityWeekList, savedWeekActivity, extractNiceName, getSettings, giveWarning,
  leaseHolder, liftBlacklist, liftRankHold, listBlacklist, listRankHolds, listStaff, LOG_KINDS, NgError, notifyRankChange,
  pendingLeaveRequests, removeStaff, removeWarning, setActivity, setNiceName, setNotSlot, setRank, staffProfile,
  startOfIsraelDay, typeLabel, updateRank, updateSettings, warningSummary, type DiscordGateway, type Settings,
  OWNER_ONLY_BY_DEFAULT, PERM_INHERIT, PERM_KEYS, PERM_LABELS, type PermMatrix,
  setBlacklistLock, setRankHoldLock, type RoleLevel, MAX_ATTEMPTS, retryPending,
  activityHistory, describeAudit, formatDate, getReport, listReports, MIRROR_KINDS, publishWeeklyReport, routeAudit, toCsv, weeklyCounts, memberTalkNeeds,
  AI_MODELS, type AiModel, MGMT_SOURCES, mgmtEntryOf, previewMgmtSync, type MgmtSyncEntry,
} from "@ng/core";
import { monthSpend } from "./ai/budget.js";
import type { Deps } from "./app.js";
import { body, discordId, durationSchema, expiryOf, parseDay, text, type Env } from "./http.js";
import { sitProfile } from "./sits.js";

const DAY = 86_400_000;
const activity = z.enum(["ACTIVE", "PARTIAL", "INACTIVE"]);
const snowflake = z.string().regex(/^\d{17,20}$/);

/** כל נתיבי ההנהלה (/api/admin/*). ההרשאה נבדקת פעם אחת ב-app.ts. */
export function registerAdmin(app: Hono<Env>, deps: Deps, gw: DiscordGateway) {
  /**
   * הדרגה של המחובר לפי הרולים שלו בדיסקורד, לנעילת חסימות ועיכובים.
   * רול שנמחק מדיסקורד נחשב לנמוך ביותר (הנעילה שלו כבר לא שייכת לאף דרגה).
   */
  async function roleLevel(c: Context<Env>): Promise<RoleLevel> {
    const [m, roles] = await Promise.all([deps.discord.member(c.get("actor").id), deps.discord.roles()]);
    const pos = new Map(roles.map((r) => [r.id, r.position]));
    const mine = (m?.roles ?? []).filter((r) => pos.has(r)).sort((a, b) => pos.get(b)! - pos.get(a)!);
    const top = mine[0] ?? null;
    const topPos = top ? pos.get(top)! : 0;
    return { owner: c.get("owner"), topRoleId: top, atLeast: (roleId) => topPos >= (pos.get(roleId) ?? 0) };
  }
  /** נעילה כבר בהוספה: רק למי שמורשה לנעול */
  async function lockOnAdd(c: Context<Env>, lock: boolean | undefined, key: "blacklist.lock" | "rankhold.lock") {
    if (!lock) return undefined;
    if (!c.get("perms").has(key)) throw new NgError("אין לך הרשאה לנעול", "FORBIDDEN");
    return roleLevel(c);
  }
  /** שם הרול של מי שנעל, להצגה */
  async function withLockNames<T extends { locked: boolean; lockedRoleId: string | null }>(rows: T[]) {
    if (!rows.some((r) => r.locked)) return rows.map((r) => ({ ...r, lockedRoleName: null as string | null }));
    const names = new Map((await deps.discord.roles()).map((r) => [r.id, r.name]));
    return rows.map((r) => ({ ...r, lockedRoleName: r.lockedRoleId ? names.get(r.lockedRoleId) ?? null : null }));
  }

  /**
   * מי שאינו הבעלים לא יכול להפנות את הבוט לתת רול שגבוה ממנו, או לכתוב לערוץ שלא קיים.
   * (ההרשאה הזו בעלים בלבד כברירת מחדל, אבל אפשר להעביר אותה הלאה.)
   */
  async function assertSafeConfig(c: Context<Env>, roleIds: (string | null | undefined)[], channelIds: (string | null | undefined)[] = []) {
    if (c.get("owner")) return;
    const level = await roleLevel(c);
    for (const id of roleIds) {
      if (id && (level.topRoleId === id || !level.atLeast(id))) throw new NgError("אפשר לבחור רק רול שנמוך מהרול שלך", "FORBIDDEN");
    }
    const wanted = channelIds.filter((x): x is string => !!x);
    if (wanted.length) {
      const known = new Set((await deps.discord.channels()).map((ch) => ch.id));
      if (wanted.some((id) => !known.has(id))) throw new NgError("אחד הערוצים שנבחרו לא קיים בשרת");
    }
  }

  // ---------- צוות ----------

  app.get("/admin/staff", async (c) => {
    const rank = c.req.query("rank");
    const act = c.req.query("activity");
    return c.json(await listStaff({ rankKey: rank || undefined, activity: act ? activity.parse(act) : undefined }));
  });

  app.get("/admin/staff/:id", async (c) => {
    const profile = await staffProfile(c.req.param("id"));
    // "שיחות שנדרשו": רק לעמוד ההנהלה, לא לעמוד האישי
    const [sits, talkNeeds] = await Promise.all([sitProfile(deps, profile.discordId, true), memberTalkNeeds(profile.discordId)]);
    return c.json({ ...profile, sits, talkNeeds });
  });

  // הוספה לצוות: השם נלקח מהשם שלו בשרת. הכינוי, הרול והחדר נעשים בדיסקורד דרך התור
  app.post("/admin/staff", async (c) => {
    const b = await body(c, z.object({ discordId, rankKey: z.string().min(1) }));
    const member = await deps.discord.member(b.discordId);
    if (!member) throw new NgError("המשתמש לא נמצא בשרת הדיסקורד", "NOT_FOUND");
    const { member: m } = await addStaff(c.get("actor"), { discordId: b.discordId, niceName: extractNiceName(member.displayName), rankKey: b.rankKey }, gw, { level: await roleLevel(c) });
    return c.json({ discordId: m.discordId, niceName: m.niceName }, 201);
  });

  app.post("/admin/staff/:id/rank", async (c) => {
    const b = await body(c, z.object({ rankKey: z.string().min(1), reason: text(500), notes: text(500), confirmInactive: z.boolean().optional() }));
    const id = c.req.param("id");
    const r = await setRank(c.get("actor"), id, b.rankKey, gw, { confirmInactive: b.confirmInactive, level: await roleLevel(c), reason: b.reason, notes: b.notes });
    await notifyRankChange(gw, id, r.from.displayName, r.rank.displayName);
    return c.json({ rankName: r.rank.displayName });
  });

  app.patch("/admin/staff/:id", async (c) => {
    const b = await body(c, z.object({
      niceName: text(32).optional(),
      activity: activity.optional(),
      notSlot: z.boolean().optional(),
      notSlotReason: z.string().max(200).optional(),
    }));
    const id = c.req.param("id");
    const actor = c.get("actor");
    if (b.niceName !== undefined) await setNiceName(actor, id, b.niceName, gw);
    if (b.activity !== undefined) await setActivity(actor, id, b.activity);
    if (b.notSlot !== undefined) await setNotSlot(actor, id, b.notSlot, b.notSlotReason);
    return c.json({ ok: true });
  });

  app.post("/admin/staff/:id/notes", async (c) => {
    const b = await body(c, z.object({ text: text(1000) }));
    await addNote(c.get("actor"), c.req.param("id"), b.text);
    return c.json({ ok: true }, 201);
  });

  // הסרה מהצוות. עם חסימה: החסימה קודם, כשהוא עוד בצוות (כמו בבוט), ואז הסרה ו-Kick
  app.post("/admin/staff/:id/remove", async (c) => {
    const b = await body(c, z.object({
      newRole: z.enum(["שחקן", "אזרח"]), reason: text(500), notes: text(500),
      blacklist: durationSchema.extend({ reason: z.string().max(300).optional() }).optional(),
    }));
    const id = c.req.param("id");
    const actor = c.get("actor");
    // הסרה עם חסימה: צריך גם את הרשאת הרשימה השחורה
    if (b.blacklist && !c.get("perms").has("blacklist")) throw new NgError("אין לך הרשאה לחסום ברשימה השחורה", "FORBIDDEN");
    let blocked = b.blacklist ? await activeBlacklist(id) : null;
    if (b.blacklist && !blocked) {
      const name = (await prisma.staffMember.findUnique({ where: { discordId: id } }))?.niceName;
      blocked = await addToBlacklist(actor, id, b.blacklist.reason?.trim() || b.reason, expiryOf(b.blacklist), { name, notes: b.notes });
    }
    // ההסרה והפעולה בתור יחד: לא יכול לקרות שהוסר במערכת ונשאר בדיסקורד.
    // נחסם: החדר האישי נמחק. אחרת: ההנהלה נשאלת מה לעשות איתו
    await removeStaff(actor, id, (tx) => enqueue("expel_member", { discordId: id, reason: "staff bot: removed from staff (website)", blacklisted: !!blocked, actor }, tx), { newRole: b.newRole, reason: b.reason, notes: b.notes });
    return c.json({ blacklist: blocked ? { number: blocked.number, expiresAt: blocked.expiresAt } : null });
  });

  // החלטה על החדר האישי של מי שהוסר. רק אחרי הסרה, ובאותו כלל דרגות כמו שאר הפעולות
  app.post("/admin/staff/:id/channel", async (c) => {
    const b = await body(c, z.object({ action: z.enum(["archive", "delete", "keep"]) }));
    const id = c.req.param("id");
    const staff = await prisma.staffMember.findUnique({ where: { discordId: id } });
    if (staff?.status !== "REMOVED") throw new NgError("אפשר להחליט על החדר רק של מי שכבר הוסר מהצוות.", "CONFLICT");
    await assertCanActOn(c.get("actor"), id);
    await enqueue("channel_decision", { discordId: id, action: b.action, actor: c.get("actor") });
    return c.json({ ok: true }, 202);
  });

  // ---------- אזהרות ----------

  app.get("/admin/warnings", async (c) => {
    const members = await prisma.staffMember.findMany({
      where: { status: { not: "REMOVED" }, warnings: { some: { active: true } } },
      include: { rank: true, warnings: { where: { active: true }, orderBy: { issuedAt: "asc" } } },
    });
    const rows = await Promise.all(members.map(async (m) => {
      const s = await warningSummary(m.discordId);
      return {
        discordId: m.discordId, niceName: m.niceName, rankName: m.rank.displayName, weight: s.weight, score: s.score,
        warnings: m.warnings.map((w) => ({
          id: w.id, number: w.number, type: w.type, typeLabel: typeLabel(w.type), reason: w.reason, detail: w.detail, notes: w.notes,
          issuedBy: w.issuedBy, issuedAt: w.issuedAt, expiresAt: w.expiresAt,
        })),
      };
    }));
    return c.json(rows.sort((a, b) => b.weight - a.weight));
  });

  app.post("/admin/staff/:id/warnings", async (c) => {
    const b = await body(c, z.object({
      reason: text(300),
      detail: text(1000),
      notes: text(500),
      type: z.enum(["SINGLE", "DOUBLE", "PRE_REMOVAL"]).optional(),
      days: z.number().int().min(0).max(3650).nullish(),
      until: z.string().max(20).nullish(),
    }));
    const expiresAt = b.until ? endOfIsraelDay(parseDay(b.until))
      : b.days === 0 ? null
      : b.days ? new Date(Date.now() + b.days * DAY)
      : undefined;
    const { warning, summary } = await giveWarning(c.get("actor"), { discordId: c.req.param("id"), reason: b.reason, detail: b.detail, notes: b.notes, type: b.type, expiresAt }, gw);
    return c.json({ number: warning.number, score: summary.score }, 201);
  });

  app.post("/admin/warnings/:id/remove", async (c) => {
    const b = await body(c, z.object({ why: z.string().max(300).optional() }));
    await removeWarning(c.get("actor"), c.req.param("id"), b.why, gw);
    return c.json({ ok: true });
  });

  // ---------- היעדרויות ----------

  app.get("/admin/absences", async (c) => {
    const now = new Date();
    const [leaves, pending] = await Promise.all([
      prisma.leave.findMany({ where: { endedEarly: false, toDate: { gte: now } }, include: { staff: { include: { rank: true } } }, orderBy: { fromDate: "asc" } }),
      pendingLeaveRequests(),
    ]);
    const who = (s: { discordId: string; niceName: string; rank: { displayName: string } }) => ({ discordId: s.discordId, niceName: s.niceName, rankName: s.rank.displayName });
    return c.json({
      current: leaves.filter((l) => l.fromDate <= now).map((l) => ({ ...who(l.staff), fromDate: l.fromDate, toDate: l.toDate, reason: l.reason })),
      upcoming: leaves.filter((l) => l.fromDate > now).map((l) => ({ ...who(l.staff), fromDate: l.fromDate, toDate: l.toDate, reason: l.reason })),
      pending: pending.map((r) => ({ id: r.id, number: r.number, ...who(r.staff), fromDate: r.fromDate, toDate: r.toDate, reason: r.reason, createdAt: r.createdAt })),
    });
  });

  app.post("/admin/absences", async (c) => {
    const b = await body(c, z.object({ discordId, from: z.string().max(20), to: z.string().max(20), reason: z.string().max(300).optional() }));
    const from = startOfIsraelDay(parseDay(b.from)), to = endOfIsraelDay(parseDay(b.to));
    if (to < from) throw new NgError("תאריך הסיום לפני תאריך ההתחלה");
    await addLeave(c.get("actor"), b.discordId, from, to, b.reason?.trim() || undefined, gw, { owner: c.get("owner") });
    return c.json({ ok: true }, 201);
  });

  app.post("/admin/absences/:id/end", async (c) => {
    const n = await endLeave(c.get("actor"), c.req.param("id"), gw);
    if (!n) throw new NgError("לחבר הצוות אין כרגע היעדרות פעילה", "NOT_FOUND");
    return c.json({ ok: true });
  });

  // אישור / דחייה. הכרטיס בערוץ הבקשות בדיסקורד מתעדכן והכפתורים יורדים
  app.post("/admin/absence-requests/:id/decide", async (c) => {
    const b = await body(c, z.object({ approve: z.boolean(), reason: z.string().max(500).optional() }));
    const id = c.req.param("id");
    await decideLeaveRequest(c.get("actor"), id, b.approve, b.reason?.trim() || undefined, gw);
    await enqueue("refresh_leave_request", { requestId: id });
    return c.json({ ok: true });
  });

  // ---------- פעילות וקידומים ----------

  // ?week=<תחילת שבוע> מחזיר שבוע שנשמר בהיסטוריה. בלי: הפעילות לפי הטבלאות האחרונות
  app.get("/admin/activity", async (c) => {
    const week = c.req.query("week");
    if (!week) return c.json(await evaluateActivity(c.get("actor"), { update: false }));
    const d = new Date(week);
    if (Number.isNaN(+d)) throw new NgError("שבוע לא תקין");
    return c.json(await savedWeekActivity(d));
  });

  app.get("/admin/activity/weeks", async (c) => c.json({ weeks: await activityWeekList() }));

  app.post("/admin/activity/import", async (c) => {
    const b = await body(c, z.object({ link: z.string().max(300) }));
    const m = b.link.match(/channels\/(\d+)\/(\d+)\/(\d+)/);
    if (!m) throw new NgError("צריך קישור להודעה (קליק ימני על ההודעה ← Copy Message Link)");
    if (m[1] !== deps.config.guildId) throw new NgError("הקישור הוא להודעה משרת דיסקורד אחר");
    await enqueue("import_message", { channelId: m[2], messageId: m[3], actor: c.get("actor") });
    return c.json({ ok: true }, 202);
  });

  app.get("/admin/promo", async (c) => {
    const [list, ranks] = await Promise.all([eligibleForPromotion(), prisma.rankConfig.findMany()]);
    const name = (k: string) => ranks.find((r) => r.key === k)?.displayName ?? k;
    return c.json(list.map((p) => ({ ...p, rankName: name(p.rankKey), nextRankName: name(p.nextRank) })));
  });

  // ---------- רשימה שחורה ----------

  app.get("/admin/blacklist", async (c) => c.json(await withLockNames(await listBlacklist())));

  // בדיקה לפי Discord ID (לכל מי שרואה את האתר): חסום עכשיו? והיסטוריה. גם למי שלא בשרת
  app.get("/admin/blacklist/:id", async (c) => {
    const id = discordId.parse(c.req.param("id"));
    const [check, user] = await Promise.all([blacklistCheck(id), deps.discord.user(id).catch(() => null)]);
    const names = await displayNames(deps, check.history.flatMap((h) => [h.by, h.liftedBy ?? "", h.lockedBy ?? ""]));
    const [active] = check.active ? await withLockNames([check.active]) : [null];
    const ranks = Object.fromEntries((await prisma.rankConfig.findMany()).map((r) => [r.key, r.displayName]));
    const nameOf = (x: string | null) => (x ? names.get(x) ?? null : null);
    return c.json({
      ...check,
      // משתמש שלא קיים בדיסקורד: כנראה ה-ID הועתק לא נכון
      user: user ? { name: user.name } : null,
      active: active ? { ...active, byName: nameOf(active.by), lockedByName: nameOf(active.lockedBy) } : null,
      staff: check.staff ? { ...check.staff, rankName: ranks[check.staff.rankKey] ?? check.staff.rankKey } : null,
      history: check.history.map((h) => ({
        ...h, byName: nameOf(h.by), liftedByName: nameOf(h.liftedBy), staffRankName: h.staffRank ? ranks[h.staffRank] ?? h.staffRank : null,
      })),
      total: check.history.length,
    });
  });

  // לפי Discord ID, גם של מי שלא בשרת. ה-ID נבדק מול דיסקורד, והשם נשמר
  app.post("/admin/blacklist", async (c) => {
    const b = await body(c, durationSchema.extend({ discordId, reason: text(300), notes: text(500), approvedBy: discordId, lock: z.boolean().optional() }));
    const lock = await lockOnAdd(c, b.lock, "blacklist.lock");
    const u = await deps.discord.user(b.discordId);
    if (!u) throw new NgError(`אין בדיסקורד משתמש עם ה-ID ${b.discordId}. כדאי לבדוק שהמספר הועתק נכון`);
    if (!(await deps.discord.user(b.approvedBy))) throw new NgError(`אין בדיסקורד משתמש עם ה-ID ${b.approvedBy} שמופיע ב"אישור". כדאי לבדוק שהמספר הועתק נכון`);
    const actor = c.get("actor");
    const e = await addToBlacklist(actor, b.discordId, b.reason, expiryOf(b), { name: u.name, lock, notes: b.notes, approvedBy: b.approvedBy });
    // חבר צוות: החסימה נרשמה כשהוא עוד בצוות. עכשיו הסרה מלאה ו-Kick
    if (e.staffRank) {
      await removeStaff(actor, b.discordId, undefined, { newRole: "אזרח", reason: b.reason, notes: b.notes });
      await enqueue("expel_member", { discordId: b.discordId, reason: "staff bot: blacklisted (website)", blacklisted: true, actor });
    }
    return c.json({ number: e.number, expiresAt: e.expiresAt, removedFromStaff: !!e.staffRank }, 201);
  });

  app.post("/admin/blacklist/:id/lift", async (c) => {
    const b = await body(c, z.object({ why: z.string().max(300).optional() }));
    const e = await liftBlacklist(c.get("actor"), c.req.param("id"), b.why?.trim() || undefined, await roleLevel(c));
    return c.json({ number: e.number });
  });

  // נעילה / פתיחה של חסימה קיימת
  app.post("/admin/blacklist/:id/lock", async (c) => {
    const b = await body(c, z.object({ locked: z.boolean() }));
    await setBlacklistLock(c.get("actor"), c.req.param("id"), b.locked, await roleLevel(c));
    return c.json({ ok: true });
  });

  // ---------- עיכוב דרגה ----------

  app.get("/admin/rankholds", async (c) => c.json(await withLockNames(await listRankHolds())));

  app.post("/admin/rankholds", async (c) => {
    const b = await body(c, durationSchema.extend({ discordId, reason: text(300), lock: z.boolean().optional() }));
    const lock = await lockOnAdd(c, b.lock, "rankhold.lock");
    const h = await addRankHold(c.get("actor"), b.discordId, b.reason, expiryOf(b), gw, { lock });
    return c.json({ number: h.number, expiresAt: h.expiresAt }, 201);
  });

  app.post("/admin/rankholds/:id/lift", async (c) => {
    const b = await body(c, z.object({ why: z.string().max(300).optional() }));
    await liftRankHold(c.get("actor"), c.req.param("id"), b.why?.trim() || undefined, gw, await roleLevel(c));
    return c.json({ ok: true });
  });

  app.post("/admin/rankholds/:id/lock", async (c) => {
    const b = await body(c, z.object({ locked: z.boolean() }));
    await setRankHoldLock(c.get("actor"), c.req.param("id"), b.locked, await roleLevel(c));
    return c.json({ ok: true });
  });

  // ---------- הגדרות ----------

  app.get("/admin/config", async (c) => {
    const [ranks, s] = await Promise.all([prisma.rankConfig.findMany({ orderBy: { level: "desc" } }), getSettings()]);
    const { managerRoleId: _m, alertChannelId: _a, reportChannelId: _r, ...editable } = s;
    return c.json({ ranks, settings: editable, logKinds: LOG_KINDS });
  });

  app.patch("/admin/config/ranks/:key", async (c) => {
    const b = await body(c, z.object({
      displayName: text(40).optional(), roleId: snowflake.nullable().optional(), categoryId: snowflake.nullable().optional(),
      nickPrefix: z.string().max(10).optional(), channelSuffix: z.string().max(30).optional(),
      minDaysForPromo: z.number().int().min(0).max(100000).optional(),
      // הערה למי שמתקדם לדרגה הזו (מידע בלבד). ריק = בלי הערה
      promoNote: z.string().trim().max(200).nullable().optional().transform((v) => (v === "" ? null : v)),
      minReports: z.number().int().min(0).max(100000).optional(), minTickets: z.number().int().min(0).max(100000).optional(),
    }));
    await assertSafeConfig(c, [b.roleId], [b.categoryId]);
    return c.json(await updateRank(c.get("actor"), c.req.param("key"), b));
  });

  const mgmtPatch = z.object({
    adminRoleId: snowflake.nullable(), ignoredRoleIds: z.array(snowflake).max(50), excludedRoleIds: z.array(snowflake).max(50),
    source: z.enum(MGMT_SOURCES), secondRoleIds: z.array(snowflake).max(50), secondExcludedRoleIds: z.array(snowflake).max(50),
  }).partial();

  /** הגדרות ההנהלה אחרי השינוי. נזרק אם השרת השני נבחר בלי שרת או בלי רולים (זה היה מוציא את כולם) */
  const nextMgmt = (s: Settings, patch: z.infer<typeof mgmtPatch>, secondGuildId: string | null) => {
    const next = { ...s.mgmt, ...patch };
    if (next.source === "second") {
      if (!secondGuildId) throw new NgError("כדי לזהות הנהלה לפי השרת השני צריך קודם לקבוע את השרת השני");
      if (!next.secondRoleIds?.length) throw new NgError("בחר לפחות רול אחד בשרת השני שנחשב הנהלה");
    }
    return next;
  };

  /** מה יקרה לרשימת ההנהלה עם ההגדרות האלה, בלי לשנות כלום */
  const previewMgmt = async (cfg: Settings["mgmt"], secondGuildId: string | null) => {
    const guildId = cfg.source === "second" ? secondGuildId! : deps.config.guildId;
    const [roles, members, ranks] = await Promise.all([
      deps.discord.rolesOf(guildId), deps.discord.membersOf(guildId),
      prisma.rankConfig.findMany({ where: { roleId: { not: null } }, select: { roleId: true } }),
    ]).catch((e: Error) => {
      throw new NgError(cfg.source === "second"
        ? `אי אפשר לקרוא את חברי השרת השני. צריך שהבוט יהיה בשרת ושתהיה לו גישה לרשימת החברים (${e.message.slice(0, 80)})`
        : `אי אפשר לקרוא את חברי השרת הראשי (${e.message.slice(0, 80)})`);
    });
    const view = { roles, everyoneId: guildId, rankRoleIds: ranks.map((r) => r.roleId!) };
    const list = members.map((m) => mgmtEntryOf(m, view, cfg)).filter((e): e is MgmtSyncEntry => !!e);
    return { source: cfg.source, total: list.length, ...(await previewMgmtSync(list)) };
  };

  // רול הניהול וערוצי ההתראות והדוחות לא נערכים מהאתר (נקבעים ב-/setup)
  const settingsPatch = z.object({
    activityChannelId: snowflake.nullable(), archiveCategoryId: snowflake.nullable(), approvalRoleId: snowflake.nullable(),
    exceptionsChannelId: snowflake.nullable(), exceptionsRoleId: snowflake.nullable(), talkBoardChannelId: snowflake.nullable(),
    staffBaseRoleIds: z.array(snowflake).max(5), channelAccessRoleIds: z.array(snowflake).max(5),
    logChannels: z.object(Object.fromEntries(LOG_KINDS.map((k) => [k, snowflake.nullable()]))).partial(),
    dm: z.object({ warnGiven: z.boolean(), warnRemoved: z.boolean(), warnExpired: z.boolean(), rankChanged: z.boolean(), rankHold: z.boolean() }).partial(),
    weeklyReport: z.object({ enabled: z.boolean(), day: z.number().int().min(0).max(6), hour: z.number().int().min(0).max(23) }).partial(),
    warnExpiryDays: z.object({ SINGLE: z.number().int().min(1).nullable(), DOUBLE: z.number().int().min(1).nullable(), PRE_REMOVAL: z.number().int().min(1).nullable() }).partial(),
    warnWeight: z.object({ SINGLE: z.number().int().min(0), DOUBLE: z.number().int().min(0), PRE_REMOVAL: z.number().int().min(0) }).partial(),
    alertWeightThreshold: z.number().int().min(1).max(100),
    expiryReminderDays: z.number().int().min(0).max(60),
    activityThresholds: z.object({ active: z.number().int().min(1).max(100), partial: z.number().int().min(0).max(100) }).partial(),
    activityStreak: z.object({ enabled: z.boolean(), weeks: z.number().int().min(1).max(12) }).partial(),
    talkNeeds: z.object({ enabled: z.boolean(), seriousWeeks: z.number().int().min(2).max(12) }).partial().strict(),
    promoActiveWeeks: z.number().int().min(0).max(12),
    mgmt: mgmtPatch,
    secondGuild: z.object({ guildId: snowflake.nullable() }),
    activitySource: z.object({
      enabled: z.boolean(), dryRun: z.boolean(),
      reportsChannelId: snowflake.nullable(), ticketsChannelId: snowflake.nullable(),
      reportsAuthorId: snowflake.nullable(), ticketsAuthorId: snowflake.nullable(),
    }).partial().strict(),
    // since לא נשלח מבחוץ: הוא נקבע כשמפעילים, כדי שאי אפשר יהיה להציף את השרת השני בעבר
    mirror: z.object({
      enabled: z.boolean(), blacklistRoleId: snowflake.nullable(),
      channels: z.object(Object.fromEntries(MIRROR_KINDS.map((k) => [k, snowflake.nullable()]))).partial().strict(),
    }).partial().strict(),
    ai: z.object({
      enabled: z.boolean(), model: z.enum(Object.keys(AI_MODELS) as [AiModel, ...AiModel[]]),
      monthlyUsd: z.number().min(0).max(1000), dailyPerUser: z.number().int().min(1).max(500),
    }).partial().strict(),
  }).partial().strict();

  // ---------- מטריצת ההרשאות (רק לבעלים, נאכף ב-routePerms) ----------

  app.get("/admin/permissions", async (c) => {
    const s = await getSettings();
    return c.json({
      keys: PERM_KEYS.map((key) => ({ key, label: PERM_LABELS[key], ownerOnlyByDefault: OWNER_ONLY_BY_DEFAULT.includes(key), inheritsFrom: PERM_INHERIT[key] ?? null })),
      matrix: s.permissions,
      managerRoleId: s.managerRoleId,
    });
  });

  app.put("/admin/permissions", async (c) => {
    const b = await body(c, z.object({ matrix: z.partialRecord(z.enum(PERM_KEYS), z.array(snowflake).max(25)) }));
    await updateSettings({ permissions: b.matrix as PermMatrix });
    await audit(c.get("actor"), "config.permissions", undefined, b.matrix);
    return c.json({ ok: true });
  });

  app.patch("/admin/config/settings", async (c) => {
    // מטריצת ההרשאות נערכת רק בעמוד ההרשאות, ורק על ידי הבעלים
    const raw = await c.req.raw.clone().json().catch(() => ({}));
    if (raw && typeof raw === "object" && "permissions" in raw) throw new NgError("את ההרשאות עורכים רק בעמוד ההרשאות", "FORBIDDEN");
    const b = await body(c, settingsPatch);
    await assertSafeConfig(
      c,
      [b.approvalRoleId, b.exceptionsRoleId, b.mgmt?.adminRoleId, ...(b.staffBaseRoleIds ?? []), ...(b.channelAccessRoleIds ?? [])],
      [b.activityChannelId, b.archiveCategoryId, b.exceptionsChannelId, b.talkBoardChannelId, ...Object.values((b.logChannels ?? {}) as Record<string, string | null>)],
    );
    // שינוי השרת השני יכול להוציא נתונים החוצה, ולכן רק הבעלים, גם אם הרשאת ההגדרות הועברה
    if (b.secondGuild && !c.get("owner")) throw new NgError("רק הבעלים יכולים לקבוע את השרת השני", "FORBIDDEN");
    // העוזר עולה כסף: רק הבעלים קובעים את התקציב ואת המודל
    if (b.ai && !c.get("owner")) throw new NgError("רק הבעלים יכולים לשנות את הגדרות העוזר", "FORBIDDEN");
    const before = await getSettings();
    // גם הסרת השרת השני נבדקת: אם ההנהלה לפיו, אי אפשר להשאיר אותה בלי שרת
    const mgmtAfter = b.mgmt || b.secondGuild ? nextMgmt(before, b.mgmt ?? {}, b.secondGuild ? b.secondGuild.guildId : before.secondGuild.guildId) : before.mgmt;
    // שינוי מכוון של מקור ההנהלה או של הרולים בשרת השני (אחרי תצוגה מקדימה): מותר שהרבה ייצאו בבת אחת
    const same = (a: string[] = [], c: string[] = []) => a.length === c.length && a.every((x) => c.includes(x));
    const mgmtSourceChanged = mgmtAfter.source !== before.mgmt.source
      || (mgmtAfter.source === "second" && (!same(mgmtAfter.secondRoleIds, before.mgmt.secondRoleIds) || !same(mgmtAfter.secondExcludedRoleIds, before.mgmt.secondExcludedRoleIds)))
      || (mgmtAfter.source === "second" && !!b.secondGuild && b.secondGuild.guildId !== before.secondGuild.guildId);
    // הפעלה: רק מה שקורה מעכשיו נשלח
    const mirror = b.mirror?.enabled && !before.mirror.enabled ? { ...b.mirror, since: new Date().toISOString() } : b.mirror;
    await updateSettings({ ...b, ...(mirror ? { mirror } : {}) } as Partial<Settings>);
    await audit(c.get("actor"), "config.settings", undefined, b);
    if (b.secondGuild && b.secondGuild.guildId !== before.secondGuild.guildId) await enqueue("register_commands", {});
    // הגדרות ההנהלה השתנו: הבוט מחשב מחדש מי הנהלה (בלי לחכות לסנכרון השעתי)
    if (b.mgmt || mgmtSourceChanged) await enqueue("sync_mgmt", mgmtSourceChanged ? { force: true } : {});
    return c.json({ ok: true });
  });

  app.get("/admin/discord/roles", async (c) => c.json(await deps.discord.roles()));
  app.get("/admin/discord/channels", async (c) => c.json(await deps.discord.channels()));
  // הערוצים של השרת השני. לפני שהבוט נכנס אליו דיסקורד מסרב, וזה מצב רגיל
  app.get("/admin/discord/second-guild/channels", async (c) => {
    const { guildId } = (await getSettings()).secondGuild;
    const channels = guildId ? await deps.discord.channelsOf(guildId).catch(() => null) : null;
    return c.json({ joined: !!channels, channels: channels ?? [] });
  });

  // הרולים של השרת השני, לבחירת רולי ההנהלה. לפני שהבוט נכנס אליו דיסקורד מסרב, וזה מצב רגיל
  app.get("/admin/discord/second-guild/roles", async (c) => {
    const { guildId } = (await getSettings()).secondGuild;
    const roles = guildId ? await deps.discord.rolesOf(guildId).catch(() => null) : null;
    return c.json({ joined: !!roles, roles: roles ?? [] });
  });

  // תצוגה מקדימה: מי ייכנס להנהלה, מי ייצא ומי ישנה דרגה, עם ההגדרות שבטופס (לפני שמירה)
  app.post("/admin/config/mgmt-preview", async (c) => {
    const b = await body(c, mgmtPatch.strict());
    const s = await getSettings();
    return c.json(await previewMgmt(nextMgmt(s, b, s.secondGuild.guildId), s.secondGuild.guildId));
  });

  // ---------- דוח, מצב המערכת, סנכרון ----------

  app.get("/admin/report", async (c) => c.json(await buildWeeklyReport()));

  app.post("/admin/report/send", async (c) => {
    await publishWeeklyReport(gw, c.get("actor").id);
    return c.json({ ok: true }, 202);
  });

  // פעולה שנכשלה: לנסות שוב (למשל אחרי תקלה ארוכה בדיסקורד)
  app.post("/admin/queue/:id/retry", async (c) => {
    const id = c.req.param("id");
    if (!(await retryPending(id))) throw new NgError("הפעולה לא נמצאה או שכבר בוצעה", "NOT_FOUND");
    await audit(c.get("actor"), "queue.retry", id);
    return c.json({ ok: true }, 202);
  });

  app.get("/admin/status", async (c) => {
    const [lease, pending, failed, unposted, lastPosted] = await Promise.all([
      leaseHolder(),
      prisma.pendingAction.count({ where: { done: false, attempts: { lt: MAX_ATTEMPTS } } }),
      prisma.pendingAction.findMany({ where: { done: false, attempts: { gte: MAX_ATTEMPTS } }, orderBy: { createdAt: "desc" }, take: 50 }),
      prisma.auditLog.count({ where: { postedAt: null, postTries: { lt: 5 } } }),
      prisma.auditLog.findFirst({ where: { postedAt: { not: null } }, orderBy: { postedAt: "desc" }, select: { postedAt: true } }),
    ]);
    const botAlive = !!lease && new Date(lease.expiresAt) > new Date();
    const [aiSettings, aiSpend] = await Promise.all([getSettings().then((x) => x.ai), monthSpend()]);
    return c.json({
      ai: { configured: !!deps.ai?.client && !!deps.ai?.db, enabled: aiSettings.enabled, model: aiSettings.model, monthlyUsd: aiSettings.monthlyUsd, ...aiSpend },
      bot: { alive: botAlive, instance: lease?.holder ?? null, leaseUntil: lease?.expiresAt ?? null },
      queue: { pending, failed: failed.map((f) => ({ id: f.id, kind: f.kind, error: f.lastError, createdAt: f.createdAt })) },
      logs: { waiting: unposted, lastPostedAt: lastPosted?.postedAt ?? null },
    });
  });

  app.post("/admin/sync", async (c) => {
    const staff = await prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, select: { discordId: true } });
    // סנכרון ידני: הבוט גם מעדכן דרגה לפי רול הדרגה בדיסקורד, אם השתנתה שם
    for (const s of staff) await enqueue("sync_member", { discordId: s.discordId, reconcile: true });
    await audit(c.get("actor"), "cmd.sync", undefined, { count: staff.length });
    return c.json({ queued: staff.length }, 202);
  });
  // ---------- הודעה פרטית מהאתר (דרך הבוט) ----------

  app.post("/admin/staff/:id/message", async (c) => {
    const b = await body(c, z.object({ text: text(1500) }));
    const id = c.req.param("id");
    const actor = c.get("actor");
    const staff = await prisma.staffMember.findUnique({ where: { discordId: id } });
    if (!staff || staff.status === "REMOVED") throw new NgError("אפשר לשלוח הודעה רק לחבר צוות פעיל", "NOT_FOUND");
    await assertCanActOn(actor, id);
    await enqueue("dm", {
      discordId: id,
      message: { tone: "info", title: "📨 הודעה מההנהלה", description: b.text, fields: [{ name: "נשלח על ידי", value: `<@${actor.id}>` }] },
    });
    await audit(actor, "staff.message", id, { text: b.text });
    return c.json({ ok: true }, 202);
  });

  /**
   * הודעה לכמה חברי צוות בבת אחת: בקשה אחת ולוג אחד מרוכז, במקום לוג לכל אחד.
   * כל אחד נבדק בנפרד באותם כללים כמו הודעה בודדת. מי שלא עובר נרשם כנכשל, והשאר מקבלים.
   */
  app.post("/admin/staff/message-bulk", async (c) => {
    const b = await body(c, z.object({ text: text(1500), ids: z.array(discordId).min(1).max(500) }));
    const actor = c.get("actor");
    const ids = [...new Set(b.ids)];
    const staff = new Map((await prisma.staffMember.findMany({ where: { discordId: { in: ids } } })).map((s) => [s.discordId, s]));
    const sent: { id: string; name: string }[] = [];
    const failed: { id: string; name: string; error: string }[] = [];
    for (const id of ids) {
      const s = staff.get(id);
      const name = s?.niceName ?? id;
      try {
        if (!s || s.status === "REMOVED") throw new NgError("אפשר לשלוח הודעה רק לחבר צוות פעיל", "NOT_FOUND");
        await assertCanActOn(actor, id);
      } catch (e) {
        failed.push({ id, name, error: e instanceof Error ? e.message : "שגיאה" });
        continue;
      }
      await enqueue("dm", {
        discordId: id,
        message: { tone: "info", title: "📨 הודעה מההנהלה", description: b.text, fields: [{ name: "נשלח על ידי", value: `<@${actor.id}>` }] },
      });
      sent.push({ id, name });
    }
    if (sent.length) await audit(actor, "staff.message.bulk", undefined, { text: b.text, to: sent, failed: failed.map((f) => f.name) });
    return c.json({ sent: sent.length, failed }, 202);
  });

  // ---------- יומן פעולות ----------

  app.get("/admin/log", async (c) => {
    const limit = Math.min(Number(c.req.query("limit")) || 50, 200);
    const before = c.req.query("before");
    const rows = await logRows(deps, { member: c.req.query("member"), group: c.req.query("group"), before: before ? new Date(before) : undefined, limit });
    return c.json({ rows, next: rows.length === limit ? rows[rows.length - 1]!.at : null });
  });

  // ---------- ארכיון דוחות וגרפים ----------

  app.get("/admin/reports", async (c) => c.json(await listReports()));

  app.get("/admin/reports/:id", async (c) => {
    const r = await getReport(c.req.param("id"));
    if (!r) throw new NgError("הדוח לא נמצא", "NOT_FOUND");
    return c.json(r);
  });

  app.get("/admin/stats", async (c) => {
    const weeks = Math.min(Math.max(Number(c.req.query("weeks")) || 12, 1), 52);
    const [counts, activity, archive] = await Promise.all([weeklyCounts(weeks), activityHistory(), listReports(26)]);
    return c.json({ weeks: counts, activity, team: archive.reverse().map((r) => ({ at: r.createdAt, ...(r.stats as object) })) });
  });

  // ---------- ייצוא לאקסל ----------

  app.get("/admin/export/:kind", async (c) => {
    const kind = c.req.param("kind");
    let csv: string;
    if (kind === "staff") {
      const list = await listStaff({});
      csv = toCsv(
        ["שם", "Discord ID", "דרגה", "פעילות", "אחוז פעילות", "לא סלוט", "סיבת לא סלוט", "בהיעדרות", "קידום מעוכב", "הצטרף", "בדרגה מאז"],
        list.map((m) => [m.niceName, m.discordId, m.rankName, ACTIVITY_HE[m.activity], m.activityPct, m.notSlot ? "כן" : "", m.notSlotReason,
          m.onLeave ? "כן" : "", m.held ? "כן" : "", formatDate(m.joinedAt), formatDate(m.rankSince)]),
      );
    } else if (kind === "warnings") {
      const list = await prisma.warning.findMany({ include: { staff: true }, orderBy: { issuedAt: "desc" }, take: 5000 });
      csv = toCsv(
        ["מספר", "שם", "Discord ID", "סוג", "סיבה", "ניתנה", "ניתנה על ידי", "תרד", "פעילה", "סיבת הסרה"],
        list.map((w) => [w.number, w.staff.niceName, w.staff.discordId, typeLabel(w.type), w.reason, formatDate(w.issuedAt), w.issuedBy,
          w.expiresAt ? formatDate(w.expiresAt) : "ללא תפוגה", w.active ? "כן" : "", w.removeWhy]),
      );
    } else if (kind === "activity") {
      const ev = await evaluateActivity(c.get("actor"), { update: false });
      csv = toCsv(
        ["שם", "Discord ID", "דרגה", "אחוז", "פעילות", "דוחות", "שאלות", "טיקטים"],
        ev.results.map((r) => [r.niceName, r.discordId, r.rankName, r.pct, ACTIVITY_HE[r.status], r.reports, r.questions, r.tickets]),
      );
    } else {
      // kind === "log" (הנתיב מוגבל ב-routePerms). יומן הפעולות דורש גם את הרשאת היומן
      if (!c.get("perms").has("log")) throw new NgError("אין לך הרשאה ליומן הפעולות", "FORBIDDEN");
      const rows = await logRows(deps, { limit: 5000 });
      csv = toCsv(
        ["תאריך", "פעולה", "חבר צוות", "Discord ID", "בוצע על ידי", "מקור", "פרטים"],
        rows.map((r) => [new Date(r.at).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem" }), r.title, r.target?.name, r.target?.id,
          r.actor.name ?? r.actor.id, SOURCE_HE[r.source], r.fields.map((f) => `${f.name}: ${f.value}`).join(" | ")]),
      );
    }
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
    await audit(c.get("actor"), "cmd.export", undefined, { kind });
    return c.body(csv, 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${kind}-${date}.csv"`,
      "cache-control": "no-store",
    });
  });
}

const ACTIVITY_HE: Record<string, string> = { ACTIVE: "פעיל", PARTIAL: "פעיל חלקית", INACTIVE: "לא פעיל" };
const SOURCE_HE: Record<string, string> = { DISCORD: "דיסקורד", WEB: "אתר", SYSTEM: "מערכת", IMPORT: "ייבוא" };

/** סינון היומן לפי סוג: תחילית הפעולה */
const LOG_GROUPS: Record<string, string[]> = {
  staff: ["staff.", "channel."], warn: ["warn."], blacklist: ["blacklist."], rankhold: ["rankhold."], leave: ["leave."],
  system: ["config.", "cmd.", "setup.", "activity.", "rank."],
};

/** שמות של מי שלא בצוות (בעלים, הנהלה), מדיסקורד. נשמרים לכמה דקות כדי לא לפנות לדיסקורד בכל טעינה */
const NAME_TTL = 10 * 60_000;
const nameCache = new Map<string, { name: string | null; at: number }>();

/**
 * שם לכל ID: חבר צוות ← השם בשרת הדיסקורד ← השם מהכניסה לאתר ← השם שנשמר בחסימה. אחרת null.
 */
export async function displayNames(deps: Deps, ids: string[]): Promise<Map<string, string>> {
  const ids2 = [...new Set(ids.filter((x) => /^\d{17,20}$/.test(x)))];
  const out = new Map<string, string>();
  for (const s of await prisma.staffMember.findMany({ where: { discordId: { in: ids2 } }, select: { discordId: true, niceName: true } })) {
    out.set(s.discordId, s.niceName);
  }
  const rest = ids2.filter((x) => !out.has(x));
  await Promise.all(rest.map(async (x) => {
    const hit = nameCache.get(x);
    if (hit && Date.now() - hit.at < NAME_TTL) { if (hit.name) out.set(x, hit.name); return; }
    // תקלה בדיסקורד לא נשמרת כ"אין שם" ל-10 דקות
    const m = await deps.discord.member(x).then((v) => ({ v }), () => null);
    const name = m?.v ? extractNiceName(m.v.displayName) : null;
    if (m) nameCache.set(x, { name, at: Date.now() });
    if (name) out.set(x, name);
  }));
  const still = ids2.filter((x) => !out.has(x));
  if (still.length) {
    const sessions = await prisma.webSession.findMany({ where: { discordId: { in: still } }, orderBy: { lastSeenAt: "desc" }, select: { discordId: true, name: true } });
    for (const s of sessions) if (!out.has(s.discordId)) out.set(s.discordId, s.name);
    const blocked = await prisma.blacklist.findMany({ where: { discordId: { in: still }, name: { not: null } }, select: { discordId: true, name: true } });
    for (const b of blocked) if (!out.has(b.discordId)) out.set(b.discordId, b.name!);
  }
  return out;
}

/** שורות יומן הפעולות עם שמות ונוסח בעברית (כמו בערוצי הלוג), מהחדשה לישנה */
async function logRows(deps: Deps, q: { member?: string; group?: string; before?: Date; limit: number }) {
  const prefixes = q.group ? LOG_GROUPS[q.group] ?? [] : null;
  const member = q.member && /^\d{17,20}$/.test(q.member) ? q.member : undefined;
  const rows = await prisma.auditLog.findMany({
    where: {
      // כפילויות שלא נשלחות גם ללוג בדיסקורד
      action: { notIn: ["role.detected", "activity.snapshot"], not: { startsWith: "mgmt." } },
      // התפקדויות שיחה והדרכה גלויות רק להנהלה
      AND: [{ action: { not: { startsWith: "auth." } } }, { action: { not: { startsWith: "talk." } } }, { action: { not: { startsWith: "training." } } }, ...(member ? [{ OR: [{ target: member }, { actor: member }] }] : [])],
      ...(prefixes ? { OR: prefixes.map((p) => ({ action: { startsWith: p } })) } : {}),
      ...(q.before && !isNaN(+q.before) ? { createdAt: { lt: q.before } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: q.limit,
  });
  const [ranks, name] = await Promise.all([
    prisma.rankConfig.findMany(),
    displayNames(deps, rows.flatMap((r) => [r.actor, r.target ?? ""])),
  ]);
  const levels = Object.fromEntries(ranks.map((r) => [r.key, r.level]));
  const rankName = Object.fromEntries(ranks.map((r) => [r.key, r.displayName]));
  return rows.map((r) => {
    const { title, fields } = describeAudit(r, routeAudit(r, levels), rankName);
    const target = r.target && /^\d{17,20}$/.test(r.target) ? { id: r.target, name: name.get(r.target) ?? null } : null;
    const auto = r.actor === "system" || r.actor === "cli";
    return {
      id: r.id, at: r.createdAt.toISOString(), source: r.source, title, fields, target,
      actor: { id: r.actor, name: auto ? "אוטומטי" : name.get(r.actor) ?? null },
    };
  });
}

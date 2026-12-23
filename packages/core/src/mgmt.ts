import { prisma, type WarningType } from "@ng/db";
import { audit } from "./audit.js";
import { when } from "./notice.js";
import { computeScore, warningWeight } from "./score.js";
import { getSettings, type Settings } from "./settings.js";
import { NgError, type Actor, type DiscordGateway } from "./types.js";
import { typeLabel } from "./warnings.js";

/**
 * הנהלה: מי שמעל הצוות. אין להם פעילות של רפורטים או טיקטים, רק תיעוד דרגה ואזהרות שיורדות.
 * בדיסקורד לא עושים להם כלום: לא חדר, לא רולים, לא כינוי, לא לוגים לערוצים. רק הודעה פרטית על אזהרה.
 */

const DAY = 86_400_000;
const SYSTEM: Actor = { id: "system", source: "SYSTEM" };

export interface RoleInfo { id: string; name: string; position: number; managed: boolean }

/** הרול הכי גבוה שנחשב דרגה (בלי @everyone, רולים מנוהלים של בוטים ורולי בוט שמתעלמים מהם). */
export function effectiveTopRole(memberRoleIds: string[], roles: RoleInfo[], ignored: string[], everyoneId?: string): RoleInfo | null {
  const ex = new Set(ignored);
  const mine = new Set(memberRoleIds);
  return roles
    .filter((r) => mine.has(r.id) && !r.managed && !ex.has(r.id) && r.id !== everyoneId)
    .sort((a, b) => b.position - a.position)[0] ?? null;
}

/**
 * הנהלה = הרול הכי גבוה שלו (שאינו רול בוט) מעל רול הדרגה הגבוה של הצוות,
 * ואין לו אף רול שמוציא מההנהלה (למשל בעלים). מחזיר את הרול שמוצג כדרגה, או null.
 */
export function mgmtRoleOf(
  memberRoleIds: string[], roles: RoleInfo[], rankRoleIds: string[],
  opts: { ignored: string[]; excluded: string[] }, everyoneId?: string,
): RoleInfo | null {
  const rankTop = Math.max(-1, ...roles.filter((r) => rankRoleIds.includes(r.id)).map((r) => r.position));
  if (rankTop < 0) return null; // בלי רולי דרגה מוגדרים אין "מעל הצוות"
  if (memberRoleIds.some((id) => opts.excluded.includes(id))) return null;
  const top = effectiveTopRole(memberRoleIds, roles, opts.ignored, everyoneId);
  return top && top.position > rankTop ? top : null;
}

/**
 * הנהלה לפי רולים שנבחרו (מצב "השרת השני"): מי שיש לו אחד מהרולים שנבחרו ואין לו רול שמוציא.
 * הדרגה שמוצגת היא הרול הנבחר הכי גבוה שלו.
 */
export function mgmtRoleBySelection(memberRoleIds: string[], roles: RoleInfo[], selected: string[], excluded: string[]): RoleInfo | null {
  if (memberRoleIds.some((id) => excluded.includes(id))) return null;
  const mine = new Set(memberRoleIds);
  return roles.filter((r) => mine.has(r.id) && selected.includes(r.id)).sort((a, b) => b.position - a.position)[0] ?? null;
}

export interface MgmtSyncEntry { discordId: string; name: string; role: { id: string; name: string; position: number } }

/** חבר שרת, בצורה שגם הבוט וגם האתר (REST) יכולים לבנות */
export interface MgmtCandidate { id: string; name: string; roleIds: string[]; bot: boolean }

/** מה צריך כדי לחשב מי הנהלה בשרת אחד */
export interface MgmtGuildView {
  roles: RoleInfo[];
  /** מזהה השרת, שהוא גם המזהה של @everyone */
  everyoneId: string;
  /** רולי הדרגות של הצוות (רק למצב השרת הראשי) */
  rankRoleIds: string[];
}

/** המרה מחבר שרת לרשומת הנהלה, לפי המקור שנבחר בהגדרות. null = לא הנהלה */
export function mgmtEntryOf(m: MgmtCandidate, view: MgmtGuildView, cfg: Settings["mgmt"]): MgmtSyncEntry | null {
  if (m.bot) return null;
  const role = cfg.source === "second"
    ? mgmtRoleBySelection(m.roleIds, view.roles, cfg.secondRoleIds ?? [], cfg.secondExcludedRoleIds ?? [])
    : mgmtRoleOf(m.roleIds, view.roles, view.rankRoleIds, { ignored: cfg.ignoredRoleIds ?? [], excluded: cfg.excludedRoleIds ?? [] }, view.everyoneId);
  return role ? { discordId: m.id, name: m.name, role: { id: role.id, name: role.name, position: role.position } } : null;
}

export interface MgmtPreviewRow { discordId: string; name: string; roleName: string | null }
export interface MgmtPreview {
  /** נכנסים להנהלה (חדשים, או שחוזרים אחרי שיצאו) */
  joining: MgmtPreviewRow[];
  /** נשארים, אבל הדרגה שמוצגת משתנה */
  changing: (MgmtPreviewRow & { fromRoleName: string | null })[];
  /** נשארים בלי שינוי */
  staying: number;
  /** יוצאים מההנהלה (ההיסטוריה והאזהרות נשמרות) */
  leaving: MgmtPreviewRow[];
}

/** מה יקרה אם הרשימה הזו תהיה ההנהלה: בלי לשנות כלום במסד */
export async function previewMgmtSync(list: MgmtSyncEntry[]): Promise<MgmtPreview> {
  const active = await prisma.mgmtMember.findMany({ where: { status: "ACTIVE" }, select: { discordId: true, name: true, topRoleId: true, topRoleName: true } });
  const cur = new Map(active.map((m) => [m.discordId, m]));
  const next = new Set(list.map((e) => e.discordId));
  const out: MgmtPreview = { joining: [], changing: [], staying: 0, leaving: [] };
  for (const e of list) {
    const was = cur.get(e.discordId);
    if (!was) out.joining.push({ discordId: e.discordId, name: e.name, roleName: e.role.name });
    else if (was.topRoleId !== e.role.id) out.changing.push({ discordId: e.discordId, name: e.name, roleName: e.role.name, fromRoleName: was.topRoleName });
    else out.staying++;
  }
  for (const m of active) if (!next.has(m.discordId)) out.leaving.push({ discordId: m.discordId, name: m.name, roleName: m.topRoleName });
  const byName = (a: MgmtPreviewRow, b: MgmtPreviewRow) => a.name.localeCompare(b.name, "he");
  out.joining.sort(byName); out.changing.sort(byName); out.leaving.sort(byName);
  return out;
}

/** עדכון חבר הנהלה אחד (נכנס / שינה רול עליון). כל שינוי ברול העליון נרשם בתיעוד הדרגה. */
export async function upsertMgmtMember(e: MgmtSyncEntry, now = new Date()) {
  const cur = await prisma.mgmtMember.findUnique({ where: { discordId: e.discordId } });
  const data = { name: e.name, topRoleId: e.role.id, topRoleName: e.role.name, topRolePosition: e.role.position, status: "ACTIVE" as const };
  if (!cur) {
    const m = await prisma.mgmtMember.create({ data: { discordId: e.discordId, ...data, firstSeenAt: now } });
    await prisma.mgmtRankHistory.create({ data: { memberId: m.id, toRoleId: e.role.id, toRoleName: e.role.name, changedAt: now } });
    return "joined" as const;
  }
  const back = cur.status === "REMOVED";
  const changed = back || cur.topRoleId !== e.role.id;
  await prisma.mgmtMember.update({ where: { id: cur.id }, data });
  if (changed) {
    await prisma.mgmtRankHistory.create({
      data: {
        memberId: cur.id, changedAt: now, toRoleId: e.role.id, toRoleName: e.role.name,
        ...(back ? {} : { fromRoleId: cur.topRoleId, fromRoleName: cur.topRoleName }),
      },
    });
    return back ? ("joined" as const) : ("changed" as const);
  }
  return cur.name !== e.name ? ("renamed" as const) : null;
}

/** יצא מההנהלה (איבד את הרול או עזב את השרת). ההיסטוריה נשמרת. */
export async function markMgmtRemoved(discordId: string, now = new Date()) {
  const cur = await prisma.mgmtMember.findUnique({ where: { discordId } });
  if (!cur || cur.status === "REMOVED") return false;
  await prisma.mgmtMember.update({ where: { id: cur.id }, data: { status: "REMOVED" } });
  await prisma.mgmtRankHistory.create({ data: { memberId: cur.id, fromRoleId: cur.topRoleId, fromRoleName: cur.topRoleName, changedAt: now } });
  return true;
}

/**
 * סנכרון מלא מרשימת ההנהלה הנוכחית בשרת: מי שברשימה מתעדכן, מי שלא מסומן כיצא.
 * הגנה: אם הרבה יוצאים בבת אחת, כנראה שהרשימה לא נטענה. לא מסמנים אף אחד ומדווחים.
 * allowMassChange: אחרי שינוי מכוון בהגדרות (למשל מעבר לשרת השני, אחרי תצוגה מקדימה), ההגנה לא חלה,
 * חוץ מרשימה ריקה לגמרי, שאף פעם לא מוציאה את כולם.
 */
export async function syncMgmtMembers(list: MgmtSyncEntry[], now = new Date(), opts: { allowMassChange?: boolean } = {}) {
  const active = await prisma.mgmtMember.findMany({ where: { status: "ACTIVE" }, select: { discordId: true } });
  const present = new Set(list.map((e) => e.discordId));
  const leaving = active.filter((m) => !present.has(m.discordId));
  const guarded = !opts.allowMassChange || list.length === 0;
  if (guarded && leaving.length > Math.max(5, active.length * 0.25)) {
    throw new NgError(`${leaving.length} מתוך ${active.length} חברי הנהלה לא נמצאו. כנראה שרשימת החברים לא נטענה, ולכן לא שונה כלום.`);
  }
  const out = { joined: 0, changed: 0, removed: 0 };
  for (const e of list) {
    const r = await upsertMgmtMember(e, now);
    if (r === "joined") out.joined++;
    if (r === "changed") out.changed++;
  }
  for (const m of leaving) if (await markMgmtRemoved(m.discordId, now)) out.removed++;
  return out;
}

/** חבר הנהלה פעיל. */
export async function isMgmtMember(discordId: string) {
  return (await prisma.mgmtMember.findUnique({ where: { discordId }, select: { status: true } }))?.status === "ACTIVE";
}

// ---------- אזהרות ----------

async function requireMember(discordId: string) {
  const m = await prisma.mgmtMember.findUnique({ where: { discordId } });
  if (!m || m.status === "REMOVED") throw new NgError("חבר ההנהלה לא נמצא", "NOT_FOUND");
  return m;
}

export interface MgmtWarningInput {
  type?: WarningType; reason: string; expiresAt?: Date | null;
  /** תאריך תום בטקסט חופשי, למשל "החלטה של ...". לא מוריד את האזהרה לבד */
  expiryText?: string;
}

/** אזהרה לחבר הנהלה. מי מורשה ועל מי נבדק ב-API (לפי רולים בדיסקורד). הודעה פרטית בלבד. */
export async function giveMgmtWarning(actor: Actor, discordId: string, input: MgmtWarningInput, gw?: DiscordGateway) {
  if (actor.id === discordId) throw new NgError("אי אפשר לתת אזהרה לעצמך", "FORBIDDEN");
  const m = await requireMember(discordId);
  const settings = await getSettings();
  const type = input.type ?? "SINGLE";
  const days = settings.warnExpiryDays[type];
  const expiresAt = input.expiresAt !== undefined ? input.expiresAt : days === null ? null : new Date(Date.now() + days * DAY);
  const warning = await prisma.mgmtWarning.create({ data: { memberId: m.id, type, reason: input.reason, issuedBy: actor.id, expiresAt, expiryText: input.expiryText } });
  await audit(actor, "mgmt.warn.give", discordId, {
    number: warning.number, type, reason: input.reason, expiresAt, role: m.topRoleName,
    ...(input.expiryText ? { expiryText: input.expiryText } : {}),
  });
  await gw?.dm(discordId, {
    tone: "warning",
    title: "⚠️ נרשמה לך אזהרה (הנהלה)",
    description: "נרשמה לך אזהרה כחבר הנהלה. אפשר לראות את כל האזהרות שלך ומתי הן יורדות באזור האישי באתר.",
    fields: [
      { name: "סוג", value: typeLabel(type), inline: true },
      { name: "בתוקף עד", value: input.expiryText ?? (expiresAt ? when(expiresAt) : "ללא תפוגה"), inline: true },
      { name: "סיבה", value: input.reason },
    ],
  });
  return warning;
}

export async function removeMgmtWarning(actor: Actor, warningId: string, why?: string, gw?: DiscordGateway) {
  const w = await prisma.mgmtWarning.findUnique({ where: { id: warningId }, include: { member: true } });
  if (!w || !w.active) throw new NgError("האזהרה לא נמצאה או שכבר לא פעילה", "NOT_FOUND");
  if (actor.id === w.member.discordId) throw new NgError("אי אפשר להסיר אזהרה של עצמך", "FORBIDDEN");
  const updated = await prisma.mgmtWarning.update({
    where: { id: warningId },
    data: { active: false, removedBy: actor.id, removedAt: new Date(), removeWhy: why },
  });
  await audit(actor, "mgmt.warn.remove", w.member.discordId, { number: w.number, type: w.type, reason: w.reason, why });
  await gw?.dm(w.member.discordId, {
    tone: "success",
    title: "✅ אזהרה הוסרה (הנהלה)",
    description: "אחת האזהרות שלך כחבר הנהלה הוסרה מהרישום.",
    fields: [{ name: "סוג", value: typeLabel(w.type), inline: true }, { name: "האזהרה", value: w.reason }],
  });
  return updated;
}

/** אזהרות הנהלה שפג תוקפן. נקרא מהמתזמן היומי. */
export async function expireMgmtWarnings(gw?: DiscordGateway, now = new Date()) {
  const due = await prisma.mgmtWarning.findMany({ where: { active: true, expiresAt: { lte: now } }, include: { member: true } });
  for (const w of due) {
    await prisma.mgmtWarning.update({ where: { id: w.id }, data: { active: false, removedAt: now, removedBy: "system", removeWhy: "expired" } });
    await audit(SYSTEM, "mgmt.warn.expire", w.member.discordId, { number: w.number, type: w.type, reason: w.reason });
    await gw?.dm(w.member.discordId, {
      tone: "success",
      title: "⌛ תוקף אזהרה הסתיים (הנהלה)",
      description: "תוקף האזהרה הסתיים, והיא הוסרה מהרישום שלך אוטומטית.",
      fields: [{ name: "סוג", value: typeLabel(w.type), inline: true }, { name: "האזהרה", value: w.reason }],
    });
  }
  return due;
}

// ---------- צפייה ----------

async function scoreOf(active: { type: WarningType; active: boolean; expiresAt: Date | null }[], now = new Date()) {
  const settings = await getSettings();
  const weight = warningWeight(active, settings, now);
  return { weight, score: computeScore(weight, settings.scoreThresholds) };
}

const warningView = (w: { id: string; number: number; type: WarningType; reason: string; issuedAt: Date; expiresAt: Date | null; expiryText?: string | null; active: boolean; removedAt: Date | null; removeWhy: string | null }) =>
  ({ id: w.id, number: w.number, type: w.type, reason: w.reason, issuedAt: w.issuedAt, expiresAt: w.expiresAt, expiryText: w.expiryText ?? null, active: w.active, removedAt: w.removedAt, removeWhy: w.removeWhy });

/** רשימת ההנהלה הפעילה, מהרול הגבוה לנמוך */
export async function listMgmt() {
  const rows = await prisma.mgmtMember.findMany({
    where: { status: "ACTIVE" },
    include: { warnings: { where: { active: true } } },
    orderBy: [{ topRolePosition: "desc" }, { name: "asc" }],
  });
  return Promise.all(rows.map(async (m) => ({
    discordId: m.discordId, name: m.name, topRoleId: m.topRoleId, topRoleName: m.topRoleName, topRolePosition: m.topRolePosition,
    activeWarnings: m.warnings.length, ...(await scoreOf(m.warnings)),
  })));
}

/** פרופיל חבר הנהלה למנהלים: דרגה, תיעוד דרגה, אזהרות (כולל מי נתן) */
export async function mgmtProfile(discordId: string) {
  const m = await prisma.mgmtMember.findUnique({
    where: { discordId },
    include: { warnings: { orderBy: { issuedAt: "desc" } }, history: { orderBy: { changedAt: "desc" } } },
  });
  if (!m) throw new NgError("חבר ההנהלה לא נמצא", "NOT_FOUND");
  const active = m.warnings.filter((w) => w.active);
  return {
    discordId: m.discordId, name: m.name, status: m.status, firstSeenAt: m.firstSeenAt,
    topRoleId: m.topRoleId, topRoleName: m.topRoleName, topRolePosition: m.topRolePosition,
    ...(await scoreOf(active)),
    active: active.map((w) => ({ ...warningView(w), issuedBy: w.issuedBy })),
    past: m.warnings.filter((w) => !w.active).map((w) => ({ ...warningView(w), issuedBy: w.issuedBy, removedBy: w.removedBy })),
    history: m.history.map((h) => ({ fromRoleName: h.fromRoleName, toRoleName: h.toRoleName, changedAt: h.changedAt })),
  };
}

/** האזור האישי של חבר הנהלה: רק הנתונים שלו, בלי מי נתן ומי הסיר. null אם הוא לא הנהלה */
export async function myMgmt(discordId: string) {
  const m = await prisma.mgmtMember.findUnique({
    where: { discordId },
    include: { warnings: { orderBy: { issuedAt: "desc" }, take: 50 } },
  });
  if (!m || m.status === "REMOVED") return null;
  const active = m.warnings.filter((w) => w.active);
  return {
    topRoleName: m.topRoleName, ...(await scoreOf(active)),
    active: active.map(warningView),
    past: m.warnings.filter((w) => !w.active).map(warningView),
  };
}

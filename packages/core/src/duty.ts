import { prisma, type Prisma } from "@ng/db";
import { audit } from "./audit.js";
import { formatDate, israelWeekdayHour, startOfIsraelWeek } from "./dates.js";
import { enqueue } from "./queue.js";
import { getSettings } from "./settings.js";
import { NgError, type Actor } from "./types.js";

/**
 * תורנות הנהלה שבועית: כל שבוע 3 חברי הנהלה אחראים על מענה בחדרים האישיים ועל איוונט אחד לצוות.
 * סבב = 4 שבועות. הערבוב מחלק את המאגר לקבוצות של עד 3 (11 אנשים: 3, 3, 3, 2), קבוצה לכל שבוע.
 * הסבב הבא נוצר לבד בתחילת השבוע הרביעי, כדי שיהיה שבוע להשלים ולתקן ידנית לפני שהוא מתחיל.
 * בכל ראשון ב-10:00 הבוט שולח הודעה פרטית לאחראים של השבוע (דרך התור של עמוד ההודעות).
 * המאגר: חברי ההנהלה הפעילים שהרול העליון שלהם מנהל קהילה ומטה (אפשר לשנות), ועוד מי שהוכנס ידנית.
 * רק הבעלים עורכים. כל ההנהלה רואה.
 */

export const DUTY_WEEKS = 4;
/** הערבוב לא שם יותר מזה בקבוצה */
export const DUTY_GROUP_SIZE = 3;
/** ידנית אפשר עד זה */
export const DUTY_MAX_GROUP = 4;
export const DUTY_REMIND_HOUR = 10;
export const DUTY_NOTE_MAX = 200;
export const DUTY_NAME_MAX = 60;
export const DUTY_TEXT_MAX = 1500;
export const DUTY_TITLE = "🗓️ תורנות הנהלה השבוע";
/** מקומות בנוסח: השם של כל אחד (מוחלף בבוט), התאריכים, ומי בתורנות */
export const DUTY_TOKENS = { name: "{שם}", dates: "{תאריכים}", team: "{צוות}" } as const;
export const DUTY_DEFAULT_TEXT = [
  "היי {שם}, השבוע ({תאריכים}) יש לך תורנות הנהלה.",
  "",
  "בתורנות השבוע: {צוות}",
  "",
  "האחריות שלכם השבוע:",
  "• מענה בחדרים האישיים של חברי הצוות",
  "• איוונט אחד לצוות במהלך השבוע",
  "",
  "בהצלחה!",
].join("\n");
/** ברירת המחדל לתקרה: הרול שמוגדר כ"מנהל קהילה" בהגדרות ההנהלה, ואם לא נמצא, לפי השם */
const ADMIN_NAME = "מנהל קהילה";
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

// ---------- תאריכים ----------

/** ראשון 00:00 בישראל, n שבועות אחרי (מתחשב בשעון קיץ: מחשבים מאמצע השבוע) */
export function addDutyWeeks(start: Date, n: number): Date {
  return startOfIsraelWeek(new Date(+start + n * WEEK_MS + 2 * DAY_MS));
}

/** הראשון הקרוב: היום אם היום ראשון, אחרת ראשון הבא */
export function nextDutySunday(now: Date): Date {
  const week = startOfIsraelWeek(now);
  return israelWeekdayHour(now).weekday === 0 ? week : addDutyWeeks(week, 1);
}

export type DutyWeekState = "past" | "current" | "upcoming";
export function dutyWeekState(startsAt: Date, now: Date): DutyWeekState {
  if (+now < +startsAt) return "upcoming";
  return +now >= +addDutyWeeks(startsAt, 1) ? "past" : "current";
}

/** "27.12 עד 2.1": מראשון עד שבת, לשבוע אחד או לכמה */
export function dutyDates(startsAt: Date, weeks = 1): string {
  const end = new Date(+addDutyWeeks(startsAt, weeks) - DAY_MS / 2);
  const short = (d: Date) => formatDate(d).split(".").slice(0, 2).join(".");
  return `${short(startsAt)} עד ${short(end)}`;
}

// ---------- הערבוב (בלי מסד, כדי שיהיה קל לבדוק) ----------

export interface DutyHistory {
  /** הקבוצות של הסבב הקודם */
  groups: string[][];
  /** מי היה בשבוע שלפני השבוע הראשון שמחלקים עכשיו. לא נופלים שבועיים ברצף */
  lastWeek: string[];
}

/** גודל כל קבוצה: עד 3, כמה שיותר שווה. 11 ל-4 שבועות: 3, 3, 3, 2. 10: 3, 3, 2, 2 */
export function dutySizes(people: number, weeks: number): number[] {
  const n = Math.min(people, weeks * DUTY_GROUP_SIZE);
  const base = Math.floor(n / weeks);
  const extra = n % weeks;
  return Array.from({ length: weeks }, (_, i) => base + (i < extra ? 1 : 0));
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const sameGroup = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * ציון לחלוקה (נמוך = טוב). כללים קשיחים מקבלים משקל גבוה, כך שנבחרים רק כשאין ברירה (מאגר קטן מאוד):
 * - אותה קבוצה בדיוק כמו בסבב הקודם
 * - מי שהיה בשבוע האחרון נופל שוב בשבוע הראשון
 * כללים רכים: זוגות שכבר היו יחד, ומי שהיה בקבוצה הקטנה נופל בה שוב.
 */
export function dutyScore(groups: string[][], prev: DutyHistory | null): number {
  if (!prev) return 0;
  let score = 0;
  for (const g of groups) if (g.length > 1 && prev.groups.some((p) => sameGroup(p, g))) score += 10_000;
  score += (groups[0] ?? []).filter((id) => prev.lastWeek.includes(id)).length * 1_000;
  const pairs = new Set(prev.groups.flatMap((g) => g.flatMap((a, i) => g.slice(i + 1).map((b) => pairKey(a, b)))));
  for (const g of groups) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) if (pairs.has(pairKey(g[i]!, g[j]!))) score += 10;
  const prevMax = Math.max(0, ...prev.groups.map((g) => g.length));
  const prevSmall = prev.groups.filter((g) => g.length < prevMax).flat();
  const max = Math.max(0, ...groups.map((g) => g.length));
  for (const g of groups) if (g.length < max) score += g.filter((id) => prevSmall.includes(id)).length;
  return score;
}

/**
 * ערבוב: מנסה הרבה חלוקות אקראיות ובוחר את זו עם הציון הנמוך. בין שוות, הראשונה שנמצאה (גם היא אקראית).
 * מחזיר קבוצה לכל שבוע. מאגר גדול מ-12: מי שב-out נכנס קודם (מי שלא היה בתורנות בסבב הקודם).
 */
export function planDuty(pool: string[], weeks: number, prev: DutyHistory | null, opts: { rand?: () => number; tries?: number; out?: string[] } = {}): string[][] {
  const rand = opts.rand ?? Math.random;
  const tries = opts.tries ?? 400;
  const people = [...new Set(pool)];
  const sizes = dutySizes(people.length, weeks);
  const seats = sizes.reduce((a, b) => a + b, 0);
  // מי שלא נכנס בפעם הקודמת: קודם. השאר אקראי
  const first = new Set(opts.out ?? []);
  let best: string[][] = [];
  let bestScore = Infinity;
  for (let t = 0; t < tries && bestScore > 0; t++) {
    const order = [...shuffle(people.filter((p) => first.has(p)), rand), ...shuffle(people.filter((p) => !first.has(p)), rand)];
    const picked = shuffle(order.slice(0, seats), rand);
    const order2 = shuffle(sizes, rand);
    const groups: string[][] = [];
    let at = 0;
    for (const size of order2) { groups.push(picked.slice(at, at + size)); at += size; }
    const s = dutyScore(groups, prev);
    if (s < bestScore) { best = groups; bestScore = s; }
  }
  return best.length ? best : Array.from({ length: weeks }, () => []);
}

// ---------- המאגר ----------

export interface DutyRole { id: string; name: string; position: number; count: number; on: boolean }
export interface DutyPerson { discordId: string; name: string; roleId: string; roleName: string | null; position: number; inPool: boolean; why: string | null }

async function dutyConfig(db: Prisma.TransactionClient = prisma) {
  return (await db.dutyConfig.findUnique({ where: { id: "main" } })) ?? {
    id: "main", rolesSet: false, roleIds: [] as string[], includeIds: [] as string[], excludeIds: [] as string[], reminderText: "", updatedBy: null, updatedAt: new Date(0),
  };
}

/** "רול" מדומה לבעלים (OWNER_IDS), שאינם חברי הנהלה */
export const DUTY_OWNER_ROLE = "owner";

/** הבעלים (OWNER_IDS) שאינם חברי הנהלה פעילים, עם שם: מהצוות, או מההתחברות האחרונה לאתר */
async function dutyOwners(db: Prisma.TransactionClient, skip: Set<string>) {
  const ids = (process.env.OWNER_IDS ?? "").split(",").map((x) => x.trim()).filter((x) => /^\d{17,20}$/.test(x) && !skip.has(x));
  if (!ids.length) return [];
  const [staff, sessions] = await Promise.all([
    db.staffMember.findMany({ where: { discordId: { in: ids } }, select: { discordId: true, niceName: true } }),
    db.webSession.findMany({ where: { discordId: { in: ids } }, orderBy: { lastSeenAt: "desc" }, select: { discordId: true, name: true } }),
  ]);
  const name = new Map<string, string>();
  for (const x of sessions) if (!name.has(x.discordId)) name.set(x.discordId, x.name);
  for (const x of staff) name.set(x.discordId, x.niceName);
  return ids.map((id) => ({ discordId: id, name: name.get(id) ?? "הבעלים" }));
}

/**
 * מי בהנהלה ומי נכנס לערבוב, ולמה. הרולים: הרול העליון של כל חבר הנהלה פעיל.
 * ברירת המחדל: מנהל קהילה ומטה (לפי הרול בהגדרות ההנהלה). מי שמעל נכנס רק אם הוכנס ידנית.
 */
export async function dutyPool(db: Prisma.TransactionClient = prisma) {
  const [cfg, { mgmt }, mgmtRows] = await Promise.all([
    dutyConfig(db), getSettings(),
    db.mgmtMember.findMany({ where: { status: "ACTIVE" }, orderBy: [{ topRolePosition: "desc" }, { name: "asc" }] }),
  ]);
  // הבעלים לא נספרים כהנהלה (יש להם רול שמוציא מההנהלה), אז הם מופיעים כאן כדרגה משלהם, מעל כולם
  // הבעלים תמיד בדרגה משלהם, מעל כולם, גם כשהם רשומים כחברי הנהלה (אז השם מההנהלה)
  const owners = await dutyOwners(db, new Set());
  const ownerIds = new Set(owners.map((o) => o.discordId));
  const asMgmt = new Map(mgmtRows.filter((m) => ownerIds.has(m.discordId)).map((m) => [m.discordId, m]));
  const ownerPos = Math.max(0, ...mgmtRows.map((m) => m.topRolePosition)) + 1;
  const members = [
    ...owners.map((o) => ({ discordId: o.discordId, name: asMgmt.get(o.discordId)?.name ?? o.name, topRoleId: DUTY_OWNER_ROLE, topRoleName: "בעלים", topRolePosition: ownerPos })),
    ...mgmtRows.filter((m) => !ownerIds.has(m.discordId)),
  ];
  const roleMap = new Map<string, DutyRole>();
  for (const m of members) {
    const id = m.topRoleId ?? "";
    const r = roleMap.get(id) ?? { id, name: m.topRoleName ?? "בלי רול", position: m.topRolePosition, count: 0, on: false };
    r.count++;
    roleMap.set(id, r);
  }
  const roles = [...roleMap.values()].sort((a, b) => b.position - a.position);
  const admin = roles.find((r) => r.id && r.id === mgmt.adminRoleId) ?? roles.find((r) => r.name.includes(ADMIN_NAME));
  const on = cfg.rolesSet ? new Set(cfg.roleIds) : new Set(roles.filter((r) => !admin || r.position <= admin.position).map((r) => r.id));
  // ברירת מחדל: הבעלים בערבוב אם הרול האמיתי של אחד מהם בתוך התקרה (כמו לפני שהופרדו)
  if (!cfg.rolesSet && [...asMgmt.values()].some((m) => !admin || m.topRolePosition <= admin.position)) on.add(DUTY_OWNER_ROLE);
  for (const r of roles) r.on = on.has(r.id);
  const include = new Set(cfg.includeIds);
  const exclude = new Set(cfg.excludeIds);
  const people: DutyPerson[] = members.map((m) => {
    const byRole = on.has(m.topRoleId ?? "");
    const why = exclude.has(m.discordId) ? "הוצא ידנית" : include.has(m.discordId) ? (byRole ? null : "הוכנס ידנית") : byRole ? null : "מעל התקרה";
    return {
      discordId: m.discordId, name: m.name, roleId: m.topRoleId ?? "", roleName: m.topRoleName, position: m.topRolePosition,
      inPool: !exclude.has(m.discordId) && (byRole || include.has(m.discordId)), why,
    };
  });
  return { roles, people, defaultCeiling: admin?.name ?? null, rolesSet: cfg.rolesSet, reminderText: cfg.reminderText, cfg };
}

export async function saveDutyConfig(actor: Actor, input: { roleIds: string[] | null; includeIds: string[]; excludeIds: string[]; reminderText: string }) {
  const text = input.reminderText.trim();
  if (text.length > DUTY_TEXT_MAX) throw new NgError(`הנוסח ארוך מדי (עד ${DUTY_TEXT_MAX} תווים)`);
  const include = [...new Set(input.includeIds)];
  const exclude = [...new Set(input.excludeIds)].filter((id) => !include.includes(id));
  const data = {
    rolesSet: input.roleIds !== null, roleIds: input.roleIds ?? [], includeIds: include, excludeIds: exclude,
    reminderText: text === DUTY_DEFAULT_TEXT ? "" : text, updatedBy: actor.id,
  };
  await prisma.dutyConfig.upsert({ where: { id: "main" }, create: { id: "main", ...data }, update: data });
  await audit(actor, "duty.config", undefined, { rolesSet: data.rolesSet, roles: data.roleIds.length, include: include.length, exclude: exclude.length, text: !!data.reminderText });
}

// ---------- סבבים ----------

const cycleInclude = { weeks: { orderBy: { index: "asc" as const }, include: { slots: { orderBy: [{ position: "asc" as const }, { name: "asc" as const }] } } } };
type CycleRow = Prisma.DutyCycleGetPayload<{ include: typeof cycleInclude }>;

const groupsOf = (c: CycleRow) => c.weeks.map((w) => w.slots.map((s) => s.discordId).filter((x): x is string => !!x));

/** ההיסטוריה לערבוב של שבועות מ-fromIndex בסבב: הסבב הקודם, ומי היה בשבוע שלפני */
async function historyFor(db: Prisma.TransactionClient, startsAt: Date, cycle: CycleRow | null, fromIndex: number): Promise<{ prev: DutyHistory | null; served: Set<string> | null }> {
  const before = await db.dutyCycle.findFirst({ where: { startsAt: { lt: startsAt } }, orderBy: { startsAt: "desc" }, include: cycleInclude });
  const prevGroups = before ? groupsOf(before) : [];
  const lastWeek = fromIndex > 0 && cycle ? groupsOf(cycle)[fromIndex - 1] ?? [] : prevGroups[prevGroups.length - 1] ?? [];
  if (!before && !lastWeek.length) return { prev: null, served: null };
  return { prev: { groups: prevGroups, lastWeek }, served: before ? new Set(prevGroups.flat()) : null };
}

function slotRows(people: { discordId: string; name: string }[], groups: string[][]) {
  const name = new Map(people.map((m) => [m.discordId, m.name]));
  return groups.map((g) => g.map((id, i) => ({ discordId: id, name: name.get(id) ?? id, position: i })));
}

/** סבב חדש מ-startsAt. null אם אין אף אחד במאגר */
async function createCycle(actor: Actor, startsAt: Date, auto: boolean, opts: { rand?: () => number } = {}) {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const { people } = await dutyPool(tx);
    const pool = people.filter((p) => p.inPool).map((p) => p.discordId);
    if (!pool.length) return null;
    const { prev, served } = await historyFor(tx, startsAt, null, 0);
    // מאגר גדול מ-12: מי שלא היה בתורנות בסבב הקודם נכנס קודם
    const out = served ? pool.filter((id) => !served.has(id)) : [];
    const groups = planDuty(pool, DUTY_WEEKS, prev, { rand: opts.rand, out });
    const rows = slotRows(people, groups);
    const cycle = await tx.dutyCycle.create({
      data: {
        startsAt, auto, createdBy: actor.id,
        weeks: { create: rows.map((slots, index) => ({ index, startsAt: addDutyWeeks(startsAt, index), slots: { create: slots } })) },
      },
      include: cycleInclude,
    });
    await audit(actor, "duty.cycle.create", cycle.id, { number: cycle.number, startsAt: startsAt.toISOString(), people: pool.length, auto });
    return cycle;
  });
}

const isUniqueClash = (e: unknown) => (e as { code?: string })?.code === "P2002";

/**
 * דואג שיהיה סבב: הראשון מהראשון הקרוב, והבא כבר בתחילת השבוע הרביעי של הנוכחי.
 * אם הבוט היה למטה הרבה זמן, הסבב הבא מתחיל מהשבוע הנוכחי ולא בעבר.
 * בטוח לקרוא מכמה מקומות בבת אחת: תאריך ההתחלה ייחודי. מחזיר את הסבב שנוצר, אם נוצר.
 */
export async function ensureDutyCycles(now = new Date(), opts: { rand?: () => number } = {}) {
  const latest = await prisma.dutyCycle.findFirst({ orderBy: { startsAt: "desc" } });
  let start: Date;
  if (!latest) start = nextDutySunday(now);
  else {
    if (+now < +addDutyWeeks(latest.startsAt, DUTY_WEEKS - 1)) return null;
    const next = addDutyWeeks(latest.startsAt, DUTY_WEEKS);
    const thisWeek = startOfIsraelWeek(now);
    start = +next >= +thisWeek ? next : thisWeek;
  }
  try {
    return await createCycle({ id: "system", source: "SYSTEM" }, start, true, opts);
  } catch (e) {
    if (isUniqueClash(e)) return null;
    throw e;
  }
}

// ---------- תצוגה ----------

export interface DutySlotView { id: string; discordId: string | null; name: string; manual: boolean; status: "PENDING" | "DONE" | "MISSED"; note: string; markedBy: string | null; markedAt: Date | null }
export interface DutyWeekView { id: string; index: number; startsAt: Date; dates: string; state: DutyWeekState; remindedAt: Date | null; slots: DutySlotView[] }
export interface DutyCycleView { id: string; number: number; startsAt: Date; auto: boolean; weeks: DutyWeekView[] }

export function dutyCycleView(c: CycleRow, now: Date): DutyCycleView {
  return {
    id: c.id, number: c.number, startsAt: c.startsAt, auto: c.auto,
    weeks: c.weeks.map((w) => ({
      id: w.id, index: w.index, startsAt: w.startsAt, dates: dutyDates(w.startsAt), state: dutyWeekState(w.startsAt, now), remindedAt: w.remindedAt,
      slots: w.slots.map((s) => ({ id: s.id, discordId: s.discordId, name: s.name, manual: s.manual, status: s.status, note: s.note, markedBy: s.markedBy, markedAt: s.markedAt })),
    })),
  };
}

/** הסבב הנוכחי (או הקרוב, לפני הראשון), הסבב הבא אם כבר הוכן, ורשימת הסבבים הקודמים */
export async function dutyBoard(now = new Date()) {
  const cycles = await prisma.dutyCycle.findMany({ orderBy: { startsAt: "desc" }, include: cycleInclude });
  const started = cycles.filter((c) => +c.startsAt <= +now);
  const future = cycles.filter((c) => +c.startsAt > +now).reverse();
  const current = started[0] ?? future.shift() ?? null;
  const next = future[0] ?? null;
  const older = started.slice(current && started[0] === current ? 1 : 0);
  return {
    current: current ? dutyCycleView(current, now) : null,
    next: next ? dutyCycleView(next, now) : null,
    history: older.map((c) => ({ id: c.id, number: c.number, startsAt: c.startsAt, dates: dutyDates(c.startsAt, DUTY_WEEKS) })),
  };
}

export async function dutyCycleDetail(id: string, now = new Date()) {
  const c = await prisma.dutyCycle.findUnique({ where: { id }, include: cycleInclude });
  if (!c) throw new NgError("הסבב לא נמצא", "NOT_FOUND");
  return dutyCycleView(c, now);
}

/** לכל אחד: כמה תורנויות היו לו (שהתחילו), כמה ביצע, כמה לא, וכמה עוד לא סומנו */
export async function dutyStats(now = new Date()) {
  const slots = await prisma.dutySlot.findMany({ where: { week: { startsAt: { lte: now } } }, select: { discordId: true, name: true, status: true } });
  const by = new Map<string, { discordId: string | null; name: string; total: number; done: number; missed: number; pending: number }>();
  for (const s of slots) {
    const key = s.discordId ?? `name:${s.name}`;
    const row = by.get(key) ?? { discordId: s.discordId, name: s.name, total: 0, done: 0, missed: 0, pending: 0 };
    row.name = s.name;
    row.total++;
    if (s.status === "DONE") row.done++;
    else if (s.status === "MISSED") row.missed++;
    else row.pending++;
    by.set(key, row);
  }
  return [...by.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "he"));
}

// ---------- עריכה ידנית (רק הבעלים, נבדק ב-API) ----------

async function weekFor(db: Prisma.TransactionClient, weekId: string) {
  const w = await db.dutyWeek.findUnique({ where: { id: weekId }, include: { slots: true, cycle: { select: { number: true } } } });
  if (!w) throw new NgError("השבוע לא נמצא", "NOT_FOUND");
  return w;
}
const assertOpen = (w: { startsAt: Date }, now: Date) => {
  if (dutyWeekState(w.startsAt, now) === "past") throw new NgError("השבוע הזה כבר הסתיים. אפשר רק לסמן בו בוצע או לא בוצע");
};
const assertRoom = (w: { slots: unknown[] }) => {
  if (w.slots.length >= DUTY_MAX_GROUP) throw new NgError(`בשבוע יכולים להיות עד ${DUTY_MAX_GROUP} אחראים`);
};

/** הוספה לשבוע: חבר הנהלה (כל דרגה, גם מעל מנהל קהילה) או שם חופשי */
export async function addDutySlot(actor: Actor, weekId: string, who: { discordId: string } | { name: string }, now = new Date()) {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const w = await weekFor(tx, weekId);
    assertOpen(w, now);
    assertRoom(w);
    let discordId: string | null = null;
    let name: string;
    if ("discordId" in who) {
      const m = await tx.mgmtMember.findUnique({ where: { discordId: who.discordId } })
        .then(async (r) => (r?.status === "ACTIVE" ? r : (await dutyOwners(tx, new Set())).find((o) => o.discordId === who.discordId) ?? null));
      if (!m) throw new NgError("זה לא חבר הנהלה פעיל. אפשר להוסיף אותו כשם חופשי");
      discordId = m.discordId;
      name = m.name;
      if (w.slots.some((s) => s.discordId === discordId)) throw new NgError(`${name} כבר בתורנות בשבוע הזה`);
    } else {
      name = who.name.trim();
      if (!name) throw new NgError("צריך שם");
      if (name.length > DUTY_NAME_MAX) throw new NgError(`השם ארוך מדי (עד ${DUTY_NAME_MAX} תווים)`);
      if (w.slots.some((s) => s.name === name)) throw new NgError(`${name} כבר בתורנות בשבוע הזה`);
    }
    const position = Math.max(-1, ...w.slots.map((s) => s.position)) + 1;
    const slot = await tx.dutySlot.create({ data: { weekId, discordId, name, manual: true, position } });
    await audit(actor, "duty.add", slot.id, { cycle: w.cycle.number, week: w.index + 1, name, free: !discordId }, tx);
    return slot;
  });
}

export async function removeDutySlot(actor: Actor, slotId: string, now = new Date()) {
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const s = await tx.dutySlot.findUnique({ where: { id: slotId } });
    if (!s) throw new NgError("לא נמצא", "NOT_FOUND");
    const w = await weekFor(tx, s.weekId);
    assertOpen(w, now);
    await tx.dutySlot.delete({ where: { id: slotId } });
    await audit(actor, "duty.remove", slotId, { cycle: w.cycle.number, week: w.index + 1, name: s.name }, tx);
  });
}

/** העברה לשבוע אחר (גם לסבב הבא). שני השבועות עוד לא הסתיימו */
export async function moveDutySlot(actor: Actor, slotId: string, toWeekId: string, now = new Date()) {
  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const s = await tx.dutySlot.findUnique({ where: { id: slotId } });
    if (!s) throw new NgError("לא נמצא", "NOT_FOUND");
    if (s.weekId === toWeekId) return;
    const [from, to] = await Promise.all([weekFor(tx, s.weekId), weekFor(tx, toWeekId)]);
    assertOpen(from, now);
    assertOpen(to, now);
    assertRoom(to);
    if (to.slots.some((x) => (s.discordId ? x.discordId === s.discordId : x.name === s.name))) throw new NgError(`${s.name} כבר בתורנות בשבוע ההוא`);
    const position = Math.max(-1, ...to.slots.map((x) => x.position)) + 1;
    await tx.dutySlot.update({ where: { id: slotId }, data: { weekId: toWeekId, manual: true, position, status: "PENDING", note: "", markedBy: null, markedAt: null } });
    await audit(actor, "duty.move", slotId, { name: s.name, from: `${from.cycle.number}/${from.index + 1}`, to: `${to.cycle.number}/${to.index + 1}` }, tx);
  });
}

/** בוצע / לא בוצע / ביטול סימון. רק בשבוע שכבר התחיל */
export async function markDutySlot(actor: Actor, slotId: string, status: "PENDING" | "DONE" | "MISSED", note: string, now = new Date()) {
  const text = note.trim();
  if (text.length > DUTY_NOTE_MAX) throw new NgError(`ההערה ארוכה מדי (עד ${DUTY_NOTE_MAX} תווים)`);
  const s = await prisma.dutySlot.findUnique({ where: { id: slotId }, include: { week: { include: { cycle: { select: { number: true } } } } } });
  if (!s) throw new NgError("לא נמצא", "NOT_FOUND");
  if (dutyWeekState(s.week.startsAt, now) === "upcoming") throw new NgError("אי אפשר לסמן שבוע שעוד לא התחיל");
  const marked = status !== "PENDING";
  await prisma.dutySlot.update({ where: { id: slotId }, data: { status, note: text, markedBy: marked ? actor.id : null, markedAt: marked ? now : null } });
  await audit(actor, "duty.mark", slotId, { cycle: s.week.cycle.number, week: s.week.index + 1, name: s.name, status, note: text || undefined });
}

/**
 * ערבוב מחדש של השבועות שעוד לא התחילו בסבב. מי שכבר היה בתורנות בשבוע שהתחיל בסבב הזה לא נכנס שוב.
 * השבוע הנוכחי נעול: אותו מעבירים ידנית.
 */
export async function reshuffleDutyCycle(actor: Actor, cycleId: string, now = new Date(), opts: { rand?: () => number } = {}) {
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const c = await tx.dutyCycle.findUnique({ where: { id: cycleId }, include: cycleInclude });
    if (!c) throw new NgError("הסבב לא נמצא", "NOT_FOUND");
    const open = c.weeks.filter((w) => dutyWeekState(w.startsAt, now) === "upcoming");
    if (!open.length) throw new NgError("אין בסבב הזה שבועות שעוד לא התחילו");
    const fromIndex = open[0]!.index;
    const servedNow = new Set(c.weeks.filter((w) => w.index < fromIndex).flatMap((w) => w.slots.map((s) => s.discordId)));
    const { people } = await dutyPool(tx);
    const pool = people.filter((p) => p.inPool && !servedNow.has(p.discordId)).map((p) => p.discordId);
    const { prev } = await historyFor(tx, c.startsAt, c, fromIndex);
    const groups = planDuty(pool, open.length, prev, { rand: opts.rand });
    const rows = slotRows(people, groups);
    await tx.dutySlot.deleteMany({ where: { weekId: { in: open.map((w) => w.id) } } });
    for (const [i, w] of open.entries()) {
      for (const slot of rows[i] ?? []) await tx.dutySlot.create({ data: { weekId: w.id, ...slot } });
    }
    await tx.dutyCycle.update({ where: { id: cycleId }, data: { auto: false } });
    await audit(actor, "duty.reshuffle", cycleId, { number: c.number, weeks: open.length, people: pool.length }, tx);
    return { weeks: open.length, people: pool.length };
  });
}

// ---------- תזכורת ----------

export function dutyReminderText(template: string, startsAt: Date, names: string[]): string {
  return (template.trim() || DUTY_DEFAULT_TEXT)
    .split(DUTY_TOKENS.dates).join(dutyDates(startsAt))
    .split(DUTY_TOKENS.team).join(names.join(", ") || "-");
}

/**
 * ראשון מ-10:00 (שעון ישראל), פעם אחת לשבוע: הודעה פרטית לכל אחראי שיש לו חשבון דיסקורד.
 * נשלחת דרך התור של עמוד ההודעות (נשמר מי קיבל, ומי חסם הודעות). אם הבוט היה למטה, נשלחת כשהוא חוזר, עד סוף ראשון.
 * מחזיר מה נשלח, ומי לא קיבל כי הוא שם חופשי בלי חשבון.
 */
export async function sendDueDutyReminders(now = new Date()) {
  const { weekday, hour } = israelWeekdayHour(now);
  if (weekday !== 0 || hour < DUTY_REMIND_HOUR) return [];
  const startsAt = startOfIsraelWeek(now);
  const weeks = await prisma.dutyWeek.findMany({ where: { startsAt, remindedAt: null }, select: { id: true } });
  const out: { cycle: number; week: number; sent: number; skipped: string[] }[] = [];
  for (const { id } of weeks) {
    const res = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const { count } = await tx.dutyWeek.updateMany({ where: { id, remindedAt: null }, data: { remindedAt: now } });
      if (!count) return null;
      const w = await tx.dutyWeek.findUniqueOrThrow({ where: { id }, include: { slots: { orderBy: { position: "asc" } }, cycle: { select: { number: true } } } });
      const cfg = await dutyConfig(tx);
      const send = w.slots.filter((s): s is typeof s & { discordId: string } => !!s.discordId);
      const skipped = w.slots.filter((s) => !s.discordId).map((s) => s.name);
      if (send.length) {
        const b = await tx.broadcast.create({
          data: {
            title: DUTY_TITLE, text: dutyReminderText(cfg.reminderText, w.startsAt, w.slots.map((s) => s.name)), showSender: false,
            audience: `תורנות הנהלה · סבב #${w.cycle.number} שבוע ${w.index + 1}`, by: "system", sendAt: now, status: "SENT", sentAt: now,
          },
        });
        for (const s of send) {
          const r = await tx.broadcastRecipient.create({ data: { broadcastId: b.id, discordId: s.discordId, name: s.name, kind: "mgmt" } });
          await enqueue("broadcast_dm", { recipientId: r.id }, tx);
        }
      }
      await audit({ id: "system", source: "SYSTEM" }, "duty.remind", id, { cycle: w.cycle.number, week: w.index + 1, sent: send.length, skipped: skipped.length }, tx);
      return { cycle: w.cycle.number, week: w.index + 1, sent: send.length, skipped };
    });
    if (res) out.push(res);
  }
  return out;
}

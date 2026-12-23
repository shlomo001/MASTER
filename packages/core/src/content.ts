import { prisma, Prisma } from "@ng/db";
import { audit } from "./audit.js";
import { DEFAULT_COMMANDS, DEFAULT_PARAMS, DEFAULT_TRAININGS } from "./contentDefaults.js";
import { DEFAULT_TALK_GUIDE } from "./talkGuideDefaults.js";
import { TALK_GUIDE_KEY } from "./talkRounds.js";
import { NgError, type Actor } from "./types.js";

/**
 * עמוד הפקודות ומדריכי ההדרכה. התוכן נערך באתר (הרשאת content), וכל שינוי נרשם ביומן הפעולות.
 * שום דבר לא נמחק: הסרה רק מסתירה, ואפשר להחזיר.
 */

export const COMMAND_SECTIONS = ["game", "tickets"] as const;
export type CommandSection = (typeof COMMAND_SECTIONS)[number];
export interface FieldLimit { oneWord?: boolean; min?: number; max?: number; notNum?: boolean }
export interface CommandInput {
  section: CommandSection;
  rankKey: string | null;
  group: string;
  cmd: string;
  alt: string | null;
  description: string;
  note: string | null;
  limits: Record<string, FieldLimit> | null;
  options: Record<string, string[]> | null;
}
export interface ParamInput { name: string; label: string; short: string | null; placeholder: string | null; ltr: boolean; num: boolean; options: string[] }
export interface ChapterInput { rankKey: string; number: number | null; title: string; body: string }
export interface TrainingSeed { rankKey: string; title: string; about: string; chapters: Omit<ChapterInput, "rankKey">[] }

const SYSTEM = "system";
const PARAM_NAME = /^\w{1,20}$/;
/** שמות שהם חלק מכל אובייקט ב-JavaScript (constructor, __proto__...): שדה בשם כזה היה שובר את בונה הפקודה */
const RESERVED = new Set(Object.getOwnPropertyNames(Object.prototype));
const goodField = (k: string) => PARAM_NAME.test(k) && !RESERVED.has(k);

/** מה שמוצג בעמוד הפקודות. בלי מי ערך ומתי: זה ביומן הפעולות */
const commandView = {
  id: true, section: true, rankKey: true, group: true, cmd: true, alt: true, description: true, note: true, limits: true, options: true, position: true,
} as const;
const paramView = { name: true, label: true, short: true, placeholder: true, ltr: true, num: true, options: true } as const;
/** השדות בפקודה: {id} או {id?} */
export const commandFields = (cmd: string) => [...new Set([...cmd.matchAll(/\{(\w+)\??\}/g)].map((m) => m[1]!))];

/** התוכן מ-NewGamersAdmin, רק לטבלה ריקה. טבלה שכבר נערכה (גם אם הכול מוסתר) לא מתמלאת שוב */
export async function seedContent() {
  const out = { commands: 0, params: 0, chapters: 0 };
  if ((await prisma.gameCommand.count()) === 0) {
    const r = await prisma.gameCommand.createMany({
      data: DEFAULT_COMMANDS.map((c, position) => ({ ...json(c), position, createdBy: SYSTEM, updatedBy: SYSTEM })),
    });
    out.commands = r.count;
  }
  if ((await prisma.commandParam.count()) === 0) {
    out.params = (await prisma.commandParam.createMany({ data: DEFAULT_PARAMS.map((p) => ({ ...p, updatedBy: SYSTEM })) })).count;
  }
  if ((await prisma.trainingGuide.count()) === 0 && (await prisma.trainingChapter.count()) === 0) {
    const ranks = new Set((await prisma.rankConfig.findMany({ select: { key: true } })).map((r) => r.key));
    const seeds = DEFAULT_TRAININGS.filter((t) => ranks.has(t.rankKey));
    await prisma.trainingGuide.createMany({ data: seeds.map((t) => ({ rankKey: t.rankKey, title: t.title, about: t.about, updatedBy: SYSTEM })) });
    const r = await prisma.trainingChapter.createMany({
      data: seeds.flatMap((t) => t.chapters.map((c, position) => ({ ...c, rankKey: t.rankKey, position, createdBy: SYSTEM, updatedBy: SYSTEM }))),
    });
    out.chapters = r.count;
  }
  return out;
}

/** המדריך לשיחות האישיות: פעם אחת, כשאין לו עדיין מדריך ופרקים (גם במסד שכבר יש בו הדרכות). מחזיר כמה פרקים נוספו */
export async function seedTalkGuide() {
  const key = DEFAULT_TALK_GUIDE.rankKey;
  if (await prisma.trainingGuide.count({ where: { rankKey: key } }) || await prisma.trainingChapter.count({ where: { rankKey: key } })) return 0;
  await prisma.trainingGuide.create({ data: { rankKey: key, title: DEFAULT_TALK_GUIDE.title, about: DEFAULT_TALK_GUIDE.about, updatedBy: SYSTEM } });
  const r = await prisma.trainingChapter.createMany({
    data: DEFAULT_TALK_GUIDE.chapters.map((c, position) => ({ ...c, rankKey: key, position, createdBy: SYSTEM, updatedBy: SYSTEM })),
  });
  return r.count;
}

const json = (c: CommandInput) => ({
  ...c,
  limits: (c.limits ?? undefined) as Prisma.InputJsonValue | undefined,
  options: (c.options ?? undefined) as Prisma.InputJsonValue | undefined,
});

const ranksAsc = () => prisma.rankConfig.findMany({ orderBy: { level: "asc" }, select: { key: true, displayName: true, level: true } });

/**
 * הפקודות שמישהו רואה. level: רמת הדרגה שלו (הדרגה שלו וכל מה שמתחתיה). null: הכול (הנהלה ומנהלים).
 * פקודות הטיקטים פתוחות לכל הצוות.
 */
export async function commandsFor(level: number | null) {
  const [ranks, rows, params] = await Promise.all([
    ranksAsc(),
    prisma.gameCommand.findMany({ where: { hiddenAt: null }, orderBy: { position: "asc" }, select: commandView }),
    prisma.commandParam.findMany({ orderBy: { name: "asc" }, select: paramView }),
  ]);
  const levelOf = new Map(ranks.map((r) => [r.key, r.level]));
  const rank = (k: string | null) => (k === null ? Infinity : levelOf.get(k) ?? Infinity);
  const commands = rows
    .filter((c) => c.section === "tickets" || (c.rankKey !== null && levelOf.has(c.rankKey) && (level === null || rank(c.rankKey) <= level)))
    .sort((a, b) => (a.section === b.section ? 0 : a.section === "game" ? -1 : 1) || rank(a.rankKey) - rank(b.rankKey) || a.position - b.position);
  return { commands, params, ranks: ranks.map((r) => ({ key: r.key, name: r.displayName, level: r.level })) };
}

export const hiddenCommands = () => prisma.gameCommand.findMany({ where: { hiddenAt: { not: null } }, orderBy: { hiddenAt: "desc" } });

async function checkCommand(input: CommandInput): Promise<CommandInput> {
  if (!COMMAND_SECTIONS.includes(input.section)) throw new NgError("חלק לא תקין: פקודות במשחק או פקודות טיקטים");
  const cmd = input.cmd.trim();
  if (!cmd) throw new NgError("צריך לכתוב את הפקודה");
  const rankKey = input.section === "tickets" ? null : input.rankKey;
  if (input.section === "game") {
    if (!rankKey || !(await prisma.rankConfig.findUnique({ where: { key: rankKey } }))) throw new NgError("צריך לבחור דרגה קיימת לפקודה");
  }
  if (!input.description.trim()) throw new NgError("צריך לכתוב מה הפקודה עושה");
  // כללים ובחירות רק לשדות שבאמת מופיעים בפקודה
  const fields = new Set(commandFields(cmd));
  const bad = [...fields].find((k) => !goodField(k));
  if (bad) throw new NgError(`שם שדה לא תקין בפקודה: {${bad}}`);
  const keep = <T,>(o: Record<string, T> | null) => {
    const e = Object.entries(o ?? {}).filter(([k]) => fields.has(k));
    return e.length ? Object.fromEntries(e) : null;
  };
  return {
    section: input.section, rankKey, group: input.group.trim(), cmd, alt: input.alt?.trim() || null,
    description: input.description.trim(), note: input.note?.trim() || null,
    limits: keep(input.limits), options: keep(input.options),
  };
}

/** מה השתנה, לרישום ביומן: { שדה: [לפני, אחרי] } */
function changes(before: object, after: object) {
  const out: Record<string, [unknown, unknown]> = {};
  for (const [k, v] of Object.entries(after)) {
    const was = (before as Record<string, unknown>)[k];
    if (JSON.stringify(was ?? null) !== JSON.stringify(v ?? null)) out[k] = [was ?? null, v ?? null];
  }
  return out;
}

export async function saveCommand(actor: Actor, input: CommandInput, id?: string) {
  const data = await checkCommand(input);
  if (!id) {
    return prisma.$transaction(async (tx) => {
      const last = await tx.gameCommand.findFirst({ orderBy: { position: "desc" }, select: { position: true } });
      const c = await tx.gameCommand.create({ data: { ...json(data), position: (last?.position ?? -1) + 1, createdBy: actor.id, updatedBy: actor.id } });
      await audit(actor, "content.command.add", undefined, { cmd: c.cmd, section: c.section, rankKey: c.rankKey }, tx);
      return c;
    });
  }
  const before = await requireCommand(id);
  return prisma.$transaction(async (tx) => {
    const c = await tx.gameCommand.update({
      where: { id },
      // שדה JSON ריק: Prisma צריך DbNull במקום null
      data: { ...data, limits: data.limits ?? Prisma.DbNull, options: data.options ?? Prisma.DbNull, updatedBy: actor.id } as Prisma.GameCommandUpdateInput,
    });
    await audit(actor, "content.command.edit", undefined, { cmd: c.cmd, changed: changes(before, data) }, tx);
    return c;
  });
}

async function requireCommand(id: string) {
  const c = await prisma.gameCommand.findUnique({ where: { id } });
  if (!c) throw new NgError("הפקודה לא נמצאה", "NOT_FOUND");
  return c;
}

export async function hideCommand(actor: Actor, id: string) {
  const c = await requireCommand(id);
  if (c.hiddenAt) return;
  await prisma.$transaction(async (tx) => {
    await tx.gameCommand.update({ where: { id }, data: { hiddenAt: new Date(), hiddenBy: actor.id } });
    await audit(actor, "content.command.hide", undefined, { cmd: c.cmd }, tx);
  });
}

export async function restoreCommand(actor: Actor, id: string) {
  const c = await requireCommand(id);
  if (!c.hiddenAt) return;
  await prisma.$transaction(async (tx) => {
    await tx.gameCommand.update({ where: { id }, data: { hiddenAt: null, hiddenBy: null, updatedBy: actor.id } });
    await audit(actor, "content.command.restore", undefined, { cmd: c.cmd }, tx);
  });
}

/** מזיז פקודה מעלה (-1) או מטה (1), בתוך הקבוצה שלה */
export async function moveCommand(actor: Actor, id: string, dir: -1 | 1) {
  const c = await requireCommand(id);
  const siblings = await prisma.gameCommand.findMany({
    where: { section: c.section, rankKey: c.rankKey, group: c.group, hiddenAt: null }, orderBy: { position: "asc" },
  });
  const i = siblings.findIndex((s) => s.id === id);
  const other = siblings[i + dir];
  if (!other) return;
  await prisma.$transaction(async (tx) => {
    await tx.gameCommand.update({ where: { id: c.id }, data: { position: other.position, updatedBy: actor.id } });
    await tx.gameCommand.update({ where: { id: other.id }, data: { position: c.position, updatedBy: actor.id } });
    await audit(actor, "content.command.move", undefined, { cmd: c.cmd, dir }, tx);
  });
}

export async function saveParam(actor: Actor, input: ParamInput) {
  if (!goodField(input.name)) throw new NgError("שם שדה לא תקין: אותיות באנגלית, ספרות וקו תחתון");
  if (!input.label.trim()) throw new NgError("צריך לכתוב איך השדה נקרא");
  const data = {
    label: input.label.trim(), short: input.short?.trim() || null, placeholder: input.placeholder?.trim() || null,
    ltr: input.ltr, num: input.num, options: input.options.map((o) => o.trim()).filter(Boolean),
  };
  const before = await prisma.commandParam.findUnique({ where: { name: input.name } });
  return prisma.$transaction(async (tx) => {
    const p = await tx.commandParam.upsert({ where: { name: input.name }, create: { name: input.name, ...data, updatedBy: actor.id }, update: { ...data, updatedBy: actor.id } });
    await audit(actor, "content.param.edit", undefined, { name: p.name, changed: before ? changes(before, data) : { created: [null, p.label] } }, tx);
    return p;
  });
}

// ---------- הדרכות ----------

/** כל המדריכים, לפי סדר הדרגות, עם הפרקים שלא הוסתרו */
export async function trainingGuides() {
  const [ranks, guides, chapters] = await Promise.all([
    ranksAsc(),
    prisma.trainingGuide.findMany(),
    prisma.trainingChapter.findMany({ where: { hiddenAt: null }, orderBy: { position: "asc" } }),
  ]);
  return ranks.map((r) => {
    const g = guides.find((x) => x.rankKey === r.key);
    return {
      rankKey: r.key, rankName: r.displayName, title: g?.title ?? `הדרכת ${r.displayName}`, about: g?.about ?? "",
      chapters: chapters.filter((c) => c.rankKey === r.key),
    };
  });
}

export const hiddenChapters = () => prisma.trainingChapter.findMany({ where: { hiddenAt: { not: null } }, orderBy: { hiddenAt: "desc" } });

/** מדריך של דרגה, או המדריך לשיחות האישיות (שאינו דרגה) */
async function requireRank(rankKey: string) {
  if (rankKey === TALK_GUIDE_KEY) return;
  if (!(await prisma.rankConfig.findUnique({ where: { key: rankKey } }))) throw new NgError("הדרגה לא קיימת");
}

/** המדריך לשיחה אישית, עם הפרקים שלא הוסתרו. בלי מדריך שמור: כותרת ברירת מחדל ובלי פרקים */
export async function talkGuide() {
  const [g, chapters] = await Promise.all([
    prisma.trainingGuide.findUnique({ where: { rankKey: TALK_GUIDE_KEY } }),
    prisma.trainingChapter.findMany({ where: { rankKey: TALK_GUIDE_KEY, hiddenAt: null }, orderBy: { position: "asc" } }),
  ]);
  return { rankKey: TALK_GUIDE_KEY, rankName: "שיחות אישיות", title: g?.title ?? "שיחות אישיות לצוות", about: g?.about ?? "", chapters };
}

export async function saveGuide(actor: Actor, rankKey: string, input: { title: string; about: string }) {
  await requireRank(rankKey);
  if (!input.title.trim()) throw new NgError("צריך כותרת למדריך");
  const data = { title: input.title.trim(), about: input.about.trim() };
  const before = await prisma.trainingGuide.findUnique({ where: { rankKey } });
  return prisma.$transaction(async (tx) => {
    const g = await tx.trainingGuide.upsert({ where: { rankKey }, create: { rankKey, ...data, updatedBy: actor.id }, update: { ...data, updatedBy: actor.id } });
    await audit(actor, "content.guide.edit", undefined, { rankKey, changed: before ? changes(before, data) : { title: [null, g.title] } }, tx);
    return g;
  });
}

async function requireChapter(id: string) {
  const c = await prisma.trainingChapter.findUnique({ where: { id } });
  if (!c) throw new NgError("הפרק לא נמצא", "NOT_FOUND");
  return c;
}

export async function saveChapter(actor: Actor, input: ChapterInput, id?: string) {
  await requireRank(input.rankKey);
  if (!input.title.trim()) throw new NgError("צריך כותרת לפרק");
  const data = { rankKey: input.rankKey, number: input.number, title: input.title.trim(), body: input.body.trim() };
  if (!id) {
    return prisma.$transaction(async (tx) => {
      const last = await tx.trainingChapter.findFirst({ where: { rankKey: input.rankKey }, orderBy: { position: "desc" }, select: { position: true } });
      const c = await tx.trainingChapter.create({ data: { ...data, position: (last?.position ?? -1) + 1, createdBy: actor.id, updatedBy: actor.id } });
      await audit(actor, "content.chapter.add", undefined, { rankKey: c.rankKey, title: c.title }, tx);
      return c;
    });
  }
  const before = await requireChapter(id);
  return prisma.$transaction(async (tx) => {
    const c = await tx.trainingChapter.update({ where: { id }, data: { ...data, updatedBy: actor.id } });
    // התוכן עצמו ארוך: ביומן רק שהוא השתנה, לא כל הטקסט
    const changed = changes(before, { number: data.number, title: data.title, rankKey: data.rankKey });
    if (before.body !== data.body) changed.body = ["…", "…"];
    await audit(actor, "content.chapter.edit", undefined, { rankKey: c.rankKey, title: c.title, changed }, tx);
    return c;
  });
}

export async function hideChapter(actor: Actor, id: string) {
  const c = await requireChapter(id);
  if (c.hiddenAt) return;
  await prisma.$transaction(async (tx) => {
    await tx.trainingChapter.update({ where: { id }, data: { hiddenAt: new Date(), hiddenBy: actor.id } });
    await audit(actor, "content.chapter.hide", undefined, { rankKey: c.rankKey, title: c.title }, tx);
  });
}

export async function restoreChapter(actor: Actor, id: string) {
  const c = await requireChapter(id);
  if (!c.hiddenAt) return;
  await prisma.$transaction(async (tx) => {
    await tx.trainingChapter.update({ where: { id }, data: { hiddenAt: null, hiddenBy: null, updatedBy: actor.id } });
    await audit(actor, "content.chapter.restore", undefined, { rankKey: c.rankKey, title: c.title }, tx);
  });
}

export async function moveChapter(actor: Actor, id: string, dir: -1 | 1) {
  const c = await requireChapter(id);
  const siblings = await prisma.trainingChapter.findMany({ where: { rankKey: c.rankKey, hiddenAt: null }, orderBy: { position: "asc" } });
  const other = siblings[siblings.findIndex((s) => s.id === id) + dir];
  if (!other) return;
  await prisma.$transaction(async (tx) => {
    await tx.trainingChapter.update({ where: { id: c.id }, data: { position: other.position, updatedBy: actor.id } });
    await tx.trainingChapter.update({ where: { id: other.id }, data: { position: c.position, updatedBy: actor.id } });
    await audit(actor, "content.chapter.move", undefined, { rankKey: c.rankKey, title: c.title, dir }, tx);
  });
}

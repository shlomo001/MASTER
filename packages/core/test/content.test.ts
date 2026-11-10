import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  commandsFor, hiddenChapters, hiddenCommands, hideChapter, hideCommand, moveChapter, moveCommand, restoreChapter, restoreCommand,
  routeAudit, routeMirror, saveChapter, saveCommand, saveGuide, saveParam, seedContent, seedRanks, trainingGuides, type Actor, type CommandInput,
} from "../src/index.js";

const ed: Actor = { id: "300000000000000001", source: "WEB" };
const LEVEL = { helper: 1, moderator: 2, admin: 3, senior_admin: 4 };
const cmd = (o: Partial<CommandInput> = {}): CommandInput => ({
  section: "game", rankKey: "helper", group: "כללי", cmd: "/test {id}", alt: null, description: "בדיקה", note: null, limits: null, options: null, ...o,
});

async function reset() {
  await prisma.gameCommand.deleteMany();
  await prisma.commandParam.deleteMany();
  await prisma.trainingChapter.deleteMany();
  await prisma.trainingGuide.deleteMany();
  await prisma.auditLog.deleteMany();
  await seedRanks();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("starting content", () => {
  it("fills empty tables once with the NewGamersAdmin content", async () => {
    expect(await seedContent()).toEqual({ commands: 64, params: 33, chapters: 37 });
    expect(await prisma.trainingGuide.count()).toBe(4);
    expect(await seedContent()).toEqual({ commands: 0, params: 0, chapters: 0 });
    expect(await prisma.gameCommand.count()).toBe(64);
  });

  it("never comes back once the content was edited, even if everything was hidden", async () => {
    const c = await saveCommand(ed, cmd());
    await hideCommand(ed, c.id);
    expect((await seedContent()).commands).toBe(0);
    expect(await prisma.gameCommand.count()).toBe(1);
  });

  it("the converted trainings keep the notes, the command lists and the link to the ticket commands", async () => {
    await seedContent();
    const guides = await trainingGuides();
    expect(guides.map((g) => g.rankKey)).toEqual(["helper", "moderator", "admin", "senior_admin"]);
    const helper = guides[0]!;
    expect(helper.title).toBe("הדרכת הלפרים");
    expect(helper.chapters[0]).toMatchObject({ number: null, title: "פתיחה" });
    const tickets = helper.chapters.find((c) => c.number === 5)!;
    expect(tickets.body).toContain("> כאן תפתחו את חדר הפורמטים ותציגו אותו.");
    expect(tickets.body).toContain("[לפקודות הטיקטים](/commands#tickets)");
    expect(helper.chapters.find((c) => c.number === 8)!.body).toContain("`/reply` — תגובה לקווסטים.");
  });
});

describe("who sees which commands", () => {
  beforeEach(async () => { await seedContent(); });

  it("a helper sees helper commands and the ticket commands", async () => {
    const { commands } = await commandsFor(LEVEL.helper);
    expect(new Set(commands.map((c) => c.rankKey))).toEqual(new Set(["helper", null]));
    expect(commands).toHaveLength(5 + 9);
  });

  it("a moderator also sees helper commands; nobody limited sees everything", async () => {
    expect((await commandsFor(LEVEL.moderator)).commands).toHaveLength(5 + 21 + 9);
    expect((await commandsFor(null)).commands).toHaveLength(64);
  });

  it("comes with the field descriptions and the ranks", async () => {
    const d = await commandsFor(LEVEL.helper);
    expect(d.params.find((p) => p.name === "id")).toMatchObject({ label: "ID שחקן", placeholder: "12", ltr: true, num: true });
    expect(d.ranks.map((r) => r.key)).toEqual(["helper", "moderator", "admin", "senior_admin"]);
  });
});

describe("editing commands", () => {
  it("adds a command at the end and logs who added it", async () => {
    await saveCommand(ed, cmd({ cmd: "/first" }));
    const c = await saveCommand(ed, cmd({ cmd: "/second {id}", limits: { id: { max: 5 } }, options: { id: ["1", "2"] } }));
    expect(c).toMatchObject({ cmd: "/second {id}", createdBy: ed.id, updatedBy: ed.id, limits: { id: { max: 5 } }, options: { id: ["1", "2"] } });
    expect((await commandsFor(null)).commands.map((x) => x.cmd)).toEqual(["/first", "/second {id}"]);
    expect(await prisma.auditLog.findFirst({ where: { action: "content.command.add" }, orderBy: { createdAt: "desc" } })).toMatchObject({ actor: ed.id, payload: { cmd: "/second {id}" } });
  });

  it("an edit logs what was before and what is now", async () => {
    const c = await saveCommand(ed, cmd({ description: "ישן" }));
    await saveCommand(ed, cmd({ description: "חדש" }), c.id);
    const log = await prisma.auditLog.findFirst({ where: { action: "content.command.edit" } });
    expect(log!.payload).toMatchObject({ cmd: "/test {id}", changed: { description: ["ישן", "חדש"] } });
  });

  it("refuses a command without a rank, with an unknown rank, or empty", async () => {
    await expect(saveCommand(ed, cmd({ rankKey: null }))).rejects.toThrow(/דרגה/);
    await expect(saveCommand(ed, cmd({ rankKey: "boss" }))).rejects.toThrow(/דרגה/);
    await expect(saveCommand(ed, cmd({ cmd: "  " }))).rejects.toThrow(/פקודה/);
    await expect(saveCommand(ed, cmd({ section: "other" as never }))).rejects.toThrow(/חלק/);
  });

  it("a ticket command belongs to no rank", async () => {
    const c = await saveCommand(ed, cmd({ section: "tickets", rankKey: "admin" }));
    expect(c.rankKey).toBeNull();
  });

  it("rules and choices only for fields that are in the command", async () => {
    const c = await saveCommand(ed, cmd({ cmd: "/x {id}", limits: { id: { max: 3 }, gone: { max: 1 } }, options: { gone: ["a"] } }));
    expect(c.limits).toEqual({ id: { max: 3 } });
    expect(c.options).toBeNull();
  });

  it("hiding removes it from the page but keeps it, and it can come back", async () => {
    const c = await saveCommand(ed, cmd());
    await hideCommand(ed, c.id);
    expect((await commandsFor(null)).commands).toHaveLength(0);
    expect((await hiddenCommands()).map((x) => x.id)).toEqual([c.id]);
    await restoreCommand(ed, c.id);
    expect((await commandsFor(null)).commands).toHaveLength(1);
    expect(await prisma.gameCommand.count()).toBe(1);
    expect((await prisma.auditLog.findMany({ where: { action: { in: ["content.command.hide", "content.command.restore"] } } })).length).toBe(2);
  });

  it("moves up and down inside its group", async () => {
    const a = await saveCommand(ed, cmd({ cmd: "/a" }));
    await saveCommand(ed, cmd({ cmd: "/other", group: "אחר" }));
    const b = await saveCommand(ed, cmd({ cmd: "/b" }));
    await moveCommand(ed, b.id, -1);
    expect((await commandsFor(null)).commands.filter((c) => c.group === "כללי").map((c) => c.cmd)).toEqual(["/b", "/a"]);
    await moveCommand(ed, b.id, -1); // כבר ראשון: לא קורה כלום
    await moveCommand(ed, a.id, 1);
    expect((await commandsFor(null)).commands.filter((c) => c.group === "כללי").map((c) => c.cmd)).toEqual(["/b", "/a"]);
  });

  it("field names that are built-in words of the page are refused", async () => {
    await expect(saveCommand(ed, cmd({ cmd: "/x {constructor}" }))).rejects.toThrow(/שם שדה/);
    await expect(saveCommand(ed, cmd({ cmd: "/x {__proto__}" }))).rejects.toThrow(/שם שדה/);
    await expect(saveParam(ed, { name: "toString", label: "x", short: null, placeholder: null, ltr: false, num: false, options: [] })).rejects.toThrow(/שם/);
  });

  it("the commands list doesn't show who edited", async () => {
    await saveCommand(ed, cmd());
    const { commands, params } = await commandsFor(null);
    expect(commands[0]).not.toHaveProperty("createdBy");
    expect(commands[0]).not.toHaveProperty("updatedBy");
    expect(commands[0]).not.toHaveProperty("hiddenBy");
    for (const p of params) expect(p).not.toHaveProperty("updatedBy");
  });

  it("a missing command is a clear error", async () => {
    await expect(hideCommand(ed, "nope")).rejects.toThrow(/לא נמצאה/);
  });

  it("field descriptions can be edited", async () => {
    await seedContent();
    await saveParam(ed, { name: "id", label: "ID של השחקן", short: null, placeholder: "7", ltr: true, num: true, options: [] });
    expect((await commandsFor(null)).params.find((p) => p.name === "id")).toMatchObject({ label: "ID של השחקן", placeholder: "7" });
    await expect(saveParam(ed, { name: "bad name", label: "x", short: null, placeholder: null, ltr: false, num: false, options: [] })).rejects.toThrow(/שם/);
  });
});

describe("editing trainings", () => {
  beforeEach(async () => { await seedContent(); });

  it("edits the guide and a chapter, and adds a chapter at the end", async () => {
    await saveGuide(ed, "helper", { title: "הדרכת הלפרים החדשה", about: "x" });
    const helper = (await trainingGuides())[0]!;
    const first = helper.chapters[0]!;
    await saveChapter(ed, { rankKey: "helper", number: null, title: "פתיחה", body: "שלום" }, first.id);
    const added = await saveChapter(ed, { rankKey: "helper", number: 13, title: "פרק חדש", body: "תוכן" });
    const after = (await trainingGuides())[0]!;
    expect(after.title).toBe("הדרכת הלפרים החדשה");
    expect(after.chapters[0]!.body).toBe("שלום");
    expect(after.chapters.at(-1)!.id).toBe(added.id);
    expect(await prisma.auditLog.count({ where: { action: { startsWith: "content." } } })).toBe(3);
  });

  it("hides, brings back and moves chapters", async () => {
    const [a, b] = (await trainingGuides())[0]!.chapters;
    await hideChapter(ed, a!.id);
    expect((await trainingGuides())[0]!.chapters[0]!.id).toBe(b!.id);
    expect((await hiddenChapters()).map((c) => c.id)).toEqual([a!.id]);
    await restoreChapter(ed, a!.id);
    await moveChapter(ed, b!.id, -1);
    expect((await trainingGuides())[0]!.chapters.slice(0, 2).map((c) => c.id)).toEqual([b!.id, a!.id]);
  });

  it("refuses an empty title or an unknown rank", async () => {
    await expect(saveChapter(ed, { rankKey: "helper", number: null, title: " ", body: "x" })).rejects.toThrow(/כותרת/);
    await expect(saveChapter(ed, { rankKey: "boss", number: null, title: "x", body: "x" })).rejects.toThrow(/דרגה/);
    await expect(saveGuide(ed, "boss", { title: "x", about: "" })).rejects.toThrow(/דרגה/);
  });
});

describe("the log", () => {
  it("content changes stay on the site: not in the Discord log channels and not on the second server", () => {
    for (const action of ["content.command.add", "content.command.edit", "content.chapter.hide", "content.param.edit", "content.guide.edit"]) {
      expect(routeAudit({ action, payload: {} }, {})).toBeNull();
      expect(routeMirror({ action, payload: {} }, {})).toBeNull();
    }
  });
});

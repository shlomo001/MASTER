import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ChannelType, type Guild, type GuildMember } from "discord.js";
import { prisma } from "@ng/db";
import { getSettings, seedRanks, updateSettings } from "@ng/core";
import { runSetup, SETUP } from "../src/setup.js";
import { setOverrides } from "../src/env.js";

/**
 * /setup בשרת קיים: יוצר רול ניהול באנגלית, קטגוריה לבוט עם ערוץ התראות, ערוצי לוג, טבלאות פעילות,
 * קטגוריית ארכיון וערוץ בקשות היעדרות ב-Staff Main. הרצה חוזרת לא יוצרת כפולים. במצב בדיקה: רק דוח.
 */
type Ch = { id: string; name: string; type: ChannelType; parentId: string | null; send: ReturnType<typeof vi.fn>; permissionOverwrites: unknown };
let n = 0;
const channels = new Map<string, Ch>();
const roles = new Map<string, { id: string; name: string }>();
const created: string[] = [];
const mk = (name: string, type: ChannelType, parentId: string | null) => {
  const ch: Ch = { id: `c${++n}`, name, type, parentId, send: vi.fn(async () => ({})), permissionOverwrites: { cache: new Map() }, isTextBased: () => type === ChannelType.GuildText } as Ch;
  channels.set(ch.id, ch);
  return ch;
};
const coll = <T>(m: Map<string, T>) => ({ find: (f: (x: T) => boolean) => [...m.values()].find(f), has: (id: string) => m.has(id) });
const guild = {
  id: "g",
  roles: {
    everyone: { id: "g" },
    get cache() { return coll(roles); },
    fetch: async (id: string) => roles.get(id) ?? null,
    create: vi.fn(async (o: { name: string }) => { created.push(`role:${o.name}`); const r = { id: `r${++n}`, name: o.name }; roles.set(r.id, r); return r; }),
  },
  members: { me: { id: "BOT" } },
  channels: {
    get cache() { return coll(channels); },
    fetch: async (id: string) => channels.get(id) ?? null,
    create: vi.fn(async (o: { name: string; type: ChannelType; parent?: string }) => { created.push(o.name); return mk(o.name, o.type, o.parent ?? null); }),
  },
} as unknown as Guild;
const runner = { id: "1379211585104511044", roles: { cache: new Map(), add: vi.fn(async () => {}) } } as unknown as GuildMember;

beforeEach(async () => {
  await prisma.setting.deleteMany();
  await seedRanks();
  channels.clear(); roles.clear(); created.length = 0; n = 0;
  setOverrides({ managerRoleId: null, alertChannelId: null, reportChannelId: null });
  delete process.env.DRY_RUN;
  mk("⦁ ⦁ ⦁ 【🔒】Staff Main", ChannelType.GuildCategory, null);
  await updateSettings({ staffBaseRoleIds: ["BASE"] });
});
afterAll(async () => { await prisma.setting.deleteMany(); await prisma.$disconnect(); });

describe("/setup in an existing server", () => {
  it("dry run: only a report of what would be created", async () => {
    process.env.DRY_RUN = "true";
    const lines = await runSetup(guild, runner);
    expect(created).toEqual([]);
    expect(lines.join("\n")).toContain(SETUP.role);
    expect(lines.join("\n")).toContain("[dry-run]");
    expect((await getSettings()).managerRoleId).toBeNull();
  });

  it("live: creates everything once and saves it; running again creates nothing new", async () => {
    await runSetup(guild, runner);
    expect(created).toEqual(expect.arrayContaining([`role:${SETUP.role}`, SETUP.category, SETUP.alerts, SETUP.activity, SETUP.archive, SETUP.panel]));
    expect(created.filter((c) => c.startsWith("〔")).length).toBeGreaterThanOrEqual(12); // התראות + 9 לוגים + פעילות + בקשות
    const s = await getSettings();
    const byName = (name: string) => [...channels.values()].find((c) => c.name === name)!;
    expect(s.managerRoleId).toBe([...roles.values()][0]!.id);
    expect(s.alertChannelId).toBe(byName(SETUP.alerts).id);
    expect(s.activityChannelId).toBe(byName(SETUP.activity).id);
    expect(s.archiveCategoryId).toBe(byName(SETUP.archive).id);
    expect(byName(SETUP.alerts).parentId).toBe(byName(SETUP.category).id);
    expect(byName(SETUP.panel).parentId).toBe(byName("⦁ ⦁ ⦁ 【🔒】Staff Main").id);
    expect(byName(SETUP.panel).send).toHaveBeenCalledOnce(); // הודעת הכפתורים לצוות
    expect(runner.roles.add).toHaveBeenCalled();

    const before = created.length;
    await runSetup(guild, runner);
    expect(created.length).toBe(before);
    expect(byName(SETUP.panel).send).toHaveBeenCalledOnce();
  });
});

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client, Guild, GuildMember } from "discord.js";
import { prisma } from "@ng/db";
import { listMgmt, seedRanks, updateSettings } from "@ng/core";
import { mgmtMemberLeft, syncMgmt, syncMgmtMember } from "../src/mgmt.js";
import { clearMembersCache } from "../src/members.js";

/** הנהלה: הבוט רק קורא רולים ומתעד. אף פעולת כתיבה בדיסקורד (רולים, כינוי, ערוצים, Kick). */
const ROLES = [
  { id: "r-helper", name: "הלפר", position: 2, managed: false },
  { id: "r-sa", name: "אדמין ראשי", position: 5, managed: false },
  { id: "r-adv", name: "Advisor", position: 8, managed: false },
  { id: "r-cm", name: "מנהל קהילה", position: 12, managed: false },
  { id: "r-main", name: "Main Access", position: 20, managed: false },
  { id: "r-owner", name: "בעלים", position: 25, managed: false },
  { id: "r-bot", name: "Bot", position: 30, managed: true },
];
// כל פעולת כתיבה שהבוט יכול לעשות על חבר: אם נקראת, הבדיקה נכשלת
const writes = { roles: vi.fn(), nick: vi.fn(), kick: vi.fn(), channels: vi.fn() };

function member(id: string, roleIds: string[], bot = false): GuildMember {
  return {
    id, displayName: `name-${id}`, user: { bot },
    roles: { cache: new Map(roleIds.map((r) => [r, {}])), set: writes.roles, add: writes.roles, remove: writes.roles },
    setNickname: writes.nick, kick: writes.kick,
    guild: undefined as unknown as Guild,
  } as unknown as GuildMember;
}

const MAIN = "guild";
const SECOND = "guild-2";
// בשרת השני: רולים אחרים לגמרי. "s-cm" ו-"s-adv" ייבחרו כהנהלה
const SECOND_ROLES = [
  { id: "s-member", name: "שחקן", position: 1, managed: false },
  { id: "s-adv", name: "יועץ", position: 4, managed: false },
  { id: "s-cm", name: "מנהל", position: 9, managed: false },
  { id: "s-owner", name: "בעלים", position: 15, managed: false },
];

function guild(members: GuildMember[], id = MAIN, roles = ROLES): Guild {
  const g = {
    id,
    roles: { cache: new Map(roles.map((r) => [r.id, r])) },
    members: { fetch: vi.fn(async () => new Map(members.map((m) => [m.id, m]))) },
    channels: { create: writes.channels },
  } as unknown as Guild;
  for (const m of members) (m as unknown as { guild: Guild }).guild = g;
  return g;
}

/** לקוח הבוט: השרתים שהוא נמצא בהם */
const client = (...guilds: Guild[]) => ({
  guilds: { fetch: vi.fn(async (id: string) => { const g = guilds.find((x) => x.id === id); if (!g) throw new Error("Unknown Guild"); return g; }) },
}) as unknown as Client;

beforeEach(async () => {
  process.env.DISCORD_GUILD_ID = MAIN;
  clearMembersCache();
  for (const t of ["mgmtMember", "setting", "staffMember"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await prisma.rankConfig.update({ where: { key: "helper" }, data: { roleId: "r-helper" } });
  await prisma.rankConfig.update({ where: { key: "senior_admin" }, data: { roleId: "r-sa" } });
  await updateSettings({ mgmt: { adminRoleId: "r-cm", ignoredRoleIds: ["r-main"], excludedRoleIds: ["r-owner"] } });
  Object.values(writes).forEach((w) => w.mockClear());
});
afterAll(async () => { await prisma.mgmtMember.deleteMany(); await prisma.$disconnect(); });

describe("management sync (read-only)", () => {
  it("records who is above the staff by their highest real role, skips owners and bot roles, never writes to Discord", async () => {
    const cm = member("1", ["r-cm", "r-main"]); // Main Access מעליו: מוצג מנהל קהילה
    const adv = member("2", ["r-adv", "r-helper"]);
    const staff = member("3", ["r-sa"]);
    const mainOnly = member("4", ["r-main", "r-helper"]);
    const bot = member("5", ["r-bot"], true);
    const owner = member("6", ["r-owner", "r-cm", "r-main"]);
    const g = guild([cm, adv, staff, mainOnly, bot, owner]);
    const r = await syncMgmt(client(g));
    expect(r.joined).toBe(2);
    expect((await listMgmt()).map((m) => [m.discordId, m.topRoleName])).toEqual([["1", "מנהל קהילה"], ["2", "Advisor"]]);

    // הורידו לו את Advisor: יוצא מההנהלה (תיעוד בלבד)
    (adv.roles.cache as Map<string, unknown>).delete("r-adv");
    await syncMgmtMember(adv);
    await mgmtMemberLeft("1", MAIN);
    expect(await listMgmt()).toHaveLength(0);

    for (const w of Object.values(writes)) expect(w).not.toHaveBeenCalled();
  });
});

describe("management by roles picked in the second server", () => {
  beforeEach(async () => {
    await updateSettings({
      secondGuild: { guildId: SECOND },
      mgmt: { adminRoleId: "r-cm", ignoredRoleIds: [], excludedRoleIds: [], source: "second", secondRoleIds: ["s-adv", "s-cm"], secondExcludedRoleIds: ["s-owner"] },
    });
  });

  it("reads the second server: picked roles only, highest picked role shown, excluded and bots skipped", async () => {
    const main = guild([member("1", ["r-cm"])]); // בשרת הראשי הוא מעל הצוות, אבל זה כבר לא המקור
    const second = guild([
      member("2", ["s-member", "s-adv"]), member("3", ["s-adv", "s-cm"]), member("4", ["s-member"]),
      member("5", ["s-cm", "s-owner"]), member("6", ["s-cm"], true),
    ], SECOND, SECOND_ROLES);
    await syncMgmt(client(main, second));
    expect((await listMgmt()).map((m) => [m.discordId, m.topRoleName])).toEqual([["3", "מנהל"], ["2", "יועץ"]]);
    for (const w of Object.values(writes)) expect(w).not.toHaveBeenCalled();
  });

  it("role changes and leaving count only in the second server", async () => {
    const inMain = member("2", []);
    const inSecond = member("2", ["s-adv"]);
    guild([inMain]);
    guild([inSecond], SECOND, SECOND_ROLES);
    await syncMgmtMember(inSecond);
    expect((await listMgmt()).map((m) => m.discordId)).toEqual(["2"]);
    // שינוי רולים או יציאה מהשרת הראשי לא נוגעים בהנהלה
    await syncMgmtMember(inMain);
    await mgmtMemberLeft("2", MAIN);
    expect((await listMgmt()).map((m) => m.discordId)).toEqual(["2"]);
    // יצא מהשרת השני: יוצא מההנהלה
    await mgmtMemberLeft("2", SECOND);
    expect(await listMgmt()).toHaveLength(0);
  });

  it("bot not in the second server: says so and changes nothing (no silent fallback to the main server)", async () => {
    await syncMgmt(client(guild([member("2", ["s-adv"])], SECOND, SECOND_ROLES)));
    await expect(syncMgmt(client(guild([member("1", ["r-cm"])])))).rejects.toThrow(/הבוט לא נמצא/);
    expect((await listMgmt()).map((m) => m.discordId)).toEqual(["2"]);
  });
});

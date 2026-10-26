import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Guild, GuildMember } from "discord.js";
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

function guild(members: GuildMember[]): Guild {
  const g = {
    id: "guild",
    roles: { cache: new Map(ROLES.map((r) => [r.id, r])) },
    members: { fetch: vi.fn(async () => new Map(members.map((m) => [m.id, m]))) },
    channels: { create: writes.channels },
  } as unknown as Guild;
  for (const m of members) (m as unknown as { guild: Guild }).guild = g;
  return g;
}

beforeEach(async () => {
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
    const r = await syncMgmt(g);
    expect(r.joined).toBe(2);
    expect((await listMgmt()).map((m) => [m.discordId, m.topRoleName])).toEqual([["1", "מנהל קהילה"], ["2", "Advisor"]]);

    // הורידו לו את Advisor: יוצא מההנהלה (תיעוד בלבד)
    (adv.roles.cache as Map<string, unknown>).delete("r-adv");
    await syncMgmtMember(adv);
    await mgmtMemberLeft("1");
    expect(await listMgmt()).toHaveLength(0);

    for (const w of Object.values(writes)) expect(w).not.toHaveBeenCalled();
  });
});

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OverwriteType, PermissionFlagsBits, type Client } from "discord.js";
import { prisma } from "@ng/db";
import { addStaff, seedRanks, updateSettings, type Actor } from "@ng/core";
import { createGateway } from "../src/gateway.js";

/**
 * הסנכרון לא מוחק כלום: לא רולים שאינם רולי דרגה (גם לא כאלה שנוספו באותו רגע),
 * ולא הרשאות שנוספו ידנית לחדר האישי. במצב Dry-Run הוא רק מדווח מה היה עושה.
 */
const sys: Actor = { id: "system", source: "SYSTEM" };
const ID = "100000000000000070";
const R = { helper: "900000000000000011", moderator: "900000000000000012", base: "900000000000000013", other: "900000000000000014" };
const VIEW = PermissionFlagsBits.ViewChannel;

const roles = { add: vi.fn(async () => {}), remove: vi.fn(async () => {}), set: vi.fn(async () => {}) };
let memberRoles: string[] = [];
const member = {
  id: ID, nickname: "old", manageable: true,
  get roles() { return { ...roles, cache: new Map(memberRoles.map((r) => [r, {}])) }; },
  setNickname: vi.fn(async () => {}),
};
/** חדר קיים: יש בו גם הרשאה שמישהו הוסיף ידנית (X) */
let overwrites: Map<string, { id: string; type: OverwriteType; allow: { bitfield: bigint }; deny: { bitfield: bigint } }>;
const ow = { set: vi.fn(async () => {}), create: vi.fn(async () => {}), edit: vi.fn(async () => {}), delete: vi.fn(async () => {}) };
const room = {
  id: "555", name: "dry-helper", parentId: "CAT_H",
  get permissionOverwrites() { return { ...ow, cache: overwrites }; },
  setParent: vi.fn(async () => {}), setName: vi.fn(async () => {}),
};
const guild = {
  id: "g", roles: { everyone: { id: "g" }, fetch: async () => new Map([[R.base, {}]]) },
  members: { me: { id: "BOT" }, fetch: async () => member },
  channels: { fetch: async () => room, create: vi.fn(async () => room) },
};
const client = { guilds: { fetch: async () => guild } } as unknown as Client;

async function reset() {
  for (const t of ["auditLog", "notificationLog", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  vi.clearAllMocks();
  delete process.env.DRY_RUN;
  process.env.DISCORD_GUILD_ID = "g";
  await prisma.rankConfig.update({ where: { key: "helper" }, data: { roleId: R.helper, categoryId: "CAT_H", channelSuffix: "helper" } });
  await prisma.rankConfig.update({ where: { key: "moderator" }, data: { roleId: R.moderator } });
  await updateSettings({ staffBaseRoleIds: [R.base], channelAccessRoleIds: [R.base] });
  await addStaff(sys, { discordId: ID, niceName: "Dry", rankKey: "helper" });
  await prisma.staffMember.update({ where: { discordId: ID }, data: { personalChannelId: "555" } });
  // היה מודרייטור, יש לו גם רול אחר; הרול הנכון והרול הבסיסי חסרים
  memberRoles = [R.moderator, R.other];
  overwrites = new Map([["X", { id: "X", type: OverwriteType.Member, allow: { bitfield: VIEW }, deny: { bitfield: 0n } }]]);
});
afterAll(async () => {
  await prisma.rankConfig.updateMany({ data: { roleId: null, categoryId: null } });
  await reset();
  await prisma.$disconnect();
});

describe("sync deletes nothing", () => {
  it("roles: adds the new rank role, removes only the old rank role, never rewrites the whole list", async () => {
    await createGateway(client).syncMember(ID);
    expect(roles.set).not.toHaveBeenCalled();
    expect(roles.add).toHaveBeenCalledWith([R.helper, R.base], expect.any(String));
    expect(roles.remove).toHaveBeenCalledWith([R.moderator], expect.any(String));
  });

  it("personal room: required access is added, access added by hand stays", async () => {
    await createGateway(client).syncMember(ID);
    expect(ow.set).not.toHaveBeenCalled();
    expect(ow.delete).not.toHaveBeenCalled();
    const targets = ow.edit.mock.calls.map((c) => (c as unknown[])[0]);
    expect(targets).toEqual(expect.arrayContaining(["g", R.base, ID, "BOT"]));
    expect(targets).not.toContain("X");
  });

  it("dry run: changes nothing, and says exactly what it would do", async () => {
    process.env.DRY_RUN = "true";
    const r = await createGateway(client).syncMember(ID);
    expect([roles.add, roles.remove, roles.set, ow.edit, ow.create, ow.set, member.setNickname, room.setName, room.setParent, guild.channels.create]
      .every((f) => f.mock.calls.length === 0)).toBe(true);
    const text = r.notes.join("\n");
    expect(text).toContain("יתווסף");
    expect(text).toContain("יוסר");
    expect(text).toContain("חדר קיים");
  });
});

describe("existing rooms in a server that already works (New Gamers | Staff)", () => {
  const VIEW_ONLY = { id: ID, type: OverwriteType.Member, allow: { bitfield: VIEW }, deny: { bitfield: 0n } };
  const EVERYONE = { id: "g", type: OverwriteType.Role, allow: { bitfield: 0n }, deny: { bitfield: VIEW } };

  it("no access role configured: no role is added to rooms (not even the bot's management role)", async () => {
    await updateSettings({ channelAccessRoleIds: [], managerRoleId: "MGR" });
    overwrites = new Map([["g", EVERYONE], [ID, VIEW_ONLY]]);
    await createGateway(client).syncMember(ID);
    expect(ow.edit.mock.calls.map((c) => (c as unknown[])[0])).toEqual(["BOT"]);
  });

  it("the owner's view-only access in an existing room is left as it is", async () => {
    overwrites = new Map([["g", EVERYONE], [ID, VIEW_ONLY]]);
    await createGateway(client).syncMember(ID);
    expect(ow.edit.mock.calls.map((c) => (c as unknown[])[0])).not.toContain(ID);
  });

  it("the bot gives itself access to the rank categories (needed to open and move rooms)", async () => {
    const helperCat = { id: "CAT_H", type: 4, permissionOverwrites: { cache: new Map(), edit: vi.fn(async () => {}) } };
    const g = { ...guild, members: { ...guild.members }, channels: { ...guild.channels, fetch: async (id: string) => (id === "CAT_H" ? helperCat : null) } };
    const { ensureBotCategoryAccess } = await import("../src/gateway.js");
    process.env.DRY_RUN = "true";
    const dry = await ensureBotCategoryAccess(g as never);
    expect(helperCat.permissionOverwrites.edit).not.toHaveBeenCalled();
    expect(dry.join("\n")).toContain("CAT_H");
    delete process.env.DRY_RUN;
    await ensureBotCategoryAccess(g as never);
    expect(helperCat.permissionOverwrites.edit).toHaveBeenCalledWith("BOT", expect.objectContaining({ ViewChannel: true, ManageChannels: true }), expect.anything());
  });
});

describe("member above the bot (management)", () => {
  it("nickname is left as it is, without an error", async () => {
    member.manageable = false;
    try {
      const r = await createGateway(client).syncMember(ID);
      expect(member.setNickname).not.toHaveBeenCalled();
      expect(r.nickname).toBe("skipped");
      expect(r.notes.join("\n")).toContain("מעל הבוט");
    } finally {
      member.manageable = true;
    }
  });
});

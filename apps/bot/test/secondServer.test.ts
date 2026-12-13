import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "discord.js";
import { prisma } from "@ng/db";
import { addStaff, audit, giveWarning, removeStaff, seedRanks, setRank, updateSettings, type Actor } from "@ng/core";
import { mirrorOnce } from "../src/mirrorRelay.js";
import { pollActivitySource } from "../src/activitySource.js";

const sys: Actor = { id: "system", source: "SYSTEM" };
const boss: Actor = { id: "100000000000000900", source: "DISCORD" };
const ID = "100000000000000001";
const SECOND = "500000000000000000";
const MAIN = "600000000000000000";

let sent: { content: string; username?: string; avatarURL?: string; allowedMentions?: unknown }[] = [];
let isPublic = false;
let channelGuild = SECOND;
let sendFails = false;
const createWebhook = vi.fn();
const webhook = {
  token: "t", owner: { id: "bot" },
  send: vi.fn(async (m: (typeof sent)[number]) => { if (sendFails) throw new Error("boom"); sent.push(m); return {}; }),
};

const channel = () => ({
  id: "c", isTextBased: () => true, guildId: channelGuild,
  guild: { id: channelGuild, roles: { everyone: { id: channelGuild } } },
  permissionsFor: () => ({ has: () => isPublic }),
  fetchWebhooks: async () => ({ find: () => webhook }),
  createWebhook,
});

const client = {
  user: { id: "bot" },
  channels: { fetch: async () => channel() },
  guilds: { fetch: async () => ({ members: { fetch: async () => ({ displayName: "• S.CM | Almog •", displayAvatarURL: () => "https://cdn/a.png" }) } }) },
} as unknown as Client;

async function reset() {
  for (const t of ["auditLog", "notificationLog", "warning", "training", "activitySnapshot", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}

const on = (over: object = {}) => updateSettings({
  secondGuild: { guildId: SECOND },
  mirror: {
    enabled: true, since: new Date(Date.now() - 60_000).toISOString(), blacklistRoleId: null,
    channels: { warnings: "w", mgmtWarnings: null, blacklist: null, promote: null, demote: "d", talks: null, trainings: null, teleports: null, events: null },
    ...over,
  },
});

beforeEach(async () => {
  await reset();
  sent = []; isPublic = false; channelGuild = SECOND; sendFails = false;
  process.env.DISCORD_GUILD_ID = MAIN;
  delete process.env.DRY_RUN;
  await addStaff(sys, { discordId: ID, niceName: "A", rankKey: "helper" });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("mirrorOnce", () => {
  it("off by default: nothing is sent", async () => {
    await giveWarning(boss, { discordId: ID, reason: "x", detail: "y", notes: "z" });
    await mirrorOnce(client);
    expect(sent).toEqual([]);
  });

  it("sends in the name of whoever gave the warning, tagging only the member", async () => {
    await on();
    await giveWarning(boss, { discordId: ID, reason: "x", detail: "y", notes: "z" });
    await mirrorOnce(client);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.username).toBe("• S.CM | Almog •");
    expect(sent[0]!.avatarURL).toBe("https://cdn/a.png");
    expect(sent[0]!.content).toContain(`תיוג החבר צוות: <@${ID}>`);
    expect(sent[0]!.allowedMentions).toEqual({ users: [ID], roles: [] });
  });

  it("each row is sent once", async () => {
    await on();
    await giveWarning(boss, { discordId: ID, reason: "x" });
    await mirrorOnce(client);
    await mirrorOnce(client);
    expect(sent).toHaveLength(1);
  });

  it("older rows are never sent", async () => {
    await audit(boss, "warn.give", ID, { reason: "ישן" });
    await on({ since: new Date(Date.now() + 60_000).toISOString() });
    await mirrorOnce(client);
    expect(sent).toEqual([]);
  });

  it("a channel that was not set sends nothing and does not come back later", async () => {
    await on({ channels: { warnings: null, mgmtWarnings: null, blacklist: null, promote: null, demote: null, talks: null, trainings: null } });
    await giveWarning(boss, { discordId: ID, reason: "x" });
    await mirrorOnce(client);
    expect(sent).toEqual([]);
    expect((await prisma.auditLog.findFirst({ where: { action: "warn.give" } }))?.mirroredAt).not.toBeNull();
  });

  it("does not touch the main log's fields", async () => {
    await on();
    await giveWarning(boss, { discordId: ID, reason: "x" });
    await mirrorOnce(client);
    expect((await prisma.auditLog.findFirst({ where: { action: "warn.give" } }))?.postedAt).toBeNull();
  });

  it("a failure is retried later and stays unsent", async () => {
    await on();
    await giveWarning(boss, { discordId: ID, reason: "x" });
    sendFails = true;
    await mirrorOnce(client);
    const row = await prisma.auditLog.findFirst({ where: { action: "warn.give" } });
    expect(row).toMatchObject({ mirroredAt: null, mirrorTries: 1 });
    expect(row?.nextMirrorAt).not.toBeNull();
  });

  it("refuses a channel everyone can see", async () => {
    await on();
    isPublic = true;
    await giveWarning(boss, { discordId: ID, reason: "x" });
    await mirrorOnce(client);
    expect(sent).toEqual([]);
    expect((await prisma.auditLog.findFirst({ where: { action: "warn.give" } }))?.mirroredAt).toBeNull();
  });

  it("refuses a channel outside the second server", async () => {
    await on();
    channelGuild = MAIN;
    await giveWarning(boss, { discordId: ID, reason: "x" });
    await mirrorOnce(client);
    expect(sent).toEqual([]);
  });

  it("an automatic removal is not sent, and does not come back later", async () => {
    await on();
    await removeStaff(sys, ID);
    await mirrorOnce(client);
    expect(sent).toEqual([]);
    expect((await prisma.auditLog.findFirst({ where: { action: "staff.remove" } }))?.mirroredAt).not.toBeNull();
  });

  it("a rank given by hand in Discord is not sent", async () => {
    await on({ channels: { warnings: "w", mgmtWarnings: null, blacklist: null, promote: "p", demote: "d", talks: null, trainings: "t" } });
    await setRank({ id: "system", source: "DISCORD" }, ID, "moderator", undefined, { skipPermission: true, confirmInactive: true });
    await mirrorOnce(client);
    expect(sent).toEqual([]);
  });

  it("a rank given through the form is sent, with its training", async () => {
    await on({ channels: { warnings: "w", mgmtWarnings: null, blacklist: null, promote: "p", demote: "d", talks: null, trainings: "t" } });
    await setRank(boss, ID, "moderator", undefined, { skipPermission: true, confirmInactive: true, reason: "העלאה בדרגה", notes: "xxx" });
    await mirrorOnce(client);
    expect(sent).toHaveLength(2);
    expect(sent.some((m) => m.content.includes("סיבת הקידום: העלאה בדרגה"))).toBe(true);
    expect(sent.some((m) => m.content.includes("נושא: הדרכה"))).toBe(true);
  });

  it("dry run sends nothing and keeps the row for later", async () => {
    await on();
    process.env.DRY_RUN = "true";
    await giveWarning(boss, { discordId: ID, reason: "x" });
    await mirrorOnce(client);
    expect(sent).toEqual([]);
    expect((await prisma.auditLog.findFirst({ where: { action: "warn.give" } }))?.mirroredAt).toBeNull();
  });
});

describe("pollActivitySource", () => {
  const AUTHOR = "700000000000000000";
  const table = (kind: "R" | "T", value: number, updated: string) => ({
    author: { id: AUTHOR },
    createdAt: new Date("2026-11-02T00:00:00Z"),
    id: kind === "R" ? "mr" : "mt",
    messageSnapshots: undefined,
    embeds: [{
      title: kind === "R" ? "Reports" : "Tickets", description: "x", fields: [], footer: { text: updated },
    }],
    _value: value,
  });
  const clientWith = (messages: unknown[]) => ({
    channels: { fetch: async () => ({ isTextBased: () => true, messages: { fetch: async () => new Map(messages.map((m, i) => [String(i), m])) } }) },
  }) as unknown as Client;

  it("off by default: nothing is read", async () => {
    const fetch = vi.fn();
    await pollActivitySource({ channels: { fetch } } as unknown as Client);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("ignores a table from anyone but the configured bot", async () => {
    await updateSettings({ activitySource: { enabled: true, dryRun: false, reportsChannelId: "r", ticketsChannelId: "t", reportsAuthorId: AUTHOR, ticketsAuthorId: AUTHOR } });
    const r = await pollActivitySource(clientWith([{ ...table("R", 5, "x"), author: { id: "someone" } }]));
    expect(r.read).toBe(0);
    expect(await prisma.activitySnapshot.count()).toBe(0);
  });

  it("needs both channels and the author before it reads", async () => {
    await updateSettings({ activitySource: { enabled: true, dryRun: false, reportsChannelId: "r", ticketsChannelId: null, reportsAuthorId: AUTHOR, ticketsAuthorId: AUTHOR } });
    const fetch = vi.fn();
    await pollActivitySource({ channels: { fetch } } as unknown as Client);
    expect(fetch).not.toHaveBeenCalled();
  });
});

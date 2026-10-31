import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PermissionFlagsBits, type Client, type GuildChannel } from "discord.js";
import { prisma } from "@ng/db";
import { audit, seedRanks, updateSettings, type Actor } from "@ng/core";
import { relayOnce } from "../src/auditRelay.js";
import { ensureMentionPermission } from "../src/exceptions.js";

/**
 * ערוץ החריגים: רשימה שחורה, עיכובי דרגה וקידום מוקדם נשלחים גם לשם (בנוסף ללוג הרגיל),
 * עם תיוג של רול המפקח בלבד. פעם אחת לכל אירוע.
 */
const sys: Actor = { id: "system", source: "SYSTEM" };
const ROLE = "1485705892157591757";
type Sent = { content?: string; embeds: { data: { fields?: { name: string; value: string }[] } }[]; allowedMentions?: unknown };
const sent: Record<string, Sent[]> = { log: [], exc: [] };
const chan = (key: string) => ({ isTextBased: () => true, send: vi.fn(async (m: Sent) => { sent[key]!.push(m); }) });
const channels: Record<string, unknown> = { LOGB: chan("log"), LOGP: chan("log"), LOGW: chan("log"), EXC: chan("exc") };
const client = { channels: { fetch: vi.fn(async (id: string) => channels[id] ?? null) } } as unknown as Client;

async function reset() {
  for (const t of ["auditLog", "notificationLog", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  sent.log = []; sent.exc = [];
  delete process.env.DRY_RUN;
  await updateSettings({
    logChannels: { blacklist: "LOGB", promote: "LOGP", warnings: "LOGW" } as never,
    exceptionsChannelId: "EXC", exceptionsRoleId: ROLE,
  });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("exceptions channel", () => {
  it("blacklist and rank hold: regular log + a copy in the exceptions channel tagging only the role", async () => {
    await audit(sys, "blacklist.add", "100000000000000001", { number: 1, reason: "x" });
    await audit(sys, "rankhold.expire", "100000000000000001", { number: 2, reason: "y" });
    await relayOnce(client);
    expect(sent.log).toHaveLength(2);
    expect(sent.exc).toHaveLength(2);
    expect(sent.exc![0]!.content).toBe(`<@&${ROLE}>`);
    expect(sent.exc![0]!.allowedMentions).toEqual({ roles: [ROLE] });
  });

  it("a regular action (warning) goes only to its log", async () => {
    await audit(sys, "warn.give", "100000000000000001", { number: 1, type: "SINGLE", reason: "x" });
    await relayOnce(client);
    expect(sent.log).toHaveLength(1);
    expect(sent.exc).toHaveLength(0);
  });

  it("early promotion: copy with the days in rank and the minimum", async () => {
    await audit(sys, "staff.setrank", "100000000000000001", { from: "helper", to: "moderator", early: { daysInRank: 5, minDays: 21 } });
    await relayOnce(client);
    const fields = sent.exc![0]!.embeds[0]!.data.fields ?? [];
    expect(fields.some((f) => f.name.includes("לפני זמן המינימום") && f.value.includes("5") && f.value.includes("21"))).toBe(true);
  });

  it("sent once, even when relaying again", async () => {
    await audit(sys, "blacklist.lift", "100000000000000001", { number: 1, reason: "x" });
    await relayOnce(client);
    await prisma.auditLog.updateMany({ data: { postedAt: null } });
    await relayOnce(client);
    expect(sent.exc).toHaveLength(1);
  });
});

describe("mention permission in the exceptions channel", () => {
  const make = (has: boolean) => {
    const edit = vi.fn(async () => {});
    const ch = {
      guild: { members: { me: { id: "BOT" } } },
      permissionsFor: () => ({ has: (p: bigint) => has && p === PermissionFlagsBits.MentionEveryone }),
      permissionOverwrites: { edit },
    } as unknown as GuildChannel;
    return { ch, edit };
  };

  it("missing: the bot first gets Manage Roles in the channel, then the mention permission (only for itself)", async () => {
    const { ch, edit } = make(false);
    await ensureMentionPermission(ch);
    expect(edit.mock.calls.map((c) => [(c as unknown[])[0], (c as unknown[])[1]])).toEqual([
      ["BOT", { ManageRoles: true }],
      ["BOT", { MentionEveryone: true }],
    ]);
  });

  it("already there: nothing changes", async () => {
    const { ch, edit } = make(true);
    await ensureMentionPermission(ch);
    expect(edit).not.toHaveBeenCalled();
  });
});

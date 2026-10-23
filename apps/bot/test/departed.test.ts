import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client, Guild } from "discord.js";
import { prisma } from "@ng/db";
import { addStaff, removeStaff, seedRanks, type Actor, type DiscordGateway } from "@ng/core";
import { markDeparted, removeDepartedStaff } from "../src/departed.js";
import { clearMembersCache, fetchAllMembers } from "../src/members.js";

/** חבר צוות שעזב את השרת או הועף ידנית בדיסקורד מסומן כהוסר, עם מי העיף. */
const sys: Actor = { id: "system", source: "SYSTEM" };
const KICKED = "100000000000000051";
const LEFT = "100000000000000052";
const STAYS = "100000000000000053";
const MOD = "100000000000000099";

const alerts: { title?: string; description?: string }[] = [];
const gw = {
  syncMember: vi.fn(async () => ({ notes: [] })),
  dm: vi.fn(async () => true),
  alert: vi.fn(async (m: { title?: string; description?: string }) => { alerts.push(m); }),
  report: vi.fn(async () => {}),
} as unknown as DiscordGateway;
const client = { channels: { fetch: vi.fn(async () => ({ isTextBased: () => true, send: vi.fn(async () => {}) })) } } as unknown as Client;
process.env.ALERT_CHANNEL_ID = "777";

/** שרת מדומה: מי בשרת, ויומן ביקורת עם Kick אחד */
function fakeGuild(inGuild: string[]) {
  const kick = { targetId: KICKED, executorId: MOD, reason: "לא פעיל", createdAt: new Date() };
  return {
    id: "1",
    members: {
      me: { permissions: { has: () => true } },
      fetch: vi.fn(async () => new Map(inGuild.map((id) => [id, {}]))),
    },
    fetchAuditLogs: vi.fn(async () => ({ entries: [kick] })),
  } as unknown as Guild;
}

async function reset() {
  for (const t of ["auditLog", "notificationLog", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  clearMembersCache();
  await reset();
  alerts.length = 0;
  for (const [id, name] of [[KICKED, "Kicked"], [LEFT, "Left"], [STAYS, "Stays"]] as const) {
    await addStaff(sys, { discordId: id, niceName: name, rankKey: "helper" });
  }
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

const status = async (id: string) => (await prisma.staffMember.findUnique({ where: { discordId: id } }))?.status;

describe("staff who are no longer in the server", () => {
  it("kicked in Discord: removed, logged with who kicked and why, management told", async () => {
    await markDeparted(client, fakeGuild([LEFT, STAYS]), KICKED, gw, { live: true });
    expect(await status(KICKED)).toBe("REMOVED");
    const log = await prisma.auditLog.findFirst({ where: { action: "staff.remove", target: KICKED } });
    expect(log).toMatchObject({ actor: MOD, payload: { via: "kicked-in-discord", reason: "לא פעיל", rank: "helper" } });
    expect(alerts[0]!.description).toContain(`<@${MOD}>`);
  });

  it("left by themselves: removed as left-server", async () => {
    await markDeparted(client, fakeGuild([KICKED, STAYS]), LEFT, gw, { live: true });
    expect(await status(LEFT)).toBe("REMOVED");
    const log = await prisma.auditLog.findFirst({ where: { action: "staff.remove", target: LEFT } });
    expect(log).toMatchObject({ actor: "system", payload: { via: "left-server" } });
  });

  it("removed through the bot already: not handled twice", async () => {
    await removeStaff(sys, KICKED);
    expect(await markDeparted(client, fakeGuild([]), KICKED, gw, { live: true })).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: "staff.remove", target: KICKED } })).toBe(1);
  });

  it("startup / sync check: only those missing from the server", async () => {
    const notes = await removeDepartedStaff(client, fakeGuild([STAYS]), gw);
    expect(notes).toHaveLength(2);
    expect(await status(STAYS)).toBe("ACTIVE");
    expect(await status(KICKED)).toBe("REMOVED");
    expect(await status(LEFT)).toBe("REMOVED");
  });

  it("member list did not load (almost everyone missing): nobody is removed", async () => {
    for (let n = 0; n < 6; n++) await addStaff(sys, { discordId: `10000000000000006${n}`, niceName: `X${n}`, rankKey: "helper" });
    await expect(removeDepartedStaff(client, fakeGuild([]), gw)).rejects.toThrow(/לא נמצאו בשרת/);
    expect(await prisma.staffMember.count({ where: { status: "REMOVED" } })).toBe(0);
  });
});

describe("member list fetch", () => {
  it("one request reused; a rate limit is waited out and retried once", async () => {
    clearMembersCache();
    let calls = 0;
    const g = { id: "2", members: { fetch: vi.fn(async () => {
      calls++;
      if (calls === 1) throw new Error("Request with opcode 8 was rate limited. Retry after 0.01 seconds.");
      return new Map([["a", {}]]);
    }) } } as unknown as Guild;
    const [a, b] = await Promise.all([fetchAllMembers(g), fetchAllMembers(g)]);
    expect(a.size).toBe(1);
    expect(b).toBe(a);
    expect(calls).toBe(2);
    await fetchAllMembers(g);
    expect(calls).toBe(2);
  });
});

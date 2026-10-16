import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "discord.js";
import { prisma } from "@ng/db";
import { addStaff, leaveRange, removeStaff, requestLeave, seedRanks, updateSettings, type Actor } from "@ng/core";
import { postLeaveRequest } from "../src/leaveRequests.js";
import { promptChannelDecision } from "../src/events.js";

/** כל מה שמחכה להחלטת הנהלה (בקשת היעדרות, החלטה על חדר) מתייג את רול האחראים שהוגדר. רק אותו. */
const sys: Actor = { id: "system", source: "SYSTEM" };
const ID = "100000000000000080";
const ROLE = "1485705892157591754";
const sent: { content?: string; allowedMentions?: { roles?: string[]; parse?: string[]; users?: string[] } }[] = [];
const client = {
  channels: { fetch: vi.fn(async () => ({ isTextBased: () => true, send: vi.fn(async (m: never) => { sent.push(m); return { id: "m1", channelId: "c1" }; }) })) },
} as unknown as Client;

async function reset() {
  for (const t of ["leaveRequest", "auditLog", "notificationLog", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  sent.length = 0;
  delete process.env.DRY_RUN;
  process.env.ALERT_CHANNEL_ID = "777";
  await updateSettings({ logChannels: { leaveRequests: "lr1" } as never });
  await addStaff(sys, { discordId: ID, niceName: "Ping", rankKey: "helper" });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

const leaveCard = async () => {
  const r = await requestLeave({ id: ID, source: "DISCORD" }, ID, leaveRange(new Date(Date.now() + 86_400_000), new Date(Date.now() + 2 * 86_400_000)), "x");
  await postLeaveRequest(client, await prisma.leaveRequest.findUniqueOrThrow({ where: { id: r.id }, include: { staff: { include: { rank: true } } } }));
};

describe("approval ping", () => {
  it("absence request card tags only the approvals role", async () => {
    await updateSettings({ approvalRoleId: ROLE });
    await leaveCard();
    expect(sent[0]!.content).toBe(`<@&${ROLE}>`);
    expect(sent[0]!.allowedMentions).toEqual({ roles: [ROLE] });
  });

  it("personal room decision tags only the approvals role", async () => {
    await updateSettings({ approvalRoleId: ROLE });
    await removeStaff(sys, ID);
    await promptChannelDecision(client, ID);
    expect(sent[0]!.content).toBe(`<@&${ROLE}>`);
    expect(sent[0]!.allowedMentions).toEqual({ roles: [ROLE] });
  });

  it("no role configured: no tag at all (as before)", async () => {
    await leaveCard();
    expect(sent[0]!.content ?? "").toBe("");
    expect(sent[0]!.allowedMentions).toEqual({ parse: [] });
  });
});

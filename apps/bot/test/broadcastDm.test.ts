import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DiscordAPIError, RESTJSONErrorCodes, type Client } from "discord.js";
import { prisma } from "@ng/db";
import { addStaff, createBroadcast, seedRanks, type Actor } from "@ng/core";
import { sendBroadcastMessage } from "../src/dm.js";
import { sendDueBroadcasts } from "../src/scheduler.js";

const boss: Actor = { id: "100000000000000001", source: "WEB" };
const A = "100000000000000002";

const apiError = (code: number, status = 403) =>
  new DiscordAPIError({ code, message: "x" }, code, status, "POST", "/channels/1/messages", { body: undefined, files: undefined });
const clientWith = (send: (p: unknown) => Promise<unknown>) => ({ users: { fetch: vi.fn(async () => ({ send })) } }) as unknown as Client;
const gw = () => ({ syncMember: vi.fn(), dm: vi.fn(async () => true), alert: vi.fn(async () => {}), report: vi.fn(async () => {}) });

async function oneRecipient(sendAt: Date | null = null, now = new Date()) {
  const r = await createBroadcast(boss, {
    title: "", text: "שלום {שם}", showSender: true, exclude: [], sendAt,
    audience: { allStaff: false, ranks: [], mgmt: false, ids: A, skipOnLeave: false },
  }, { canMgmt: true }, now);
  return { b: r, rec: await prisma.broadcastRecipient.findFirstOrThrow({ where: { broadcastId: r.id } }) };
}
const statusOf = async (id: string) => (await prisma.broadcastRecipient.findUniqueOrThrow({ where: { id } })).status;

async function reset() {
  for (const t of ["broadcast", "pendingAction", "auditLog", "staffMember"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  await addStaff({ id: "system", source: "SYSTEM" }, { discordId: A, niceName: "Avi", rankKey: "helper" });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("DM from the messages page", () => {
  it("sends once with the recipient's name; a second run does nothing", async () => {
    const { rec } = await oneRecipient();
    const send = vi.fn(async (_p: unknown) => ({}));
    await sendBroadcastMessage(clientWith(send), rec.id, { pauseMs: 0 });
    await sendBroadcastMessage(clientWith(send), rec.id, { pauseMs: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    const embed = (send.mock.calls[0]![0] as { embeds: { data: { title?: string; description?: string } }[] }).embeds[0]!.data;
    expect(embed.description).toBe("שלום Avi");
    expect(embed.title).toContain("הודעה מההנהלה");
    expect(await statusOf(rec.id)).toBe("SENT");
  });

  it("blocked DMs are final; a Discord outage is retried by the queue", async () => {
    const { rec } = await oneRecipient();
    await expect(sendBroadcastMessage(clientWith(async () => { throw apiError(0, 503); }), rec.id, { pauseMs: 0 })).rejects.toThrow();
    expect(await statusOf(rec.id)).toBe("PENDING");
    await sendBroadcastMessage(clientWith(async () => { throw apiError(RESTJSONErrorCodes.CannotSendMessagesToThisUser); }), rec.id, { pauseMs: 0 });
    expect(await statusOf(rec.id)).toBe("BLOCKED");
  });

  it("scheduler: a message that is far too late is cancelled and the bot alerts", async () => {
    const t0 = new Date(Date.now() - 2 * 86_400_000);
    await oneRecipient(new Date(+t0 + 60_000), t0);
    const g = gw();
    expect(await sendDueBroadcasts(g)).toBe(0);
    expect(g.alert).toHaveBeenCalledTimes(1);
    expect(await prisma.pendingAction.count({ where: { kind: "broadcast_dm" } })).toBe(0);
  });
});

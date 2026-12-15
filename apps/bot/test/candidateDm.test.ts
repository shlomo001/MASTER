import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DiscordAPIError, RESTJSONErrorCodes, type Client } from "discord.js";
import { prisma } from "@ng/db";
import { candidateBatch, MAX_ATTEMPTS, sendCandidateBatch, type Actor } from "@ng/core";
import { candidatePayload, dmStrict, sendCandidateMessage } from "../src/dm.js";

const boss: Actor = { id: "100000000000000001", source: "WEB" };
const A = "930459989838016592";

const apiError = (code: number, status = 403) =>
  new DiscordAPIError({ code, message: "x" }, code, status, "POST", "/channels/1/messages", { body: undefined, files: undefined });
const clientWith = (send: (p: unknown) => Promise<unknown>) => ({ users: { fetch: vi.fn(async () => ({ send })) } }) as unknown as Client;

async function oneMessage(text = "ברוך הבא") {
  const r = await sendCandidateBatch(boss, { kind: "accepted", text, withImage: true, targets: [{ discordId: A, inServer: true }] });
  return prisma.candidateMessage.findFirstOrThrow({ where: { batchId: r.id } });
}
const statusOf = async (id: string) => (await prisma.candidateMessage.findUniqueOrThrow({ where: { id } })).status;

async function reset() {
  await prisma.candidateBatch.deleteMany();
  await prisma.candidateTemplate.deleteMany();
  await prisma.pendingAction.deleteMany();
  await prisma.auditLog.deleteMany();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("DM to candidates", () => {
  it("blocked DMs are a final 'not delivered'; other errors are thrown so the queue retries", async () => {
    expect(await dmStrict(clientWith(async () => { throw apiError(RESTJSONErrorCodes.CannotSendMessagesToThisUser); }), A, {})).toBe("blocked");
    await expect(dmStrict(clientWith(async () => { throw new Error("socket hang up"); }), A, {})).rejects.toThrow("socket");
    await expect(dmStrict(clientWith(async () => { throw apiError(0, 503); }), A, {})).rejects.toThrow();
    expect(await dmStrict(clientWith(async () => ({})), A, {})).toBe("sent");
  });

  it("the message has the text and the image inside the card", () => {
    const p = candidatePayload({ text: "שלום", image: new Uint8Array([1, 2, 3]), imageType: "image/png" });
    const e = (p.embeds![0] as { data: { description?: string; image?: { url: string } } }).data;
    expect(e.description).toBe("שלום");
    expect(e.image?.url).toBe("attachment://candidate.png");
    expect((p.files as unknown as { name: string }[]).some((f) => f.name === "candidate.png")).toBe(true);
    const textOnly = candidatePayload({ text: "שלום", image: null, imageType: null });
    expect((textOnly.embeds![0] as { data: { image?: unknown } }).data.image).toBeUndefined();
  });

  it("sends once: a second run does nothing", async () => {
    const m = await oneMessage();
    const send = vi.fn(async () => ({}));
    await sendCandidateMessage(clientWith(send), m.id, { pauseMs: 0 });
    await sendCandidateMessage(clientWith(send), m.id, { pauseMs: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await statusOf(m.id)).toBe("SENT");
  });

  it("blocked DM: marked and not retried", async () => {
    const m = await oneMessage();
    await sendCandidateMessage(clientWith(async () => { throw apiError(RESTJSONErrorCodes.CannotSendMessagesToThisUser); }), m.id, { pauseMs: 0 });
    const row = await prisma.candidateMessage.findUniqueOrThrow({ where: { id: m.id } });
    expect(row).toMatchObject({ status: "BLOCKED" });
  });

  it("temporary failure: stays waiting and is retried; gives up after the last attempt", async () => {
    const m = await oneMessage();
    const down = clientWith(async () => { throw new Error("Discord 503"); });
    await expect(sendCandidateMessage(down, m.id, { pauseMs: 0 })).rejects.toThrow("503");
    expect(await statusOf(m.id)).toBe("PENDING");
    await prisma.candidateMessage.update({ where: { id: m.id }, data: { attempts: MAX_ATTEMPTS - 1 } });
    await sendCandidateMessage(down, m.id, { pauseMs: 0 });
    expect(await statusOf(m.id)).toBe("FAILED");
    const b = await candidateBatch((await prisma.candidateMessage.findUniqueOrThrow({ where: { id: m.id } })).batchId);
    expect(b.messages[0]!.error).toContain("503");
  });

  it("a message held by a crashed run is retried later, not dropped", async () => {
    const m = await oneMessage();
    await prisma.candidateMessage.update({ where: { id: m.id }, data: { sendingUntil: new Date(Date.now() + 60_000) } });
    await expect(sendCandidateMessage(clientWith(async () => ({})), m.id, { pauseMs: 0 })).rejects.toThrow("ננסה שוב");
    expect(await statusOf(m.id)).toBe("PENDING");
  });
});

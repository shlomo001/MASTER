import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addToBlacklist, candidateBatch, candidateTemplate, claimCandidateMessage, finishCandidateMessage, parseCandidateIds,
  saveCandidateImage, saveCandidateText, sendCandidateBatch, type Actor,
} from "../src/index.js";

const boss: Actor = { id: "100000000000000001", source: "WEB" };
const A = "930459989838016592";
const B = "1276276799529291798";
const C = "1491783453841293504";

async function reset() {
  await prisma.candidateBatch.deleteMany();
  await prisma.candidateTemplate.deleteMany();
  await prisma.pendingAction.deleteMany();
  await prisma.blacklist.deleteMany();
  await prisma.auditLog.deleteMany();
}
beforeEach(reset);
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("candidate messages", () => {
  it("reads IDs from a pasted list in any format, without duplicates", () => {
    expect(parseCandidateIds(`1. ${A}\n${B}\n\n  ${C}\n${A}`)).toEqual([A, B, C]);
    expect(parseCandidateIds(`<@${A}>, ${B}; 12345`)).toEqual([A, B]);
    expect(parseCandidateIds("123456789012345678901")).toEqual([]); // 21 ספרות: לא מזהה
    expect(parseCandidateIds("")).toEqual([]);
  });

  it("the 'accepted' template starts with the default text and image, and can be changed", async () => {
    const t = await candidateTemplate("accepted");
    expect(t.text).toContain("ברוך הבא לצוות של New Gamers");
    expect(t.image?.length).toBeGreaterThan(1000);
    expect((await candidateTemplate("training")).text).toBe("");
    await saveCandidateText(boss, "accepted", "שלום");
    await saveCandidateImage(boss, "accepted", null);
    const after = await candidateTemplate("accepted");
    expect(after).toMatchObject({ text: "שלום", image: null });
    await expect(saveCandidateImage(boss, "accepted", { bytes: new Uint8Array([1]), type: "text/html" })).rejects.toThrow("PNG");
    await expect(saveCandidateImage(boss, "accepted", { bytes: new Uint8Array(6 * 1024 * 1024), type: "image/png" })).rejects.toThrow("גדולה");
  });

  it("a batch skips who is not in the server or blacklisted, and queues the rest", async () => {
    await addToBlacklist({ id: "system", source: "SYSTEM" }, C, "x", null);
    const r = await sendCandidateBatch(boss, {
      kind: "accepted", text: "היי", withImage: true,
      targets: [{ discordId: A, inServer: true }, { discordId: B, inServer: false }, { discordId: C, inServer: true }],
    });
    expect(r.queued).toBe(1);
    expect(r.skipped.map((s) => s.discordId).sort()).toEqual([B, C].sort());
    expect(await prisma.pendingAction.count({ where: { kind: "candidate_dm" } })).toBe(1);
    const b = await candidateBatch(r.id);
    expect(b.hasImage).toBe(true);
    expect(b.messages.find((m) => m.discordId === A)?.status).toBe("PENDING");
    expect(await prisma.auditLog.count({ where: { action: "candidates.send" } })).toBe(1);
  });

  it("nothing to send, too many people or too long text are refused", async () => {
    await saveCandidateImage(boss, "training", null);
    await expect(sendCandidateBatch(boss, { kind: "training", text: " ", withImage: true, targets: [{ discordId: A, inServer: true }] })).rejects.toThrow("אין מה לשלוח");
    await expect(sendCandidateBatch(boss, { kind: "accepted", text: "x", withImage: false, targets: [] })).rejects.toThrow();
    const many = Array.from({ length: 101 }, (_, i) => ({ discordId: String(100000000000000000n + BigInt(i)), inServer: true }));
    await expect(sendCandidateBatch(boss, { kind: "accepted", text: "x", withImage: false, targets: many })).rejects.toThrow("100");
    await expect(sendCandidateBatch(boss, { kind: "accepted", text: "x".repeat(4001), withImage: false, targets: [{ discordId: A, inServer: true }] })).rejects.toThrow("ארוך");
  });

  it("a message is claimed once: never sent twice, and free again after a failure", async () => {
    const r = await sendCandidateBatch(boss, { kind: "accepted", text: "היי", withImage: false, targets: [{ discordId: A, inServer: true }] });
    const id = (await candidateBatch(r.id)).messages[0]!;
    const msg = await prisma.candidateMessage.findFirstOrThrow({ where: { discordId: id.discordId } });
    const now = new Date();
    const first = await claimCandidateMessage(msg.id, now);
    expect(first?.batch.text).toBe("היי");
    expect(await claimCandidateMessage(msg.id, now)).toBeNull();
    await finishCandidateMessage(msg.id, "PENDING", "Discord 503");
    expect((await claimCandidateMessage(msg.id, now))?.attempts).toBe(2);
    await finishCandidateMessage(msg.id, "SENT");
    expect(await claimCandidateMessage(msg.id, new Date(+now + 3_600_000))).toBeNull();
  });
});

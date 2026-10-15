import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client, Guild } from "discord.js";
import { prisma } from "@ng/db";
import { addStaff, audit, leaveRange, removeStaff, requestLeave, seedRanks, updateSettings, type Actor } from "@ng/core";
import { applyChannelDecision, promptChannelDecision, roomAfterRemoval } from "../src/events.js";
import { relayOnce } from "../src/auditRelay.js";
import { initErrorReporting, reportError } from "../src/errors.js";
import { postLeaveRequest, refreshRequestMessage } from "../src/leaveRequests.js";
import { ensureLogChannels } from "../src/logChannels.js";

/**
 * מצב Dry-Run (לפני מעבר לשרת חדש): הבוט לא משנה כלום בדיסקורד.
 * לא מוחק ולא מזיז חדרים, לא שולח הודעות לערוצים, לא יוצר ערוצים. רק כותב ללוג מה היה עושה.
 */
const sys: Actor = { id: "system", source: "SYSTEM" };
const ID = "100000000000000060";

/** כל פעולת כתיבה בדיסקורד נרשמת כאן. במצב Dry-Run הרשימה חייבת להישאר ריקה */
const writes: string[] = [];
const w = (name: string) => vi.fn(async () => { writes.push(name); return { id: "new", channelId: "c" }; });
const channel = {
  isTextBased: () => true, send: w("send"), delete: w("delete"), setParent: w("setParent"),
  messages: { fetch: async () => ({ edit: w("edit") }) },
};
const client = { isReady: () => true, channels: { fetch: async () => channel } } as unknown as Client;
const guild = {
  id: "g", channels: { fetch: async () => null, create: w("channels.create") },
  roles: { everyone: { id: "g" } }, members: { me: { id: "bot" } },
} as unknown as Guild;
const roomGuild = { channels: { fetch: async () => channel } } as unknown as Guild;

async function reset() {
  for (const t of ["leaveRequest", "auditLog", "notificationLog", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  writes.length = 0;
  process.env.DRY_RUN = "true";
  process.env.ALERT_CHANNEL_ID = "777";
  await updateSettings({ archiveCategoryId: "arch", logChannels: { errors: "e1", warnings: "w1", leaveRequests: "lr1" } as never });
  await addStaff(sys, { discordId: ID, niceName: "Dry", rankKey: "helper" });
  await prisma.staffMember.update({ where: { discordId: ID }, data: { personalChannelId: "555" } });
});
afterAll(async () => { delete process.env.DRY_RUN; await reset(); await prisma.$disconnect(); });

describe("dry run changes nothing in Discord", () => {
  it("personal room: not deleted, not archived, no question or notice sent", async () => {
    await removeStaff(sys, ID);
    expect(await applyChannelDecision(roomGuild, ID, "delete", sys)).toContain("dry-run");
    expect(await applyChannelDecision(roomGuild, ID, "archive", sys)).toContain("dry-run");
    await roomAfterRemoval(client, roomGuild, ID, sys, true);
    await promptChannelDecision(client, ID);
    expect(writes).toEqual([]);
    expect((await prisma.staffMember.findUnique({ where: { discordId: ID } }))?.personalChannelId).toBe("555");
  });

  it("log channels and the errors channel: nothing posted, and the dry-run logs are not posted later", async () => {
    await audit(sys, "warn.give", ID);
    initErrorReporting(client);
    await relayOnce(client);
    await reportError("בדיקה", new Error("x"));
    expect(writes).toEqual([]);
    expect(await prisma.auditLog.count({ where: { postedAt: null } })).toBe(0);
  });

  it("absence request cards: not posted, not edited", async () => {
    const r = await requestLeave({ id: ID, source: "DISCORD" }, ID, leaveRange(new Date(Date.now() + 86_400_000), new Date(Date.now() + 2 * 86_400_000)), "x");
    const full = await prisma.leaveRequest.findUniqueOrThrow({ where: { id: r.id }, include: { staff: { include: { rank: true } } } });
    expect(await postLeaveRequest(client, full)).toBe(false);
    await refreshRequestMessage(client, { ...full, channelId: "c", messageId: "m" });
    expect(writes).toEqual([]);
  });

  it("log channels are not created", async () => {
    await updateSettings({ logChannels: {} as never });
    const r = await ensureLogChannels(guild);
    expect(r.created).toEqual([]);
    expect(writes).toEqual([]);
  });
});

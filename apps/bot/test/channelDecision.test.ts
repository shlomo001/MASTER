import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Guild } from "discord.js";
import { prisma } from "@ng/db";
import { addStaff, removeStaff, seedRanks, type Actor } from "@ng/core";
import { applyChannelDecision } from "../src/events.js";

/** החדר האישי נמחק או עובר לארכיון רק אחרי הסרה מהצוות, גם כשההחלטה מגיעה מהאתר דרך התור. */
const sys: Actor = { id: "system", source: "SYSTEM" };
const ID = "100000000000000042";
const del = vi.fn(async () => {});
const guild = { channels: { fetch: vi.fn(async () => ({ delete: del })) } } as unknown as Guild;

async function reset() {
  for (const t of ["auditLog", "notificationLog", "staffMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
  await seedRanks();
}
beforeEach(async () => {
  await reset();
  del.mockClear();
  await addStaff(sys, { discordId: ID, niceName: "Room", rankKey: "helper" });
  await prisma.staffMember.update({ where: { discordId: ID }, data: { personalChannelId: "555" } });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe("personal room decision", () => {
  it("an active staff member's room is never deleted", async () => {
    await expect(applyChannelDecision(guild, ID, "delete", sys)).rejects.toThrow("כבר הוסר");
    expect(del).not.toHaveBeenCalled();
  });

  it("after removal the room is deleted", async () => {
    await removeStaff(sys, ID);
    expect(await applyChannelDecision(guild, ID, "delete", sys)).toBe("החדר נמחק.");
    expect(del).toHaveBeenCalledOnce();
  });
});

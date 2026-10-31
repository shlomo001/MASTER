import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { enqueue } from "@ng/core";
import { processOnce, type Handlers } from "../src/pendingActions.js";

beforeEach(async () => { await prisma.pendingAction.deleteMany(); });
afterAll(async () => { await prisma.pendingAction.deleteMany(); await prisma.$disconnect(); });

const handlers = (over: Partial<Handlers> = {}): Handlers => ({
  sync_member: vi.fn(async () => {}), dm: vi.fn(async () => {}), alert: vi.fn(async () => {}), report: vi.fn(async () => {}),
  expel_member: vi.fn(async () => {}), channel_decision: vi.fn(async () => {}), post_leave_request: vi.fn(async () => {}),
  refresh_leave_request: vi.fn(async () => {}), import_message: vi.fn(async () => {}), sync_mgmt: vi.fn(async () => {}),
  ...over,
});

describe("bot executes the website's queue", () => {
  it("runs each action with its payload, in order, once", async () => {
    await enqueue("sync_member", { discordId: "u1" });
    await enqueue("dm", { discordId: "u1", message: "hi" });
    const h = handlers();
    await processOnce(h, vi.fn());
    expect(h.sync_member).toHaveBeenCalledWith({ discordId: "u1" });
    expect(h.dm).toHaveBeenCalledWith({ discordId: "u1", message: "hi" });
    await processOnce(h, vi.fn());
    expect(h.sync_member).toHaveBeenCalledTimes(1);
    expect(await prisma.pendingAction.count({ where: { done: true } })).toBe(2);
  });

  it("a failing action is retried, and reported once it gives up (after 5)", async () => {
    await enqueue("alert", { message: "x" });
    const h = handlers({ alert: vi.fn(async () => { throw new Error("Missing Access"); }) });
    const report = vi.fn();
    for (let k = 0; k < 7; k++) await processOnce(h, report);
    expect(h.alert).toHaveBeenCalledTimes(5);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]![0]).toContain("alert");
    expect(await prisma.pendingAction.findFirst()).toMatchObject({ attempts: 5, done: false, lastError: "Missing Access" });
  });

  it("one failure doesn't block the next actions", async () => {
    await enqueue("alert", { message: "bad" });
    await enqueue("report", { message: "good" });
    const h = handlers({ alert: vi.fn(async () => { throw new Error("x"); }) });
    await processOnce(h, vi.fn());
    expect(h.report).toHaveBeenCalledWith({ message: "good" });
  });
});

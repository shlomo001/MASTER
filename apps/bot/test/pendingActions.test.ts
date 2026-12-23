import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@ng/db";
import { backoffMs, claimPending, enqueue, MAX_ATTEMPTS, retryPending } from "@ng/core";
import { processOnce, type Handlers } from "../src/pendingActions.js";

beforeEach(async () => { await prisma.pendingAction.deleteMany(); });
afterAll(async () => { await prisma.pendingAction.deleteMany(); await prisma.$disconnect(); });

const handlers = (over: Partial<Handlers> = {}): Handlers => ({
  sync_member: vi.fn(async () => {}), dm: vi.fn(async () => {}), alert: vi.fn(async () => {}), report: vi.fn(async () => {}),
  expel_member: vi.fn(async () => {}), channel_decision: vi.fn(async () => {}), post_leave_request: vi.fn(async () => {}),
  refresh_leave_request: vi.fn(async () => {}), import_message: vi.fn(async () => {}), sync_mgmt: vi.fn(async () => {}), register_commands: vi.fn(async () => {}),
  talk_board: vi.fn(async () => {}), candidate_dm: vi.fn(async () => {}), broadcast_dm: vi.fn(async () => {}), talk_room: vi.fn(async () => {}),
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

  it("a failing action waits longer each time, and is reported once it gives up", async () => {
    await enqueue("alert", { message: "x" });
    const h = handlers({ alert: vi.fn(async () => { throw new Error("Missing Access"); }) });
    const report = vi.fn();
    let t = Date.now();
    await processOnce(h, report, new Date(t));
    expect(h.alert).toHaveBeenCalledTimes(1);
    // מיד אחרי: עדיין ממתינה להשהיה
    await processOnce(h, report, new Date(t + 1000));
    expect(h.alert).toHaveBeenCalledTimes(1);
    for (let k = 1; k < MAX_ATTEMPTS + 2; k++) {
      t += backoffMs(k) + 1;
      await processOnce(h, report, new Date(t));
    }
    expect(h.alert).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]![0]).toContain("alert");
    expect(await prisma.pendingAction.findFirst()).toMatchObject({ attempts: MAX_ATTEMPTS, done: false, lastError: "Missing Access" });
  });

  it("a Discord outage of 5 minutes loses nothing", async () => {
    await enqueue("dm", { discordId: "u1", message: "hi" });
    let down = true;
    const h = handlers({ dm: vi.fn(async () => { if (down) throw new Error("Discord 503"); }) });
    const report = vi.fn();
    const start = Date.now();
    for (let s = 0; s < 300; s += 3) await processOnce(h, report, new Date(start + s * 1000));
    down = false;
    for (let s = 300; s < 1000; s += 30) await processOnce(h, report, new Date(start + s * 1000));
    expect(await prisma.pendingAction.findFirst()).toMatchObject({ done: true });
    expect(report).not.toHaveBeenCalled();
  });

  it("two workers never take the same action, and a crashed worker's action comes back", async () => {
    for (let i = 0; i < 10; i++) await enqueue("alert", { message: `m${i}` });
    // שנייה קדימה: המסד שומר את nextAttemptAt (ברירת מחדל now()) מעוגל לאלפית, ולפעמים זה עיגול כלפי מעלה,
    // אחרי השעה שנלקחה כאן. בלי המרווח, הפעולה האחרונה עוד "לא בזמן" והבדיקה מקבלת 9 במקום 10
    const now = new Date(Date.now() + 1_000);
    const [a, b] = await Promise.all([claimPending(10, MAX_ATTEMPTS, now), claimPending(10, MAX_ATTEMPTS, now)]);
    const ids = [...a, ...b].map((r) => r.id);
    expect(ids).toHaveLength(10);
    expect(new Set(ids).size).toBe(10);
    expect(await claimPending(10, MAX_ATTEMPTS, now)).toHaveLength(0);
    expect(await claimPending(10, MAX_ATTEMPTS, new Date(+now + 121_000))).toHaveLength(10);
  });

  it("an action that waited too long is not run, and is reported", async () => {
    const row = await enqueue("dm", { discordId: "u1", message: "old" });
    await prisma.pendingAction.update({ where: { id: row.id }, data: { createdAt: new Date(Date.now() - 8 * 86_400_000) } });
    const h = handlers();
    const report = vi.fn();
    await processOnce(h, report);
    expect(h.dm).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledTimes(1);
    expect(await prisma.pendingAction.findFirst()).toMatchObject({ attempts: MAX_ATTEMPTS, done: false });
  });

  it("a malformed payload never reaches Discord", async () => {
    await enqueue("dm", { message: "no discord id" });
    const h = handlers();
    await processOnce(h, vi.fn());
    expect(h.dm).not.toHaveBeenCalled();
    expect((await prisma.pendingAction.findFirst())!.attempts).toBe(1);
  });

  it("retry brings a failed action back", async () => {
    const row = await enqueue("alert", { message: "x" });
    await prisma.pendingAction.update({ where: { id: row.id }, data: { attempts: MAX_ATTEMPTS } });
    const h = handlers();
    await processOnce(h, vi.fn());
    expect(h.alert).not.toHaveBeenCalled();
    expect(await retryPending(row.id)).toBe(true);
    await processOnce(h, vi.fn());
    expect(h.alert).toHaveBeenCalledTimes(1);
    expect(await retryPending("no-such-id")).toBe(false);
  });

  it("one failure doesn't block the next actions", async () => {
    await enqueue("alert", { message: "bad" });
    await enqueue("report", { message: "good" });
    const h = handlers({ alert: vi.fn(async () => { throw new Error("x"); }) });
    await processOnce(h, vi.fn());
    expect(h.report).toHaveBeenCalledWith({ message: "good" });
  });
});

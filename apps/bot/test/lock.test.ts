import { describe, expect, it } from "vitest";
import { KeyedLock, SelfChanges } from "../src/lock.js";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("KeyedLock", () => {
  it("runs calls for the same key one after another", async () => {
    const lock = new KeyedLock();
    let channels = 0;
    const log: string[] = [];
    // מדמה syncMember: בודק אם יש חדר, ואם אין פותח (עם השהיה של רשת)
    const sync = (who: string) => lock.run("u1", async () => {
      log.push(`${who}:start`);
      const has = channels > 0;
      await tick(20);
      if (!has) channels++;
      log.push(`${who}:end`);
    });
    await Promise.all([sync("command"), sync("event")]);
    expect(channels).toBe(1);
    expect(log).toEqual(["command:start", "command:end", "event:start", "event:end"]);
  });

  it("does not block different keys", async () => {
    const lock = new KeyedLock();
    const order: string[] = [];
    await Promise.all([
      lock.run("a", async () => { await tick(30); order.push("a"); }),
      lock.run("b", async () => { order.push("b"); }),
    ]);
    expect(order).toEqual(["b", "a"]);
  });

  it("keeps going after a failure", async () => {
    const lock = new KeyedLock();
    await expect(lock.run("k", async () => { throw new Error("x"); })).rejects.toThrow("x");
    await expect(lock.run("k", async () => 5)).resolves.toBe(5);
  });
});

describe("SelfChanges", () => {
  it("is recent inside the window only", () => {
    let now = 1000;
    const s = new SelfChanges(10_000, () => now);
    expect(s.isRecent("u")).toBe(false);
    s.mark("u");
    now += 9_000;
    expect(s.isRecent("u")).toBe(true);
    now += 2_000;
    expect(s.isRecent("u")).toBe(false);
  });
});

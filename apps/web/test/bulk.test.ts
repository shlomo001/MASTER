import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api";
import { runBulk } from "../src/lib/bulk";

const people = ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase() }));
const noSleep = async () => undefined;

describe("runBulk", () => {
  it("על מגבלת קצב מחכה וממשיך מאותו אדם, בלי לדלג על אף אחד", async () => {
    const sent: string[] = [];
    let limited = 0;
    const waits: number[] = [];
    const r = await runBulk(people, async (id) => {
      if (id === "c" && limited < 2) { limited++; throw new ApiError("יותר מדי בקשות", 429, false, 7); }
      sent.push(id);
    }, { sleep: noSleep, onWait: (s, done) => waits.push(s, done) });
    expect(sent).toEqual(["a", "b", "c", "d"]);
    expect(r).toEqual({ done: 4, failed: [] });
    expect(waits).toEqual([7, 2, 7, 2]);
  });

  it("בלי Retry-After מחכה ברירת מחדל, ועם ערך ענק מוגבל לתקרה", async () => {
    const slept: number[] = [];
    let n = 0;
    await runBulk(people.slice(0, 1), async () => {
      n++;
      if (n === 1) throw new ApiError("x", 429);
      if (n === 2) throw new ApiError("x", 429, false, 9999);
    }, { sleep: async (ms) => { slept.push(ms); } });
    expect(slept).toEqual([10_000, 120_000]);
  });

  it("שגיאה רגילה נרשמת כנכשל, בלי ניסיון נוסף, וממשיכים לבא", async () => {
    const calls: string[] = [];
    const r = await runBulk(people, async (id) => {
      calls.push(id);
      if (id === "b") throw new ApiError("דרגה גבוהה ממך", 403);
      if (id === "c") throw new ApiError("שגיאת שרת", 500);
    }, { sleep: noSleep });
    expect(calls).toEqual(["a", "b", "c", "d"]);
    expect(r).toEqual({ done: 2, failed: ["B: דרגה גבוהה ממך", "C: שגיאת שרת"] });
  });

  it("לא נתקע לנצח: אחרי maxWaits המתנות על אותו אדם מוותר עליו", async () => {
    let calls = 0;
    const r = await runBulk(people.slice(0, 1), async () => { calls++; throw new ApiError("עומס", 429, false, 1); }, { sleep: noSleep, maxWaits: 3 });
    expect(calls).toBe(4);
    expect(r.failed).toEqual(["A: עומס"]);
  });
});

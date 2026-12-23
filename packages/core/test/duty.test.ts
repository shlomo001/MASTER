import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import {
  addDutySlot, addDutyWeeks, dutyBoard, dutyDates, dutyPool, dutyReminderText, dutyScore, dutySizes, dutyStats, ensureDutyCycles, markDutySlot,
  moveDutySlot, nextDutySunday, planDuty, removeDutySlot, reshuffleDutyCycle, saveDutyConfig, sendDueDutyReminders, updateSettings,
  DUTY_DEFAULT_TEXT, routeAudit, type Actor, type DutyHistory,
} from "../src/index.js";

const owner: Actor = { id: "100000000000000001", source: "WEB" };
/** מחולל אקראי קבוע, כדי שהבדיקות יחזרו על עצמן */
function seeded(seed: number) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2 ** 31; return s / 2 ** 31; };
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => `2000000000000000${String(i).padStart(2, "0")}`);
const sorted = (g: string[]) => [...g].sort().join(",");

// שבת 26.12.2026 בערב (ישראל), ראשון 27.12 ב-09:00 וב-10:30
const SAT = new Date("2026-12-26T18:00:00Z");
const SUN_0900 = new Date("2026-12-27T07:00:00Z");
const SUN_1030 = new Date("2026-12-27T08:30:00Z");
const DEC27 = new Date("2026-12-26T22:00:00Z"); // ראשון 00:00 בישראל

describe("duty: dates", () => {
  it("weeks start on Sunday 00:00 Israel time, also across daylight saving", () => {
    expect(nextDutySunday(SAT)).toEqual(DEC27);
    expect(nextDutySunday(SUN_1030)).toEqual(DEC27);
    expect(addDutyWeeks(DEC27, 1)).toEqual(new Date("2027-01-02T22:00:00Z"));
    // שעון קיץ מתחיל ב-26.3.2027: ראשון 28.3 00:00 הוא 21:00 UTC
    expect(addDutyWeeks(new Date("2027-03-20T22:00:00Z"), 1)).toEqual(new Date("2027-03-27T21:00:00Z"));
    expect(dutyDates(DEC27)).toBe("27.12 עד 2.1");
    expect(dutyDates(DEC27, 4)).toBe("27.12 עד 23.1");
  });
});

describe("duty: shuffle", () => {
  it("sizes: up to 3, as even as possible, never more than 12 seats", () => {
    expect(dutySizes(11, 4)).toEqual([3, 3, 3, 2]);
    expect(dutySizes(10, 4)).toEqual([3, 3, 2, 2]);
    expect(dutySizes(12, 4)).toEqual([3, 3, 3, 3]);
    expect(dutySizes(15, 4)).toEqual([3, 3, 3, 3]);
  });

  it("11 people: 3, 3, 3, 2 and everyone exactly once", () => {
    const pool = ids(11);
    const groups = planDuty(pool, 4, null, { rand: seeded(1) });
    expect(groups.map((g) => g.length).sort()).toEqual([2, 3, 3, 3]);
    expect(groups.flat().sort()).toEqual([...pool].sort());
  });

  it("1,000 cycles in a row: never the same group as last cycle, never two weeks in a row", () => {
    const pool = ids(11);
    const rand = seeded(7);
    let prev: DutyHistory | null = null;
    let pairsRepeated = 0;
    for (let i = 0; i < 1000; i++) {
      const groups = planDuty(pool, 4, prev, { rand });
      if (prev) {
        for (const g of groups) expect(prev.groups.map(sorted)).not.toContain(sorted(g));
        expect(groups[0]!.filter((id) => prev!.lastWeek.includes(id))).toEqual([]);
        pairsRepeated += dutyScore(groups, prev) >= 10 ? 1 : 0;
      }
      prev = { groups, lastWeek: groups[groups.length - 1]! };
    }
    // רוב הסבבים בלי אף זוג שחוזר
    expect(pairsRepeated).toBeLessThan(100);
  });

  it("a bigger pool: whoever sat out last time gets in first", () => {
    const pool = ids(14);
    const out = pool.slice(12);
    const groups = planDuty(pool, 4, null, { rand: seeded(3), out });
    expect(groups.flat()).toHaveLength(12);
    for (const id of out) expect(groups.flat()).toContain(id);
  });
});

// ---------- עם המסד ----------

const ROLE = { boss: "900000000000000030", cm: "900000000000000020", mod: "900000000000000010" };
const M = ids(13);
const members = [
  ...M.slice(0, 2).map((id) => ({ discordId: id, name: `Boss ${id.slice(-2)}`, topRoleId: ROLE.boss, topRoleName: "מנהל ראשי", topRolePosition: 30 })),
  ...M.slice(2, 5).map((id) => ({ discordId: id, name: `CM ${id.slice(-2)}`, topRoleId: ROLE.cm, topRoleName: "מנהל קהילה", topRolePosition: 20 })),
  ...M.slice(5, 13).map((id) => ({ discordId: id, name: `Mod ${id.slice(-2)}`, topRoleId: ROLE.mod, topRoleName: "מודרטור", topRolePosition: 10 })),
];
const pooled = M.slice(2, 13); // 11: מנהל קהילה ומטה

async function reset() {
  for (const t of ["dutyCycle", "dutyConfig", "broadcast", "pendingAction", "auditLog", "mgmtMember", "setting"] as const) {
    await (prisma[t] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
  }
}
beforeEach(async () => {
  await reset();
  await prisma.mgmtMember.createMany({ data: members });
  await updateSettings({ mgmt: { adminRoleId: ROLE.cm, ignoredRoleIds: [], excludedRoleIds: [] } });
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

const cycleWeeks = async () => (await dutyBoard(SAT)).current!.weeks;

describe("duty: pool", () => {
  it("community manager and below by default; above only when added by hand", async () => {
    let p = await dutyPool();
    expect(p.people.filter((x) => x.inPool).map((x) => x.discordId).sort()).toEqual([...pooled].sort());
    expect(p.roles.map((r) => [r.name, r.on])).toEqual([["מנהל ראשי", false], ["מנהל קהילה", true], ["מודרטור", true]]);
    expect(p.defaultCeiling).toBe("מנהל קהילה");

    await saveDutyConfig(owner, { roleIds: null, includeIds: [M[0]!], excludeIds: [M[12]!], reminderText: "" });
    p = await dutyPool();
    const inPool = p.people.filter((x) => x.inPool).map((x) => x.discordId);
    expect(inPool).toContain(M[0]);
    expect(inPool).not.toContain(M[12]);
    expect(p.people.find((x) => x.discordId === M[1])!.why).toBe("מעל התקרה");
  });
});

describe("duty: cycles", () => {
  it("the first cycle starts on the coming Sunday, with 4 weeks of 3, 3, 3, 2", async () => {
    const c = await ensureDutyCycles(SAT, { rand: seeded(2) });
    expect(c!.startsAt).toEqual(DEC27);
    expect(await ensureDutyCycles(SAT)).toBeNull();
    const weeks = await cycleWeeks();
    expect(weeks.map((w) => w.state)).toEqual(["upcoming", "upcoming", "upcoming", "upcoming"]);
    expect(weeks.map((w) => w.slots.length).sort()).toEqual([2, 3, 3, 3]);
    expect(weeks.flatMap((w) => w.slots.map((s) => s.discordId)).sort()).toEqual([...pooled].sort());
  });

  it("the next cycle is ready at the start of week 4, and is shown as next", async () => {
    await ensureDutyCycles(SAT, { rand: seeded(2) });
    const week3 = new Date(+addDutyWeeks(DEC27, 2) + 3600_000 * 30);
    expect(await ensureDutyCycles(week3)).toBeNull();
    const week4 = new Date(+addDutyWeeks(DEC27, 3) + 3600_000 * 30);
    const next = await ensureDutyCycles(week4, { rand: seeded(5) });
    expect(next!.startsAt).toEqual(addDutyWeeks(DEC27, 4));
    expect(await ensureDutyCycles(week4)).toBeNull();
    const b = await dutyBoard(week4);
    expect(b.current!.weeks.map((w) => w.state)).toEqual(["past", "past", "past", "current"]);
    expect(b.next!.number).toBe(next!.number);
    // שבוע 4 של הסבב הנוכחי ושבוע 1 של הבא: בלי אף אחד משותף
    const last = b.current!.weeks[3]!.slots.map((s) => s.discordId);
    expect(b.next!.weeks[0]!.slots.filter((s) => last.includes(s.discordId))).toEqual([]);
    // אחרי שהבא התחיל: הקודם בהיסטוריה
    const later = await dutyBoard(new Date(+addDutyWeeks(DEC27, 4) + 3600_000 * 30));
    expect(later.current!.number).toBe(next!.number);
    expect(later.history.map((h) => h.dates)).toEqual(["27.12 עד 23.1"]);
  });

  it("bot down for weeks: the next cycle starts this week, not in the past", async () => {
    await ensureDutyCycles(SAT, { rand: seeded(2) });
    const muchLater = new Date(+addDutyWeeks(DEC27, 9) + 3600_000 * 30);
    const c = await ensureDutyCycles(muchLater);
    expect(c!.startsAt).toEqual(addDutyWeeks(DEC27, 9));
  });
});

describe("duty: manual changes", () => {
  it("move, add (also above community manager or a free name), up to 4, and remove", async () => {
    await ensureDutyCycles(SAT, { rand: seeded(2) });
    let weeks = await cycleWeeks();
    const small = weeks.find((w) => w.slots.length === 2)!;
    const full = weeks.find((w) => w.slots.length === 3)!;

    await addDutySlot(owner, small.id, { discordId: M[0]! }, SAT); // מעל מנהל קהילה
    await addDutySlot(owner, full.id, { name: "אורח" }, SAT); // 4
    await expect(addDutySlot(owner, full.id, { name: "עוד אחד" }, SAT)).rejects.toThrow("עד 4");
    await expect(addDutySlot(owner, small.id, { discordId: M[0]! }, SAT)).rejects.toThrow("כבר בתורנות");
    await expect(addDutySlot(owner, small.id, { discordId: "300000000000000000" }, SAT)).rejects.toThrow("לא חבר הנהלה");

    weeks = await cycleWeeks();
    const mover = weeks.find((w) => w.id === full.id)!.slots[0]!;
    await expect(moveDutySlot(owner, mover.id, weeks.find((w) => w.id === full.id)!.id, SAT)).resolves.toBeUndefined();
    const other = weeks.find((w) => w.id !== full.id && w.slots.length === 3)!;
    await moveDutySlot(owner, mover.id, other.id, SAT);
    weeks = await cycleWeeks();
    expect(weeks.find((w) => w.id === other.id)!.slots.map((s) => s.id)).toContain(mover.id);
    expect(weeks.find((w) => w.id === other.id)!.slots.find((s) => s.id === mover.id)!.manual).toBe(true);
    // ההוא מלא עכשיו (4): אי אפשר להעביר אליו עוד
    const another = weeks.find((w) => w.id === full.id)!.slots[0]!;
    await expect(moveDutySlot(owner, another.id, other.id, SAT)).rejects.toThrow("עד 4");

    await removeDutySlot(owner, mover.id, SAT);
    weeks = await cycleWeeks();
    expect(weeks.flatMap((w) => w.slots.map((s) => s.id))).not.toContain(mover.id);
  });

  it("an ended week is locked, except for marking done or not", async () => {
    await ensureDutyCycles(SAT, { rand: seeded(2) });
    const w = (await cycleWeeks())[0]!;
    const slot = w.slots[0]!;
    await expect(markDutySlot(owner, slot.id, "DONE", "", SAT)).rejects.toThrow("עוד לא התחיל");
    const after = new Date(+addDutyWeeks(DEC27, 1) + 3600_000);
    await expect(addDutySlot(owner, w.id, { name: "מאוחר" }, after)).rejects.toThrow("הסתיים");
    await expect(removeDutySlot(owner, slot.id, after)).rejects.toThrow("הסתיים");
    await markDutySlot(owner, slot.id, "DONE", "איוונט טריוויה", after);
    await markDutySlot(owner, w.slots[1]!.id, "MISSED", "", after);
    const stats = await dutyStats(after);
    expect(stats.find((s) => s.discordId === slot.discordId)).toMatchObject({ total: 1, done: 1, missed: 0 });
    expect(stats.find((s) => s.discordId === w.slots[1]!.discordId)).toMatchObject({ total: 1, done: 0, missed: 1 });
    const marked = (await dutyBoard(after)).current!.weeks[0]!.slots.find((s) => s.id === slot.id)!;
    expect(marked).toMatchObject({ status: "DONE", note: "איוונט טריוויה", markedBy: owner.id });
  });

  it("reshuffle: only weeks that did not start, and whoever already served stays out", async () => {
    await ensureDutyCycles(SAT, { rand: seeded(2) });
    const during = new Date(+DEC27 + 3600_000 * 30); // שני של השבוע הראשון
    const before = await cycleWeeks();
    const served = before[0]!.slots.map((s) => s.discordId);
    const res = await reshuffleDutyCycle(owner, (await dutyBoard(during)).current!.id, during, { rand: seeded(9) });
    expect(res.weeks).toBe(3);
    const after = (await dutyBoard(during)).current!.weeks;
    expect(after[0]!.slots.map((s) => s.id)).toEqual(before[0]!.slots.map((s) => s.id));
    const rest = after.slice(1).flatMap((w) => w.slots.map((s) => s.discordId));
    expect(rest.filter((id) => served.includes(id))).toEqual([]);
    expect(rest.sort()).toEqual(pooled.filter((id) => !served.includes(id)).sort());
  });
});

describe("duty: Sunday reminder", () => {
  it("Sunday from 10:00, once, a DM to each one in the week, free names skipped", async () => {
    await ensureDutyCycles(SAT, { rand: seeded(2) });
    const w = (await cycleWeeks())[0]!;
    await addDutySlot(owner, w.id, { name: "אורח" }, SAT);
    expect(await sendDueDutyReminders(SUN_0900)).toEqual([]);
    const [res] = await sendDueDutyReminders(SUN_1030);
    expect(res).toMatchObject({ week: 1, sent: w.slots.length, skipped: ["אורח"] });
    expect(await sendDueDutyReminders(new Date(+SUN_1030 + 600_000))).toEqual([]);
    const b = await prisma.broadcast.findFirstOrThrow({ include: { recipients: true } });
    expect(b.recipients.map((r) => r.discordId).sort()).toEqual(w.slots.map((s) => s.discordId).sort());
    expect(b.text).toContain("27.12 עד 2.1");
    expect(b.text).toContain(w.slots[0]!.name);
    expect(b.text).toContain("{שם}"); // הבוט מחליף בשם של כל אחד
    expect(await prisma.pendingAction.count({ where: { kind: "broadcast_dm" } })).toBe(w.slots.length);
    // לא נשלח ביום שני
    const monday = new Date(+SUN_1030 + 86_400_000);
    expect(await sendDueDutyReminders(monday)).toEqual([]);
  });

  it("custom text, and duty actions stay out of the Discord logs", async () => {
    expect(dutyReminderText("", DEC27, ["א", "ב"])).toBe(DUTY_DEFAULT_TEXT.replace("{תאריכים}", "27.12 עד 2.1").replace("{צוות}", "א, ב"));
    expect(dutyReminderText("שבוע {תאריכים}: {צוות}", DEC27, ["א"])).toBe("שבוע 27.12 עד 2.1: א");
    expect(routeAudit({ action: "duty.add" }, {})).toBeNull();
  });
});

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { addStaff, isException, PERM_KEYS, permsFor, seedRanks, setRank, type Actor } from "../src/index.js";

const MGR = "500000000000000001";
const SUP = "500000000000000002";

describe("permission matrix", () => {
  it("default (nothing configured): the management role gets everything except owner-only keys", () => {
    const p = permsFor([MGR], false, {}, MGR);
    expect(p.has("view") && p.has("warnings") && p.has("blacklist") && p.has("message")).toBe(true);
    expect(p.has("settings") || p.has("system") || p.has("maintenance")).toBe(false);
  });

  it("owner always gets every key", () => {
    expect(permsFor([], true, { warnings: [] }, MGR).size).toBe(PERM_KEYS.length);
  });

  it("configured key: only the listed roles; an empty list means nobody", () => {
    const m = { warnings: [SUP], blacklist: [] as string[], settings: [SUP] };
    expect(permsFor([SUP], false, m, MGR).has("warnings")).toBe(true);
    expect(permsFor([MGR], false, m, MGR).has("warnings")).toBe(false);
    expect(permsFor([MGR], false, m, MGR).has("blacklist")).toBe(false);
    expect(permsFor([SUP], false, m, MGR).has("settings")).toBe(true);
    // מפתח שלא הוגדר: עדיין כמו היום (רול הניהול)
    expect(permsFor([MGR], false, m, MGR).has("view")).toBe(true);
  });

  it("locking is its own key; until set, it follows the add key", () => {
    // בלי הגדרה: כמו החסימה עצמה (רול הניהול)
    expect(permsFor([MGR], false, {}, MGR).has("blacklist.lock")).toBe(true);
    // הוגדרה רק החסימה: ההסרה עוברת לאותם רולים
    expect(permsFor([SUP], false, { blacklist: [SUP] }, MGR).has("blacklist.lock")).toBe(true);
    expect(permsFor([MGR], false, { blacklist: [SUP] }, MGR).has("blacklist.lock")).toBe(false);
    // הוגדרו בנפרד: חסימה בלי הסרה, והסרה בלי חסימה
    const m = { blacklist: [SUP], "blacklist.lock": [MGR], rankhold: [MGR], "rankhold.lock": [] as string[] };
    expect([...permsFor([SUP], false, m, MGR)].filter((k) => k.startsWith("blacklist"))).toEqual(["blacklist"]);
    expect([...permsFor([MGR], false, m, MGR)].filter((k) => k.startsWith("blacklist"))).toEqual(["blacklist.lock"]);
    expect(permsFor([MGR], false, m, MGR).has("rankhold")).toBe(true);
    expect(permsFor([MGR], false, m, MGR).has("rankhold.lock")).toBe(false);
  });

  it('"needs a talk": until set, everyone who sees the management area; can be narrowed on its own', () => {
    expect(permsFor([MGR], false, {}, MGR).has("talks")).toBe(true);
    expect(permsFor([SUP], false, { view: [SUP] }, MGR).has("talks")).toBe(true);
    expect(permsFor([MGR], false, { view: [SUP] }, MGR).has("talks")).toBe(false);
    const m = { view: [SUP, MGR], talks: [SUP] };
    expect(permsFor([MGR], false, m, MGR).has("talks")).toBe(false);
    expect(permsFor([SUP], false, m, MGR).has("talks")).toBe(true);
  });

  it("not in the server: nothing", () => {
    expect(permsFor(null, false, {}, MGR).size).toBe(0);
  });
});

describe("exceptions channel rule", () => {
  it.each([
    ["blacklist.add", {}, true], ["blacklist.lift", {}, true], ["blacklist.expire", {}, true],
    ["rankhold.add", {}, true], ["rankhold.lift", {}, true], ["rankhold.expire", {}, true],
    ["staff.setrank", { from: "helper", to: "moderator", early: { daysInRank: 5, minDays: 21 } }, true],
    ["staff.setrank", { from: "helper", to: "moderator", inactiveOverride: { weeks: 2, details: "x" } }, true],
    ["staff.setrank", { from: "helper", to: "moderator" }, false],
    ["warn.give", {}, false], ["staff.remove", {}, false],
  ])("%s → %s", (action, payload, expected) => expect(isException({ action, payload })).toBe(expected));
});

describe("early promotion is marked", () => {
  const sys: Actor = { id: "system", source: "SYSTEM" };
  const DAY = 86_400_000;
  async function reset() {
    await prisma.auditLog.deleteMany();
    await prisma.staffMember.deleteMany();
    await prisma.setting.deleteMany();
    await seedRanks();
  }
  beforeEach(reset);
  afterAll(async () => { await reset(); await prisma.$disconnect(); });
  const lastSetRank = async () => (await prisma.auditLog.findFirst({ where: { action: "staff.setrank" }, orderBy: { createdAt: "desc" } }))?.payload as Record<string, unknown>;

  it("promotion before the minimum days: early with days and minimum", async () => {
    await addStaff(sys, { discordId: "u1", niceName: "A", rankKey: "helper", rankSince: new Date(Date.now() - 5 * DAY), activity: "ACTIVE" });
    await setRank(sys, "u1", "moderator");
    expect(await lastSetRank()).toMatchObject({ early: { daysInRank: 5, minDays: 21 } });
  });

  it("promotion after the minimum, and any demotion: not marked", async () => {
    await addStaff(sys, { discordId: "u1", niceName: "A", rankKey: "helper", rankSince: new Date(Date.now() - 30 * DAY), activity: "ACTIVE" });
    await setRank(sys, "u1", "moderator");
    expect((await lastSetRank()).early).toBeUndefined();
    await setRank(sys, "u1", "helper");
    expect((await lastSetRank()).early).toBeUndefined();
  });
});

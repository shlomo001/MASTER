import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { acquireLease, releaseLease } from "../src/index.js";

const MIN = 60_000;
const t0 = new Date("2026-10-14T12:00:00Z");
const later = (ms: number) => new Date(+t0 + ms);

beforeEach(async () => { await prisma.setting.deleteMany(); });
afterAll(async () => { await prisma.setting.deleteMany(); await prisma.$disconnect(); });

describe("instance lease (bot runs in one place only)", () => {
  it("second instance is refused while the first holds the lease", async () => {
    expect(await acquireLease("laptop", MIN, t0)).toBe(true);
    expect(await acquireLease("cloud", MIN, later(10_000))).toBe(false);
  });

  it("holder can renew", async () => {
    expect(await acquireLease("laptop", MIN, t0)).toBe(true);
    expect(await acquireLease("laptop", MIN, later(50_000))).toBe(true);
    // חודשה ב-50 שניות, אז ב-90 שניות עדיין תפוסה
    expect(await acquireLease("cloud", MIN, later(90_000))).toBe(false);
  });

  it("expired lease can be taken over", async () => {
    expect(await acquireLease("laptop", MIN, t0)).toBe(true);
    expect(await acquireLease("cloud", MIN, later(MIN + 1))).toBe(true);
    expect(await acquireLease("laptop", MIN, later(MIN + 2))).toBe(false);
  });

  it("released lease is free immediately, but only the holder can release", async () => {
    expect(await acquireLease("laptop", MIN, t0)).toBe(true);
    await releaseLease("cloud");
    expect(await acquireLease("cloud", MIN, later(1000))).toBe(false);
    await releaseLease("laptop");
    expect(await acquireLease("cloud", MIN, later(2000))).toBe(true);
  });

  it("does not touch the bot settings row", async () => {
    await prisma.setting.create({ data: { key: "settings", value: { managerRoleId: "m1" } } });
    await acquireLease("laptop", MIN, t0);
    expect((await prisma.setting.findUnique({ where: { key: "settings" } }))?.value).toEqual({ managerRoleId: "m1" });
  });
});

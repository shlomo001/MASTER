import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { DEFAULT_RANKS } from "../src/index.js";

const sql = readFileSync(
  fileURLToPath(new URL("../../db/prisma/migrations/20261020000000_tickets_helper_only/migration.sql", import.meta.url)),
  "utf8",
);
const statements = sql.split(";").map((s) => s.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean);

afterAll(async () => { await prisma.$disconnect(); });

describe("migration: tickets only for helpers", () => {
  it("resets old ticket defaults, keeps helper and deliberate values", async () => {
    await prisma.staffMember.deleteMany();
    await prisma.rankConfig.deleteMany();
    // מצב של שרת שרץ לפני השינוי: ברירות המחדל הישנות, ואדמין שמישהו שינה בכוונה ל-10
    const old: Record<string, number> = { senior_admin: 15, admin: 10, moderator: 25, helper: 30 };
    await prisma.rankConfig.createMany({ data: DEFAULT_RANKS.map((r) => ({ ...r, minTickets: old[r.key]! })) });

    for (const s of statements) await prisma.$executeRawUnsafe(s);

    const ranks = Object.fromEntries((await prisma.rankConfig.findMany()).map((r) => [r.key, r.minTickets]));
    expect(ranks).toEqual({ senior_admin: 0, admin: 10, moderator: 0, helper: 30 });
  });

  it("new installs default to tickets only for helpers", () => {
    const tickets = Object.fromEntries(DEFAULT_RANKS.map((r) => [r.key, r.minTickets]));
    expect(tickets).toEqual({ senior_admin: 0, admin: 0, moderator: 0, helper: 30 });
  });
});

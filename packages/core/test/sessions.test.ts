import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@ng/db";
import { createSession, deleteSession, getSession } from "../src/index.js";

const HOUR = 3_600_000;
beforeEach(async () => { await prisma.webSession.deleteMany(); });
afterAll(async () => { await prisma.webSession.deleteMany(); await prisma.$disconnect(); });

describe("website sessions", () => {
  it("cookie token opens the session; only its hash is stored", async () => {
    const token = await createSession({ discordId: "u1", name: "Me", avatar: null });
    expect(token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(await getSession(token)).toMatchObject({ discordId: "u1", name: "Me" });
    const rows = await prisma.webSession.findMany();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it("wrong, expired or deleted token → no session", async () => {
    const token = await createSession({ discordId: "u1", name: "Me", avatar: null }, -HOUR);
    expect(await getSession(token)).toBeNull();
    expect(await getSession("not-a-token")).toBeNull();
    const t2 = await createSession({ discordId: "u1", name: "Me", avatar: null });
    await deleteSession(t2);
    expect(await getSession(t2)).toBeNull();
  });
});

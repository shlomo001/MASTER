import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { prisma } from "@ng/db";
import { addStaff, giveWarning, seedRanks, type Actor } from "@ng/core";
import { checkSql } from "../src/ai/guard.js";
import { AiQueryError, createAiDb, type AiScope } from "../src/ai/query.js";

/**
 * עוזר ה-AI: אף שאילתה לא משנה את המסד, וכל אחד רואה רק את מי שמתחתיו.
 * בלי Claude: השאילתות נשלחות ישירות, כמו ש-Claude היה שולח אותן.
 */
const sys: Actor = { id: "system", source: "SYSTEM" };
const U = { helper: "160000000000000001", helper2: "160000000000000002", mod: "160000000000000003", mod2: "160000000000000004", admin: "160000000000000005", sa: "160000000000000006", mgmt: "160000000000000007" };

// ng_ai עם סיסמה לבדיקות. בשרת: deploy/server/create-ai-role.sh
const AI_PASSWORD = "ng_ai_test";
const aiUrl = (() => {
  const u = new URL(process.env.DATABASE_URL!);
  u.username = "ng_ai";
  u.password = AI_PASSWORD;
  return u.toString();
})();
let db: ReturnType<typeof createAiDb>;

const none = { allStaff: false, belowLevel: 0, mgmt: false, mgmtBelowPos: 0, talks: false, talkNeeds: false, blacklist: false, auditLog: false };
const scope = (discordId: string, more: Partial<AiScope> = {}): AiScope => ({ ...none, discordId, ...more });
const owner = scope("1", { allStaff: true, belowLevel: 1e6, mgmt: true, mgmtBelowPos: 1e6, talks: true, talkNeeds: true, blacklist: true, auditLog: true });
const ids = async (s: AiScope, sql = "SELECT discord_id FROM staff ORDER BY discord_id") =>
  (await db.run(s, sql)).rows.map((r) => r[0]);

/** מה שאסור שישתנה: ספירת שורות בטבלאות */
async function counts() {
  const [staff, warnings, sessions, settings, viewers] = await Promise.all([
    prisma.staffMember.count(), prisma.warning.count(), prisma.webSession.count(), prisma.setting.count(), prisma.aiViewer.count(),
  ]);
  return { staff, warnings, sessions, settings, viewers };
}

beforeAll(async () => {
  await prisma.$executeRawUnsafe(`ALTER ROLE ng_ai LOGIN PASSWORD '${AI_PASSWORD}'`);
  db = createAiDb(aiUrl);
});
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  for (const t of ["aiViewer", "auditLog", "warning", "staffMember", "webSession"] as const) {
    await (prisma[t] as unknown as { deleteMany: () => Promise<unknown> }).deleteMany();
  }
  await seedRanks();
  await addStaff(sys, { discordId: U.helper, niceName: "הלפר", rankKey: "helper" });
  await addStaff(sys, { discordId: U.helper2, niceName: "הלפר2", rankKey: "helper" });
  await addStaff(sys, { discordId: U.mod, niceName: "מוד", rankKey: "moderator" });
  await addStaff(sys, { discordId: U.mod2, niceName: "מוד2", rankKey: "moderator" });
  await addStaff(sys, { discordId: U.admin, niceName: "אדמין", rankKey: "admin" });
  await addStaff(sys, { discordId: U.sa, niceName: "ראשי", rankKey: "senior_admin" });
  await giveWarning(sys, { discordId: U.helper, reason: "איחור" });
  await giveWarning(sys, { discordId: U.admin, reason: "סיבה של אדמין" });
  await prisma.webSession.create({ data: { id: "secret-session", discordId: U.sa, name: "x", expiresAt: new Date(Date.now() + 3_600_000) } });
});

describe("guard: only one SELECT, only the ai views", () => {
  const blocked = [
    `UPDATE ai.staff SET name = 'x'`,
    `DELETE FROM ai.warnings`,
    `INSERT INTO ai.staff (name) VALUES ('x')`,
    `DROP VIEW ai.staff`,
    `TRUNCATE "StaffMember"`,
    `SET search_path = public`,
    `SELECT set_config('search_path', 'public', true)`,
    `SELECT pg_catalog.set_config('x.y', '1', true)`,
    `SELECT current_setting('search_path')`,
    `SELECT 1; DELETE FROM ai.staff`,
    `SELECT * FROM public."WebSession"`,
    `SELECT * FROM "WebSession"`,
    `SELECT * FROM "StaffMember"`,
    `SELECT * FROM pg_roles`,
    `SELECT * FROM pg_catalog.pg_settings`,
    `SELECT * FROM information_schema.tables`,
    `SELECT pg_sleep(10)`,
    `COPY ai.staff TO '/tmp/x'`,
    `SELECT query_to_xml('select * from "WebSession"', true, true, '')`,
    `WITH x AS (DELETE FROM ai.staff RETURNING *) SELECT * FROM x`,
    `SELECT * INTO newtable FROM ai.staff`,
    `SELECT * FROM ai.staff FOR UPDATE`,
    `SELECT 'pg_authid'::regclass`,
    `SELECT * FROM ai.staff WHERE discord_id = $1`,
    `WITH pg_roles AS (SELECT 1) SELECT * FROM pg_roles`,
    `SELECT * FROM other.staff`,
    `SELECT repeat('x', 1000000000)`,
    `SELECT * FROM generate_series(1, 1000000000)`,
    `SELECT xmlelement(name x)`,
    `EXPLAIN ANALYZE SELECT 1`,
    `CALL something()`,
    `BEGIN`,
    ``,
  ];
  it.each(blocked)("blocks: %s", async (sql) => {
    expect((await checkSql(sql)).ok).toBe(false);
  });

  const allowed = [
    `SELECT name, days_in_staff FROM staff WHERE name ILIKE '%orin%'`,
    `SELECT s.name, count(w.*)::int AS n FROM ai.staff s LEFT JOIN warnings w ON w.discord_id = s.discord_id AND w.active GROUP BY 1 ORDER BY 2 DESC`,
    `WITH last3 AS (SELECT discord_id, bool_and(NOT passed_minimum) AS failed FROM activity_weeks WHERE week_start >= current_date - 21 GROUP BY 1) SELECT * FROM last3 WHERE failed`,
    `SELECT date_trunc('month', issued_at), count(*) FROM warnings WHERE issued_at > now() - interval '90 days' GROUP BY 1`,
    `SELECT name, rank() OVER (ORDER BY days_in_rank DESC) FROM staff WHERE status <> 'REMOVED'`,
    `SELECT extract(year FROM joined_at)::int, to_char(joined_at, 'DD.MM.YYYY') FROM staff;`,
    `SELECT payload->>'reason' FROM audit_log WHERE action LIKE 'warn.%' LIMIT 5 -- הערה`,
  ];
  it.each(allowed)("allows: %s", async (sql) => {
    const r = await checkSql(sql);
    expect(r).toMatchObject({ ok: true });
  });

  it("returns the statement without the trailing semicolon and comment, also with Hebrew before it", async () => {
    expect(await checkSql(`SELECT 'שלום' AS x; -- סוף`)).toEqual({ ok: true, sql: `SELECT 'שלום' AS x` });
  });
});

describe("running queries: never changes anything", () => {
  it("blocked queries do not run, and nothing changes", async () => {
    const before = await counts();
    for (const sql of [`DELETE FROM ai.warnings`, `UPDATE ai.staff SET name = 'x'`, `SELECT * FROM "WebSession"`, `SELECT set_config('x', '1', false)`]) {
      await expect(db.run(owner, sql)).rejects.toBeInstanceOf(AiQueryError);
    }
    expect(await counts()).toEqual(before);
  });

  it("even without the guard, the database user cannot write or read the tables", async () => {
    const before = await counts();
    const c = new pg.Client({ connectionString: aiUrl });
    await c.connect();
    try {
      const fails = async (sql: string) => {
        await c.query("ROLLBACK").catch(() => undefined);
        await expect(c.query(sql)).rejects.toThrow();
      };
      await fails(`SELECT * FROM public."WebSession"`);
      await fails(`SELECT * FROM public."StaffMember"`);
      await fails(`SELECT * FROM public."AiViewer"`);
      await fails(`INSERT INTO public."AiViewer" ("pid","discordId","expiresAt") VALUES (pg_backend_pid(), 'x', now() + interval '1 hour')`);
      await fails(`BEGIN READ WRITE; DELETE FROM public."Warning"`);
      await fails(`BEGIN READ WRITE; UPDATE ai.staff SET name = 'x'`);
      await fails(`CREATE TABLE ai.x (a int)`);
      await fails(`BEGIN READ WRITE; CREATE TABLE ai.x (a int)`);
      await c.query("ROLLBACK").catch(() => undefined);
      // set_config עובד לו, אבל לא עוזר: מה שהוא רואה נקבע בטבלה שאין לו גישה אליה. בלי שורה: הכול ריק
      await c.query(`SELECT set_config('ai.viewer', 'owner', false)`);
      expect((await c.query("SELECT count(*)::int AS n FROM ai.staff")).rows[0].n).toBe(0);
      expect((await c.query("SELECT count(*)::int AS n FROM ai.warnings")).rows[0].n).toBe(0);
    } finally {
      await c.end();
    }
    expect(await counts()).toEqual(before);
  });

  it("cleans up the viewer row after each query", async () => {
    await db.run(owner, "SELECT count(*) FROM staff");
    expect(await prisma.aiViewer.count()).toBe(0);
  });

  it("returns at most 200 rows and says so", async () => {
    const nums = Array.from({ length: 40 }, (_, i) => i).join(",");
    const r = await db.run(owner, `SELECT s.discord_id, n FROM staff s CROSS JOIN unnest(ARRAY[${nums}]) AS n`);
    expect(r.rows).toHaveLength(200);
    expect(r.truncated).toBe(true);
  });

  it("a query that is too heavy does not run", async () => {
    await prisma.auditLog.createMany({ data: Array.from({ length: 300 }, () => ({ actor: "system", source: "SYSTEM" as const, action: "staff.note" })) });
    await prisma.$executeRawUnsafe(`ANALYZE "AuditLog"`);
    await expect(db.run(owner, "SELECT count(*) FROM audit_log a, audit_log b, audit_log c, audit_log d")).rejects.toThrow(/too heavy/);
  });

  it("a database error goes back as a message to fix the query", async () => {
    await expect(db.run(owner, "SELECT no_such_column FROM staff")).rejects.toThrow(/no_such_column/);
  });
});

describe("each one sees only those below him", () => {
  it("helper: only himself", async () => {
    expect(await ids(scope(U.helper, { belowLevel: 1 }))).toEqual([U.helper]);
    const w = await db.run(scope(U.helper, { belowLevel: 1 }), "SELECT discord_id, reason FROM warnings");
    expect(w.rows).toEqual([[U.helper, "איחור"]]);
  });

  it("moderator: himself and the helpers, not another moderator or an admin", async () => {
    expect(await ids(scope(U.mod, { belowLevel: 2 }))).toEqual([U.helper, U.helper2, U.mod]);
    const w = await db.run(scope(U.mod, { belowLevel: 2 }), "SELECT reason FROM warnings");
    expect(w.rows.flat()).toEqual(["איחור"]);
  });

  it("senior admin: everyone below, not himself as a peer", async () => {
    expect(await ids(scope(U.sa, { belowLevel: 4 }))).toEqual([U.helper, U.helper2, U.mod, U.mod2, U.admin, U.sa]);
  });

  it("management and owner: all staff", async () => {
    expect(await ids(scope(U.mgmt, { allStaff: true }))).toHaveLength(6);
    expect(await ids(owner)).toHaveLength(6);
  });

  it("the same question gives different answers by who asks", async () => {
    const q = "SELECT count(*)::int FROM staff WHERE rank_key = 'helper'";
    expect((await db.run(scope(U.helper, { belowLevel: 1 }), q)).rows[0]![0]).toBe(1);
    expect((await db.run(scope(U.mod, { belowLevel: 2 }), q)).rows[0]![0]).toBe(2);
  });

  it("blacklist, audit log and talks only with the flag", async () => {
    await prisma.blacklist.create({ data: { discordId: "170000000000000001", reason: "x", by: "system" } });
    try {
      const sa = scope(U.sa, { belowLevel: 4 });
      expect((await db.run(sa, "SELECT count(*)::int FROM blacklist")).rows[0]![0]).toBe(0);
      expect((await db.run(sa, "SELECT count(*)::int FROM audit_log")).rows[0]![0]).toBe(0);
      expect((await db.run({ ...sa, blacklist: true }, "SELECT count(*)::int FROM blacklist")).rows[0]![0]).toBe(1);
      expect((await db.run({ ...sa, auditLog: true }, "SELECT count(*)::int FROM audit_log")).rows[0]![0]).toBeGreaterThan(0);
    } finally {
      await prisma.blacklist.deleteMany();
    }
  });

  it("the audit log never shows logins or questions to the assistant", async () => {
    await prisma.auditLog.createMany({ data: [
      { actor: U.sa, source: "WEB", action: "auth.login" },
      { actor: U.sa, source: "WEB", action: "ai.ask" },
    ] });
    const r = await db.run(owner, "SELECT count(*)::int FROM audit_log WHERE action LIKE 'auth.%' OR action LIKE 'ai.%'");
    expect(r.rows[0]![0]).toBe(0);
  });
});

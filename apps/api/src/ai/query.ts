import pg from "pg";
import { prisma } from "@ng/db";
import { checkSql } from "./guard.js";

/**
 * מה השואל רואה. נכתב לטבלה "AiViewer" לפני כל שאילתה, והתצוגות בסכמה ai מסננות לפיו.
 * ל-ng_ai אין גישה לטבלה, ולכן שאילתה לא יכולה לשנות את זה.
 */
export interface AiScope {
  discordId: string;
  allStaff: boolean;
  belowLevel: number;
  mgmt: boolean;
  mgmtBelowPos: number;
  talks: boolean;
  talkNeeds: boolean;
  blacklist: boolean;
  auditLog: boolean;
}

export interface QueryResult {
  columns: string[];
  rows: unknown[][];
  /** היו יותר שורות ממה שהוחזר */
  truncated: boolean;
}

/** שגיאה שחוזרת ל-Claude (שאילתה חסומה או שגויה), כדי שיתקן */
export class AiQueryError extends Error {}

export const MAX_ROWS = 200;
const MAX_CELL = 500;
/** הערכת העלות של Postgres. מעל זה השאילתה כבדה מדי (למשל מכפלה של טבלאות) ולא רצה */
const MAX_PLAN_COST = 2_000_000;

// זמנים ותאריכים כמו שהם (שעון ישראל, כמו בתצוגות), ומספרים גדולים כמספרים
const RAW = new Set([1082, 1083, 1114, 1184, 1186]);
const types = {
  getTypeParser(oid: number, format?: "text" | "binary") {
    if (RAW.has(oid)) return (v: string) => v;
    if (oid === 20 || oid === 1700) return (v: string) => (Number.isFinite(Number(v)) ? Number(v) : v);
    return pg.types.getTypeParser(oid, format as "text");
  },
} as pg.CustomTypesConfig;

/** פרוטוקול extended: Postgres עצמו מסרב ליותר ממשפט אחד בבקשה. (queryMode קיים ב-pg, וחסר ב-@types/pg) */
const extended = <T extends pg.QueryConfig>(q: T): T => ({ ...q, queryMode: "extended" }) as T;

export type AiDb = ReturnType<typeof createAiDb>;

/** חיבור למסד כמשתמש ng_ai (AI_DATABASE_URL). מחזיק לכל היותר שני חיבורים */
export function createAiDb(url: string) {
  const pool = new pg.Pool({
    connectionString: url, max: 2, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000,
    application_name: "ng-ai", types,
  });
  pool.on("error", (e) => console.error("[ai] database connection error:", e.message));

  async function run(scope: AiScope, input: string): Promise<QueryResult> {
    const checked = await checkSql(input);
    if (!checked.ok) throw new AiQueryError(checked.error);
    const sql = checked.sql;
    const client = await pool.connect();
    let pid: number | null = null;
    try {
      pid = Number((await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid);
      const expiresAt = new Date(Date.now() + 60_000);
      await prisma.aiViewer.upsert({ where: { pid }, create: { pid, ...scope, expiresAt }, update: { ...scope, expiresAt } });
      await client.query("BEGIN READ ONLY");
      await client.query("SET LOCAL statement_timeout = '5s'");
      await client.query("SET LOCAL search_path = ai");
      await client.query(`SET LOCAL "TimeZone" = 'Asia/Jerusalem'`);
      const plan = await client.query<{ "QUERY PLAN": { Plan: { "Total Cost": number } }[] }>(extended({ text: `EXPLAIN (FORMAT JSON) ${sql}` }));
      const cost = plan.rows[0]?.["QUERY PLAN"][0]?.Plan["Total Cost"] ?? 0;
      if (cost > MAX_PLAN_COST) throw new AiQueryError("This query is too heavy (for example a join without a condition). Narrow it down.");
      await client.query(extended({ text: `DECLARE ai_q NO SCROLL CURSOR FOR ${sql}` }));
      const res = await client.query(extended<pg.QueryArrayConfig>({ text: `FETCH ${MAX_ROWS + 1} FROM ai_q`, rowMode: "array" }));
      const rows = (res.rows as unknown[][]).slice(0, MAX_ROWS).map((r) => r.map(cell));
      return { columns: res.fields.map((f) => f.name), rows, truncated: res.rows.length > MAX_ROWS };
    } catch (e) {
      if (e instanceof AiQueryError) throw e;
      // שגיאה של Postgres (עמודה לא קיימת, זמן נגמר...): חוזרת ל-Claude
      const err = e as { code?: string; message?: string };
      if (err.code) throw new AiQueryError(err.code === "57014" ? "The query took too long (over 5 seconds). Simplify it." : `Database error: ${err.message}`);
      throw e;
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      if (pid !== null) await prisma.aiViewer.deleteMany({ where: { pid } }).catch(() => undefined);
      client.release();
    }
  }

  return { run, close: () => pool.end() };
}

/** ערך בתא: טקסט ארוך מקוצר, JSON כטקסט קצר */
function cell(v: unknown): unknown {
  if (v === null || typeof v === "number" || typeof v === "boolean") return v;
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > MAX_CELL ? `${s.slice(0, MAX_CELL)}…` : s;
}

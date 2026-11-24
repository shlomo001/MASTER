import { parse } from "libpg-query";

/**
 * בדיקת השאילתה של העוזר לפני שהיא מגיעה למסד, עם המנתח האמיתי של Postgres.
 * מותר רק SELECT אחד, רק מהתצוגות בסכמה ai, ורק פונקציות וסוגים מרשימה סגורה.
 * זו שכבה אחת מתוך כמה: גם אם משהו יעבור כאן, למשתמש המסד ng_ai אין הרשאה לכתוב או לקרוא טבלה,
 * והתצוגות מסננות לפי השואל (packages/db/prisma/ai/views.sql).
 * ההודעות באנגלית: הן חוזרות ל-Claude כדי שיתקן את השאילתה.
 */

/** התצוגות שהעוזר רואה. כל שם אחר נחסם */
export const AI_VIEWS = [
  "ranks", "staff", "rank_history", "activity_weeks", "warnings", "absences", "absence_requests",
  "rank_holds", "staff_notes", "sits", "talk_needs", "talks", "trainings", "blacklist", "audit_log",
  "mgmt_members", "mgmt_warnings", "mgmt_rank_history",
] as const;
const VIEWS = new Set<string>(AI_VIEWS);

export const MAX_SQL_LENGTH = 4000;

/** סוגי הצמתים שמותר שיופיעו בשאילתה. כל השאר (כתיבה, נעילה, פרמטרים, XML...) נחסם */
const NODES = new Set([
  "SelectStmt", "ResTarget", "ColumnRef", "String", "A_Star", "A_Const", "Integer", "Float", "Boolean",
  "A_Expr", "BoolExpr", "FuncCall", "TypeCast", "TypeName", "RangeVar", "JoinExpr", "Alias", "SortBy",
  "WindowDef", "SubLink", "CaseExpr", "CaseWhen", "CoalesceExpr", "NullTest", "BooleanTest", "MinMaxExpr",
  "SQLValueFunction", "A_ArrayExpr", "A_Indirection", "A_Indices", "RangeSubselect", "RangeFunction",
  "CommonTableExpr", "WithClause", "GroupingSet", "RowExpr", "CollateClause", "NamedArgExpr", "List",
]);

/**
 * פונקציות מותרות. בלי פונקציות מערכת (set_config, pg_*, query_to_xml שמריץ SQL מטקסט),
 * ובלי פונקציות שיכולות לייצר הרבה זיכרון (repeat, lpad, format, generate_series).
 */
const FUNCS = new Set([
  // צבירה
  "count", "sum", "avg", "min", "max", "string_agg", "array_agg", "json_agg", "jsonb_agg", "bool_and", "bool_or",
  "every", "percentile_cont", "percentile_disc", "mode", "stddev", "stddev_pop", "stddev_samp", "variance",
  // חלון
  "row_number", "rank", "dense_rank", "percent_rank", "cume_dist", "ntile", "lag", "lead", "first_value",
  "last_value", "nth_value",
  // תאריכים
  "now", "date_trunc", "date_part", "extract", "age", "to_char", "to_date", "to_timestamp", "make_date",
  "make_interval", "justify_days", "justify_hours", "justify_interval", "isfinite", "timezone", "date_bin",
  // טקסט
  "lower", "upper", "initcap", "length", "char_length", "character_length", "btrim", "ltrim", "rtrim",
  "substring", "substr", "position", "strpos", "replace", "concat", "concat_ws", "left", "right", "split_part",
  "starts_with", "translate", "overlay", "string_to_array", "array_to_string",
  // מספרים
  "round", "floor", "ceil", "ceiling", "abs", "trunc", "mod", "sign", "div",
  // מערכים ו-JSON
  "array_length", "cardinality", "array_position", "unnest", "jsonb_extract_path_text", "jsonb_extract_path",
  "jsonb_array_length", "jsonb_typeof", "jsonb_array_elements", "jsonb_array_elements_text", "jsonb_object_keys",
  "jsonb_each", "jsonb_each_text", "jsonb_build_object", "json_build_object", "to_jsonb",
  // שונות
  "num_nulls", "num_nonnulls",
]);

/** סוגים מותרים בהמרה (::). בלי regclass וחבריו, שמחפשים בקטלוג המערכת */
const TYPES = new Set([
  "int2", "int4", "int8", "smallint", "integer", "int", "bigint", "numeric", "decimal", "float4", "float8", "real",
  "text", "varchar", "bpchar", "char", "bool", "boolean", "date", "time", "timestamp", "timestamptz", "interval",
  "json", "jsonb",
]);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
/** שם מרובה חלקים ([{String:{sval}}...]) */
const names = (list: unknown): string[] =>
  Array.isArray(list) ? list.map((n) => (isObj(n) && isObj(n.String) ? String(n.String.sval ?? "") : "")) : [];

export type GuardResult = { ok: true; sql: string } | { ok: false; error: string };

/** בודק את השאילתה. מחזיר את הטקסט של המשפט היחיד (בלי ; בסוף), או הסבר למה נחסמה */
export async function checkSql(input: string): Promise<GuardResult> {
  const sql = input.trim();
  if (!sql) return { ok: false, error: "Empty query." };
  if (sql.length > MAX_SQL_LENGTH) return { ok: false, error: `Query is too long (max ${MAX_SQL_LENGTH} characters).` };

  let tree: { stmts?: { stmt?: Obj; stmt_location?: number; stmt_len?: number }[] };
  try {
    tree = await parse(sql);
  } catch (e) {
    return { ok: false, error: `SQL syntax error: ${(e as Error).message}` };
  }
  const stmts = tree.stmts ?? [];
  if (stmts.length !== 1) return { ok: false, error: "Exactly one SELECT statement is allowed." };
  const [only] = stmts;
  const select = only!.stmt?.SelectStmt;
  if (!isObj(select)) return { ok: false, error: "Only SELECT queries are allowed. This assistant can never change data." };

  // שמות ה-CTE (WITH x AS ...) מותרים כמו תצוגות, אבל לא בשם שנראה כמו טבלת מערכת
  const ctes = new Set<string>();
  const problems: string[] = [];
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!isObj(node)) return;
    for (const [key, value] of Object.entries(node)) {
      // שדות שמופיעים בלי עטיפה של צומת: בודקים במפורש
      if (key === "intoClause" && value) problems.push("SELECT INTO is not allowed.");
      if (key === "lockingClause" && Array.isArray(value) && value.length) problems.push("Row locking (FOR UPDATE / FOR SHARE) is not allowed.");
      if (/^[A-Z]/.test(key)) {
        if (!NODES.has(key)) {
          problems.push(`"${key}" is not allowed in a query.`);
          continue;
        }
        checkNode(key, value as Obj);
      }
      visit(value);
    }
  };
  const checkNode = (type: string, n: Obj) => {
    switch (type) {
      case "CommonTableExpr": {
        const name = String(n.ctename ?? "");
        if (!/^[a-z_][a-z0-9_]*$/i.test(name) || /^pg_/i.test(name)) problems.push(`CTE name "${name}" is not allowed.`);
        else ctes.add(name);
        break;
      }
      case "FuncCall": {
        const parts = names(n.funcname);
        const fn = parts.at(-1)!.toLowerCase();
        const schema = parts.length > 1 ? parts[0] : null;
        if (parts.length > 2 || (schema && schema !== "pg_catalog") || !FUNCS.has(fn)) {
          problems.push(`Function "${parts.join(".")}" is not allowed.`);
        }
        break;
      }
      case "TypeCast": {
        const parts = names((n.typeName as Obj | undefined)?.names);
        const t = parts.at(-1)?.toLowerCase() ?? "";
        if (parts.length > 2 || (parts.length === 2 && parts[0] !== "pg_catalog") || !TYPES.has(t)) {
          problems.push(`Cast to type "${parts.join(".")}" is not allowed.`);
        }
        break;
      }
      case "RangeVar":
        tables.push(n);
        break;
    }
  };
  const tables: Obj[] = [];
  visit(only!.stmt);
  // אחרי שכל ה-CTE נאספו
  for (const t of tables) {
    const schema = t.schemaname ? String(t.schemaname) : null;
    const rel = String(t.relname ?? "");
    const known = VIEWS.has(rel) || (!schema && ctes.has(rel));
    if (t.catalogname || (schema && schema !== "ai") || !known || /^pg_/i.test(rel)) {
      problems.push(`Table "${[t.catalogname, schema, rel].filter(Boolean).join(".")}" is not available. Use only the views listed in the schema.`);
    }
  }
  if (problems.length) return { ok: false, error: [...new Set(problems)].join(" ") };

  // הטקסט של המשפט עצמו (המיקומים בבתים של UTF-8), בלי ; והערות אחריו
  const bytes = Buffer.from(sql, "utf8");
  const start = only!.stmt_location ?? 0;
  const len = only!.stmt_len || bytes.length - start;
  return { ok: true, sql: bytes.subarray(start, start + len).toString("utf8").trim() };
}

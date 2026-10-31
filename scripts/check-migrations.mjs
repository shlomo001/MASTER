// שער מיגרציות: מיגרציה חדשה לא מוחקת נתונים או מבנה, אלא אם מישהו אישר את זה במפורש.
// אישור: שורה בתוך הקובץ  -- allow-destructive: <הסיבה ומי אישר>
// מיגרציות ישנות (עד BASELINE) כבר רצו, ולא נבדקות.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = process.argv[2] ?? new URL("../packages/db/prisma/migrations", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const BASELINE = "20261101000000_queue_backoff";
const DESTRUCTIVE = /\b(DROP\s+(TABLE|COLUMN|SCHEMA|DATABASE|TYPE)|ALTER\s+TABLE\s+\S+\s+DROP\b|TRUNCATE|DELETE\s+FROM)\b/i;

const problems = [];
for (const name of readdirSync(DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
  if (name <= BASELINE) continue;
  const sql = readFileSync(join(DIR, name, "migration.sql"), "utf8");
  if (/^--\s*allow-destructive:\s*\S+/m.test(sql)) continue;
  // הערות לא נספרות
  const code = sql.replace(/--.*$/gm, "");
  const hit = code.match(DESTRUCTIVE);
  if (hit) problems.push(`${name}: ${hit[0]}`);
}

if (problems.length) {
  console.error(`Migrations that delete data or structure:\n- ${problems.join("\n- ")}`);
  console.error("Use expand/contract (docs/security/ssdlc.md), or add: -- allow-destructive: <reason and who approved>");
  process.exit(1);
}
console.log("Migrations: nothing destructive.");

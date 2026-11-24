import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const DB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// ה-CLI של Prisma דרך node, בלי pnpm (בקונטיינר אין צורך בו)
const PRISMA = `"${process.execPath}" "${createRequire(import.meta.url).resolve("prisma/build/index.js")}"`;

/** המיגרציה הראשונה: המבנה כפי שהיה כשעברנו מ-db push למיגרציות. */
export const BASELINE = "0_init";

/**
 * מעדכן את מבנה המסד לפי קובצי המיגרציה, בלי למחוק נתונים:
 * 1. מסד שנוצר פעם ב-db push (יש טבלאות, אין היסטוריית מיגרציות): מסמנים את המיגרציה הראשונה כאילו רצה.
 * 2. מריצים את המיגרציות שעוד לא רצו. לפני כן מוחקים את התצוגות של עוזר ה-AI, ואחרי יוצרים אותן מחדש (prisma/ai),
 *    כדי שהן תמיד יתאימו לטבלאות ולא יחסמו שינוי בעמודה.
 * 3. בודקים שהמבנה במסד זהה ל-schema.prisma, אחרת נכשלים עם פירוט מה שונה.
 */
export async function migrate(url: string, opts: { quiet?: boolean } = {}) {
  const run = (args: string) => {
    try {
      execSync(`${PRISMA} ${args}`, {
        cwd: DB_DIR,
        env: { ...process.env, DATABASE_URL: url },
        stdio: opts.quiet ? "pipe" : "inherit",
      });
    } catch (e) {
      const out = (e as { stderr?: Buffer }).stderr?.toString().trim();
      throw new Error(`prisma ${args} failed${out ? `:\n${out}` : ""}`);
    }
  };
  const log = (msg: string) => opts.quiet || console.log(msg);

  const client = new PrismaClient({ datasourceUrl: url });
  const [state] = await client.$queryRaw<{ hasHistory: boolean; hasTables: boolean }[]>`
    SELECT to_regclass('public."_prisma_migrations"') IS NOT NULL AS "hasHistory",
           to_regclass('public."StaffMember"') IS NOT NULL AS "hasTables"`;
  await client.$disconnect();

  if (state!.hasTables && !state!.hasHistory) {
    log(`Database was created with db push: marking ${BASELINE} as applied (no data is changed)`);
    run(`migrate resolve --applied ${BASELINE}`);
  }
  run("db execute --schema prisma/schema.prisma --file prisma/ai/drop.sql");
  run("migrate deploy");
  run("db execute --schema prisma/schema.prisma --file prisma/ai/views.sql");

  try {
    execSync(`${PRISMA} migrate diff --from-url "${url}" --to-schema-datamodel prisma/schema.prisma --exit-code`, {
      cwd: DB_DIR, stdio: "pipe",
    });
  } catch (e) {
    const diff = (e as { stdout?: Buffer }).stdout?.toString().trim();
    throw new Error(
      "The database structure does not match schema.prisma.\n" +
        "If you changed schema.prisma, create a migration: pnpm db:migrate:new <name>\n" +
        (diff ? `Differences:\n${diff}` : String(e).replaceAll(url, "<database-url>")),
    );
  }
  log("Database structure is up to date");
}

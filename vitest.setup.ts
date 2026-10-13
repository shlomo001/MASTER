import { migrate } from "./packages/db/src/migrate.js";

/**
 * מעדכן את מסד הבדיקות עם אותו סקריפט מיגרציה שרץ בהתקנה,
 * ונכשל אם שינו את schema.prisma בלי ליצור מיגרציה.
 */
export default function setup() {
  migrate(process.env.TEST_DATABASE_URL ?? "postgresql://ng:ng@localhost:5432/newgamers_test", { quiet: true });
}

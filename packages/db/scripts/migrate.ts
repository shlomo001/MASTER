import { migrate } from "../src/migrate.js";

// מעדכן את מבנה המסד (DATABASE_URL) לפי קובצי המיגרציה:  pnpm db:migrate
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is missing (.env)");
  process.exit(1);
}
try {
  await migrate(url);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

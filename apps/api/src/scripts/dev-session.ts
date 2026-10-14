import "../load-env.js";
import { prisma } from "@ng/db";
import { createSession } from "@ng/core";

// פיתוח מקומי בלבד: יוצר התחברות בלי דיסקורד, לבדיקות באתר המקומי.
//   pnpm --filter @ng/api dev-session <discordId>
// מסרב לעבוד מול מסד שאינו במחשב הזה.
const discordId = process.argv[2];
const host = new URL(process.env.DATABASE_URL ?? "").hostname;
if (!["localhost", "127.0.0.1"].includes(host)) {
  console.error("dev-session works only against a local database");
  process.exit(1);
}
if (!discordId) {
  console.error("usage: dev-session <discordId>");
  process.exit(1);
}
const token = await createSession({ discordId, name: "Dev", avatar: null });
console.log(`ng_session=${token}`);
await prisma.$disconnect();

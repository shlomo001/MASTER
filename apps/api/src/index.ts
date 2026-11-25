import "./load-env.js";
import { serve } from "@hono/node-server";
import { purgeSessions } from "@ng/core";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { restDiscord } from "./discord.js";
import { devDiscord } from "./devDiscord.js";
import Anthropic from "@anthropic-ai/sdk";
import { createAiDb } from "./ai/query.js";

// ה-API של האתר. רץ ליד הבוט, ומדבר עם דיסקורד רק ב-REST (פעולות בשרת עוברות לבוט דרך התור).
const config = loadConfig();
// דיסקורד מדומה רק בפיתוח מקומי: דגל מפורש + מסד במחשב הזה. בשרת זה לא יכול לפעול
const localDb = ["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL ?? "http://x").hostname);
const stub = process.env.DEV_DISCORD_STUB === "1" && localDb;
if (stub) console.warn("[api] DEV: fake Discord (local database only)");
// עוזר ה-AI: רק כשיש מפתח ומשתמש מסד לקריאה בלבד (deploy/server/create-ai-role.sh)
const ai = {
  client: process.env.ANTHROPIC_API_KEY ? new Anthropic({ maxRetries: 2, timeout: 120_000 }) : null,
  db: process.env.AI_DATABASE_URL ? createAiDb(process.env.AI_DATABASE_URL) : null,
};
if (!ai.client || !ai.db) console.warn(`[api] AI assistant off: missing ${[!ai.client && "ANTHROPIC_API_KEY", !ai.db && "AI_DATABASE_URL"].filter(Boolean).join(", ")}`);
const app = createApp({ config, discord: stub ? devDiscord() : restDiscord(config), ai });
const port = Number(process.env.API_PORT ?? 3001);

const server = serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  console.log(`[api] listening on ${port} · sites: ${config.webOrigins.join(", ")}`);
});
// כיבוי מסודר: מסיימים בקשות שבדרך, ואם משהו נתקע לא מחכים לנצח
const shutdown = () => {
  setTimeout(() => process.exit(0), 5_000).unref();
  server.close(() => process.exit(0));
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
// מצב לא ידוע: עדיף ליפול ולעלות מחדש (restart: unless-stopped)
process.on("uncaughtException", (e) => {
  console.error("[api] uncaught exception:", e);
  process.exit(1);
});
process.on("unhandledRejection", (e) => console.error("[api] unhandled rejection:", e));
// ניקוי התחברויות שפגו
setInterval(() => void purgeSessions().catch(() => undefined), 6 * 3_600_000).unref();

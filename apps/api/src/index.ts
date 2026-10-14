import "./load-env.js";
import { serve } from "@hono/node-server";
import { purgeSessions } from "@ng/core";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { restDiscord } from "./discord.js";

// ה-API של האתר. רץ ליד הבוט, ומדבר עם דיסקורד רק ב-REST (פעולות בשרת עוברות לבוט דרך התור).
const config = loadConfig();
const app = createApp({ config, discord: restDiscord(config) });
const port = Number(process.env.API_PORT ?? 3001);

serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  console.log(`[api] listening on ${port} · sites: ${config.webOrigins.join(", ")}`);
});
// ניקוי התחברויות שפגו
setInterval(() => void purgeSessions().catch(() => undefined), 6 * 3_600_000).unref();

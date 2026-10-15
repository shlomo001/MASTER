/** הגדרות ה-API מה-.env. */
export interface Config {
  appId: string;
  clientSecret: string;
  botToken: string;
  guildId: string;
  /** הכתובות שמהן מותר להשתמש באתר, למשל https://ng-staff-manager.netlify.app */
  webOrigins: string[];
  /** עוגייה רק ב-HTTPS. כבוי רק בפיתוח מקומי (http://localhost) */
  cookieSecure: boolean;
  /** Discord ID של הבעלים: רק הם רואים את ההגדרות ואת מצב המערכת באתר */
  ownerIds: string[];
}

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

export function loadConfig(): Config {
  const webOrigins = (process.env.WEB_ORIGINS ?? process.env.WEB_ORIGIN ?? "http://localhost:5173")
    .split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
  return {
    appId: req("DISCORD_APP_ID"),
    // בלי זה ההתחברות עם דיסקורד לא עובדת (השאר כן). בפיתוח מקומי אפשר dev-session
    clientSecret: process.env.DISCORD_CLIENT_SECRET ?? "",
    botToken: req("DISCORD_BOT_TOKEN"),
    guildId: req("DISCORD_GUILD_ID"),
    webOrigins,
    cookieSecure: process.env.COOKIE_SECURE !== "false",
    ownerIds: (process.env.OWNER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

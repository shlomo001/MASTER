function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

/** ערכים שנשמרו ב-DB (דרך /setup או האתר). גוברים על ה-.env. */
const overrides: { managerRoleId?: string | null; alertChannelId?: string | null; reportChannelId?: string | null } = {};

export function setOverrides(o: typeof overrides) {
  Object.assign(overrides, o);
}

export const env = {
  token: () => req("DISCORD_BOT_TOKEN"),
  appId: () => req("DISCORD_APP_ID"),
  guildId: () => req("DISCORD_GUILD_ID"),
  managerRoleId: () => overrides.managerRoleId || process.env.MANAGER_ROLE_ID || "",
  alertChannelId: () => overrides.alertChannelId || process.env.ALERT_CHANNEL_ID || "",
  reportChannelId: () =>
    overrides.reportChannelId || process.env.REPORT_CHANNEL_ID || overrides.alertChannelId || process.env.ALERT_CHANNEL_ID || "",
  dryRun: () => process.env.DRY_RUN === "true",
};

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

export const env = {
  token: () => req("DISCORD_BOT_TOKEN"),
  appId: () => req("DISCORD_APP_ID"),
  guildId: () => req("DISCORD_GUILD_ID"),
  managerRoleId: () => process.env.MANAGER_ROLE_ID || "",
  alertChannelId: () => process.env.ALERT_CHANNEL_ID || "",
  reportChannelId: () => process.env.REPORT_CHANNEL_ID || "",
  dryRun: () => process.env.DRY_RUN === "true",
};

import "../load-env.js";
import "../proxy.js";
import { Client, Events, GatewayIntentBits } from "discord.js";
import { prisma } from "@ng/db";
import { env } from "../env.js";
import { importLeaderboardMessage } from "../leaderboard.js";
import { loadOverrides } from "../setup.js";

// קליטת טבלת רפורטים / טיקטים מהודעה קיימת, מהטרמינל:
//   pnpm --filter @ng/bot import-message <channelId> <messageId> [...]
const args = process.argv.slice(2);
if (!args.length || args.length % 2) {
  console.error("usage: import-message <channelId> <messageId> [<channelId> <messageId> ...]");
  process.exit(1);
}
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
const ready = new Promise<void>((r) => client.once(Events.ClientReady, () => r()));
await client.login(env.token());
await ready;
await loadOverrides();
for (let i = 0; i < args.length; i += 2) {
  const ch = await client.channels.fetch(args[i]!);
  if (!ch?.isTextBased()) throw new Error(`channel ${args[i]} not found`);
  const msg = await ch.messages.fetch(args[i + 1]!);
  const res = await importLeaderboardMessage(msg, { id: "cli", source: "SYSTEM" });
  console.log(res.text);
  for (const r of res.evaluation?.results ?? []) {
    console.log(`  ${r.status.padEnd(8)} ${String(r.pct).padStart(3)}%  ${r.niceName} (${r.rankName})  ${r.parts.map((p) => `${p.label} ${p.value}/${p.min}`).join(" · ")}`);
  }
  for (const s of res.evaluation?.skipped ?? []) console.log(`  SKIP          ${s.niceName}: ${s.why}`);
}
await client.destroy();
await prisma.$disconnect();

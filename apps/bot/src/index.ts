import "./load-env.js";
import { Client, Events, GatewayIntentBits, Partials, REST, Routes } from "discord.js";
import { seedRanks } from "@ng/core";
import { commandData, handleCommand } from "./commands.js";
import { env } from "./env.js";
import { handleChannelButton, onMemberUpdate } from "./events.js";
import { createGateway } from "./gateway.js";
import { startScheduler } from "./scheduler.js";

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
  partials: [Partials.GuildMember],
});
const gw = createGateway(client);

client.once(Events.ClientReady, async (c) => {
  console.log(`Logged in as ${c.user.tag} (dry-run: ${env.dryRun()})`);
  await seedRanks();
  await new REST().setToken(env.token()).put(Routes.applicationGuildCommands(env.appId(), env.guildId()), { body: commandData });
  await c.guilds.fetch(env.guildId()).then((g) => g.members.fetch()).catch((e) => console.warn("member fetch failed", e.message));
  startScheduler(gw);
});

client.on(Events.InteractionCreate, (i) => {
  if (i.isChatInputCommand()) return void handleCommand(i, gw).catch((e) => console.error(e));
  if (i.isButton() && i.customId.startsWith("chan:")) return void handleChannelButton(i).catch((e) => console.error(e));
});

client.on(Events.GuildMemberUpdate, (o, n) => void onMemberUpdate(o, n, gw).catch((e) => console.error("[memberUpdate]", e)));

await client.login(env.token());

import "../load-env.js";
import "../proxy.js";
import { Client, Events, GatewayIntentBits } from "discord.js";
import { prisma } from "@ng/db";
import { getSettings, LOG_KINDS } from "@ng/core";
import { env } from "../env.js";
import { ensureLogChannels, LOG_KIND_LABELS } from "../logChannels.js";
import { loadOverrides } from "../setup.js";

// יצירת ערוצי הלוג החסרים מהטרמינל (אותו קוד כמו /config logs):
//   pnpm --filter @ng/bot create-log-channels [categoryId]
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const ready = new Promise<void>((r) => client.once(Events.ClientReady, () => r()));
await client.login(env.token());
await ready;
await loadOverrides();
const guild = await client.guilds.fetch(env.guildId());
const { created } = await ensureLogChannels(guild, process.argv[2] ?? null);
const { logChannels } = await getSettings();
for (const k of LOG_KINDS) console.log(`${created.includes(k) ? "created " : "existing"}  ${LOG_KIND_LABELS[k]}: ${logChannels[k]}`);
await client.destroy();
await prisma.$disconnect();

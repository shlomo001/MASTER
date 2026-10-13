import "../load-env.js";
import "../proxy.js";
import { Client, Events, GatewayIntentBits } from "discord.js";
import { prisma } from "@ng/db";
import { env } from "../env.js";
import { createGateway } from "../gateway.js";
import { loadOverrides } from "../setup.js";

// סנכרון חד-פעמי של כל הצוות (כינוי, רול, חדר והרשאות חדר). להריץ כשהבוט הראשי כבוי.
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });
const ready = new Promise<void>((r) => client.once(Events.ClientReady, () => r()));
await client.login(env.token());
await ready;
await loadOverrides();
const gw = createGateway(client);
const staff = await prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, orderBy: { niceName: "asc" } });
for (const m of staff) {
  const r = await gw.syncMember(m.discordId);
  console.log(`${m.niceName}: nick=${r.nickname} role=${r.role} channel=${r.channel}${r.notes.length ? " | " + r.notes.join("; ") : ""}`);
}
await client.destroy();
await prisma.$disconnect();

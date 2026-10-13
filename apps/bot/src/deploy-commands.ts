import "./load-env.js";
import { prisma } from "@ng/db";
import { registerCommands } from "./commands.js";
import { env } from "./env.js";

const n = await registerCommands();
console.log(`Registered ${n} commands on guild ${env.guildId()}`);
await prisma.$disconnect();

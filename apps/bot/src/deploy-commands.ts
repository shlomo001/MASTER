import "./load-env.js";
import { REST, Routes } from "discord.js";
import { commandData } from "./commands.js";
import { env } from "./env.js";

const rest = new REST().setToken(env.token());
await rest.put(Routes.applicationGuildCommands(env.appId(), env.guildId()), { body: commandData });
console.log(`Registered ${commandData.length} commands on guild ${env.guildId()}`);

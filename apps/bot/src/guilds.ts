import type { Client, GuildMember, Interaction } from "discord.js";
import { getSettings } from "@ng/core";
import { env } from "./env.js";

/** פקודות שעובדות רק בשרת הראשי, כי הן מגדירות או בונות אותו */
const MAIN_ONLY = new Set(["setup", "sync", "config", "leave.panel", "sits"]);

export const isMainOnly = (command: string, sub: string | null) => MAIN_ONLY.has(command) || MAIN_ONLY.has(`${command}.${sub}`);

export const mainGuild = (client: Client) => client.guilds.fetch(env.guildId());

/** האם השרת הוא הראשי, השני, או שרת שהבוט לא פועל בו. */
export async function guildScope(guildId: string | null): Promise<"main" | "second" | null> {
  if (guildId === env.guildId()) return "main";
  const { secondGuild } = await getSettings();
  return guildId && secondGuild.guildId === guildId ? "second" : null;
}

/** ההרשאות והפעולות תמיד לפי השרת הראשי, גם כשהפקודה הופעלה מהשני. null = לא חבר בשרת הראשי. */
export async function mainMember(i: Pick<Interaction, "client" | "guildId" | "member" | "user">): Promise<GuildMember | null> {
  if (i.guildId === env.guildId()) return i.member as GuildMember | null;
  return mainGuild(i.client).then((g) => g.members.fetch(i.user.id)).catch(() => null);
}

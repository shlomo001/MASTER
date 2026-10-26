import type { Guild, GuildMember } from "discord.js";
import { prisma } from "@ng/db";
import { getSettings, markMgmtRemoved, mgmtRoleOf, syncMgmtMembers, upsertMgmtMember, type MgmtSyncEntry, type RoleInfo } from "@ng/core";
import { fetchAllMembers } from "./members.js";

/**
 * הנהלה (מעל הצוות): הבוט רק קורא את הרולים כדי לתעד מי הנהלה ובאיזו דרגה.
 * אין כאן שום פעולה בדיסקורד: לא רולים, לא כינוי, לא חדר, לא Kick, לא הודעות לערוצים.
 */

async function context(guild: Guild) {
  const [{ mgmt }, ranks] = await Promise.all([getSettings(), prisma.rankConfig.findMany({ where: { roleId: { not: null } } })]);
  const roles: RoleInfo[] = [...guild.roles.cache.values()].map((r) => ({ id: r.id, name: r.name, position: r.position, managed: r.managed }));
  return { roles, rankRoleIds: ranks.map((r) => r.roleId!), opts: { ignored: mgmt.ignoredRoleIds ?? [], excluded: mgmt.excludedRoleIds ?? [] }, everyoneId: guild.id };
}

function entryOf(m: GuildMember, ctx: Awaited<ReturnType<typeof context>>): MgmtSyncEntry | null {
  if (m.user.bot) return null;
  const role = mgmtRoleOf([...m.roles.cache.keys()], ctx.roles, ctx.rankRoleIds, ctx.opts, ctx.everyoneId);
  return role ? { discordId: m.id, name: m.displayName, role: { id: role.id, name: role.name, position: role.position } } : null;
}

/** סנכרון מלא: כל ההנהלה בשרת. בעלייה ופעם בשעה. */
export async function syncMgmt(guild: Guild) {
  const [members, ctx] = await Promise.all([fetchAllMembers(guild), context(guild)]);
  const list = [...members.values()].map((m) => entryOf(m, ctx)).filter((e): e is MgmtSyncEntry => !!e);
  return syncMgmtMembers(list);
}

/** שינוי רולים של אדם אחד: נכנס להנהלה, החליף רול עליון, או יצא. */
export async function syncMgmtMember(m: GuildMember) {
  if (m.user.bot) return;
  const e = entryOf(m, await context(m.guild));
  if (e) await upsertMgmtMember(e);
  else await markMgmtRemoved(m.id);
}

/** עזב את השרת */
export async function mgmtMemberLeft(discordId: string) {
  await markMgmtRemoved(discordId);
}

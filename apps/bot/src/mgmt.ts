import type { Client, Guild, GuildMember } from "discord.js";
import { prisma } from "@ng/db";
import { getSettings, markMgmtRemoved, mgmtEntryOf, NgError, syncMgmtMembers, upsertMgmtMember, type MgmtCandidate, type MgmtGuildView, type RoleInfo } from "@ng/core";
import { env } from "./env.js";
import { fetchAllMembers } from "./members.js";

/**
 * הנהלה (מעל הצוות): הבוט רק קורא את הרולים כדי לתעד מי הנהלה ובאיזו דרגה.
 * אין כאן שום פעולה בדיסקורד: לא רולים, לא כינוי, לא חדר, לא Kick, לא הודעות לערוצים.
 * המקור נקבע בהגדרות: השרת הראשי (מעל הצוות) או רולים שנבחרו בשרת השני.
 */

/** השרת שממנו נקבע מי הנהלה. null = נבחר השרת השני אבל הוא לא הוגדר */
export async function mgmtGuildId(): Promise<string | null> {
  const { mgmt, secondGuild } = await getSettings();
  return mgmt.source === "second" ? secondGuild.guildId : env.guildId();
}

async function sourceGuild(client: Client): Promise<Guild> {
  const id = await mgmtGuildId();
  if (!id) throw new NgError("ההנהלה מוגדרת לפי השרת השני, אבל לא נקבע שרת שני. לא שונה כלום.");
  // לא חוזרים לשרת הראשי בשקט: זה היה מוציא ומכניס אנשים בלי שביקשו
  return client.guilds.fetch(id).catch(() => {
    throw new NgError("ההנהלה מוגדרת לפי השרת השני, אבל הבוט לא נמצא בו. לא שונה כלום.");
  });
}

async function context(guild: Guild) {
  const [{ mgmt }, ranks] = await Promise.all([getSettings(), prisma.rankConfig.findMany({ where: { roleId: { not: null } } })]);
  const roles: RoleInfo[] = [...guild.roles.cache.values()].map((r) => ({ id: r.id, name: r.name, position: r.position, managed: r.managed }));
  const view: MgmtGuildView = { roles, everyoneId: guild.id, rankRoleIds: ranks.map((r) => r.roleId!) };
  return { view, cfg: mgmt };
}

const candidate = (m: GuildMember): MgmtCandidate => ({ id: m.id, name: m.displayName, roleIds: [...m.roles.cache.keys()], bot: m.user.bot });

/**
 * סנכרון מלא: כל ההנהלה בשרת שנבחר. בעלייה, פעם בשעה, ואחרי שינוי בהגדרות.
 * allowMassChange: רק אחרי שינוי מכוון של המקור או הרולים בהגדרות (ראו syncMgmtMembers).
 */
export async function syncMgmt(client: Client, opts: { allowMassChange?: boolean } = {}) {
  const guild = await sourceGuild(client);
  const [members, ctx] = await Promise.all([fetchAllMembers(guild), context(guild)]);
  const list = [...members.values()].map((m) => mgmtEntryOf(candidate(m), ctx.view, ctx.cfg)).filter((e) => !!e);
  return syncMgmtMembers(list, new Date(), opts);
}

/** שינוי רולים של אדם אחד: נכנס להנהלה, החליף רול עליון, או יצא. שרת שאינו המקור לא משנה כלום */
export async function syncMgmtMember(m: GuildMember) {
  if (m.user.bot || m.guild.id !== (await mgmtGuildId())) return;
  const ctx = await context(m.guild);
  const e = mgmtEntryOf(candidate(m), ctx.view, ctx.cfg);
  if (e) await upsertMgmtMember(e);
  else await markMgmtRemoved(m.id);
}

/** עזב את השרת. רק עזיבה של השרת שממנו נקבעת ההנהלה מוציאה מההנהלה */
export async function mgmtMemberLeft(discordId: string, guildId: string) {
  if (guildId !== (await mgmtGuildId())) return;
  await markMgmtRemoved(discordId);
}

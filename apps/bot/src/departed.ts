import { AuditLogEvent, PermissionFlagsBits, type Client, type Guild } from "discord.js";
import { prisma } from "@ng/db";
import { audit, type Actor, type DiscordGateway } from "@ng/core";
import { env } from "./env.js";
import { promptChannelDecision } from "./events.js";
import { fetchAllMembers } from "./members.js";

const SYSTEM: Actor = { id: "system", source: "DISCORD" };
/** Kick שנרשם ביומן הביקורת עד כמה זמן לפני היציאה נחשב לאותה יציאה */
const KICK_WINDOW_MS = 2 * 60_000;

/** מי העיף אותו ולמה (יומן הביקורת של דיסקורד). null אם עזב בעצמו או שאין הרשאה לקרוא את היומן. */
async function findKick(guild: Guild, memberId: string, near?: Date): Promise<{ by: string | null; reason: string | null; at: Date } | null> {
  if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) return null;
  try {
    const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberKick, limit: 50 });
    const e = logs.entries.find((x) => x.targetId === memberId && (!near || Math.abs(+x.createdAt - +near) < KICK_WINDOW_MS));
    return e ? { by: e.executorId, reason: e.reason, at: e.createdAt } : null;
  } catch {
    return null;
  }
}

/**
 * חבר צוות שכבר לא בשרת (עזב, או הועף ידנית בדיסקורד ולא דרך הבוט): מסומן כהוסר מהצוות,
 * נרשם בלוג ההסרות עם מי העיף, והבוט שואל מה לעשות עם החדר האישי. ההיסטוריה נשמרת.
 * מי שהוסר דרך הבוט או האתר כבר מסומן כהוסר לפני ה-Kick, אז לא מטופל פעמיים.
 */
export async function markDeparted(client: Client, guild: Guild, discordId: string, gw: DiscordGateway, opts: { live: boolean }) {
  const staff = await prisma.staffMember.findUnique({ where: { discordId }, include: { rank: true } });
  if (!staff || staff.status === "REMOVED") return null;
  if (env.dryRun()) return `[dry-run] <@${discordId}> לא בשרת ויסומן כהוסר מהצוות`;
  const kick = await findKick(guild, discordId, opts.live ? new Date() : undefined);
  // עוד בדיקה אחרי חיפוש היומן: אולי הבוט הסיר אותו במקביל
  const current = await prisma.staffMember.findUnique({ where: { id: staff.id } });
  if (!current || current.status === "REMOVED") return null;
  await prisma.staffMember.update({ where: { id: staff.id }, data: { status: "REMOVED" } });
  await audit(kick?.by ? { id: kick.by, source: "DISCORD" } : SYSTEM, "staff.remove", discordId, {
    rank: staff.rankKey, via: kick ? "kicked-in-discord" : "left-server", ...(kick?.reason ? { reason: kick.reason } : {}),
  });
  const how = kick ? `הועף מהשרת${kick.by ? ` על ידי <@${kick.by}>` : ""}${kick.reason ? ` (סיבה: ${kick.reason})` : ""}` : "עזב את השרת";
  await gw.alert({
    tone: "danger",
    title: "📤 הסרה מהצוות",
    description: `<@${discordId}> (${staff.niceName}, ${staff.rank.displayName}) ${how}, ולכן הוסר מהצוות.`,
    fields: [{ name: "טיפול", value: "ההיסטוריה שלו נשמרה. בהודעה הבאה: מה לעשות עם החדר האישי." }],
  });
  await promptChannelDecision(client, discordId);
  return `📤 <@${discordId}> (${staff.niceName}) ${how}, וסומן כהוסר מהצוות`;
}

/** כל חברי הצוות שלא נמצאים בשרת (לתפוס יציאות שהבוט פספס, למשל כשהיה כבוי). */
export async function removeDepartedStaff(client: Client, guild: Guild, gw: DiscordGateway): Promise<string[]> {
  const members = await fetchAllMembers(guild);
  const staff = await prisma.staffMember.findMany({ where: { status: { not: "REMOVED" } }, select: { discordId: true } });
  const missing = staff.filter((s) => !members.has(s.discordId));
  // הגנה: אם רשימת חברי השרת לא נטענה כמו שצריך, כמעט כולם ייראו "לא בשרת". לא מסירים כלום ומדווחים
  if (missing.length > Math.max(5, staff.length * 0.25)) {
    throw new Error(`${missing.length} מתוך ${staff.length} חברי צוות לא נמצאו בשרת. כנראה שרשימת החברים לא נטענה, ולכן לא הוסר אף אחד. לבדוק ידנית.`);
  }
  const notes: string[] = [];
  for (const s of missing) {
    const note = await markDeparted(client, guild, s.discordId, gw, { live: false });
    if (note) notes.push(note);
  }
  return notes;
}

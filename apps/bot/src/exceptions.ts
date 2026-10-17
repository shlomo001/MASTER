import { OverwriteType, PermissionFlagsBits, type Client, type GuildChannel } from "discord.js";
import { getSettings } from "@ng/core";
import { reportError } from "./errors.js";

const REASON = "staff bot: tag the exceptions role in the exceptions channel";

/**
 * הבוט צריך לתייג את רול החריגים גם אם הרול לא מוגדר "ניתן לתיוג".
 * לפי דיסקורד, מי שיש לו Manage Roles בערוץ (overwrite) יכול להעניק בו כל הרשאה:
 * אז קודם Manage Roles לבוט בערוץ הזה, ואחר כך Mention Everyone. רק ההרשאה של הבוט עצמו, ורק בערוץ הזה.
 * הבוט עצמו מתייג רק את הרול שהוגדר, אף פעם לא @everyone.
 */
export async function ensureMentionPermission(ch: GuildChannel): Promise<void> {
  const me = ch.guild.members.me!;
  if (ch.permissionsFor(me)?.has(PermissionFlagsBits.MentionEveryone)) return;
  await ch.permissionOverwrites.edit(me.id, { ManageRoles: true }, { type: OverwriteType.Member, reason: REASON });
  await ch.permissionOverwrites.edit(me.id, { MentionEveryone: true }, { type: OverwriteType.Member, reason: REASON });
}

/** בעלייה ואחרי /config exceptions: מוודא את הרשאת התיוג בערוץ החריגים (אם הוגדר). לא זורק. */
export async function prepareExceptionsChannel(client: Client): Promise<string | null> {
  const { exceptionsChannelId, exceptionsRoleId } = await getSettings();
  if (!exceptionsChannelId || !exceptionsRoleId) return null;
  try {
    const ch = await client.channels.fetch(exceptionsChannelId);
    if (!ch || !("permissionOverwrites" in ch)) throw new Error(`ערוץ החריגים ${exceptionsChannelId} לא נמצא או שאין גישה`);
    await ensureMentionPermission(ch as GuildChannel);
    return null;
  } catch (e) {
    await reportError("ערוץ החריגים: הרשאת תיוג", e);
    return (e as Error).message;
  }
}

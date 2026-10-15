import type { Guild, GuildMember, TextChannel } from "discord.js";
import { prisma } from "@ng/db";
import { notifyOnce } from "@ng/core";
import { findRoleAddEntry } from "./detect.js";
import { reportError } from "./errors.js";

/** הודעת הפתיחה בחדר אישי חדש. הנוסח של הצוות, תו בתו (כולל הרווחים), ובסוף תיוג של חבר הצוות החדש. */
export function welcomeText(memberId: string): string {
  return [
    "# ברוך הבא לצוות השרת",
    "",
    "**אם את/ה צריך/צריכה עזרה בכל נושא **",
    "",
    "**שאלה בעיה או משהו שלא ברור לך**",
    "",
    " **אנחנו פה בשבילך.**",
    "",
    "**אל תהסס/י לפנות אליי בפרטי.**",
    "",
    "**אין שאלה טיפשית  עדיף לשאול ולהבין.**",
    "",
    "**זמין לכל דבר שצריך**",
    "",
    "",
    `<@${memberId}>`,
  ].join("\n");
}

/**
 * שולח את הודעת הפתיחה בחדר האישי שנפתח עכשיו, בשם ובתמונה של מי שצירף אותו (Webhook).
 * פעם אחת לכל צירוף לצוות. מי שצירף: מבצע הצירוף במערכת (פקודה / אתר), ואם הרול ניתן ידנית: יומן הביקורת של דיסקורד.
 * בלי הרשאת Webhooks או בלי שולח ידוע, הבוט שולח את אותו נוסח בעצמו. לא זורק.
 */
export async function welcomeNewRoom(guild: Guild, channel: TextChannel, member: GuildMember, rankRoleId: string | null): Promise<void> {
  try {
    const add = await prisma.auditLog.findFirst({ where: { action: "staff.add", target: member.id }, orderBy: { createdAt: "desc" } });
    // מפתח לפי הצירוף: חדר שנפתח מחדש לא שולח שוב, מי שחוזר לצוות מקבל שוב
    if (!(await notifyOnce(`welcome:${member.id}:${add?.id ?? "-"}`))) return;
    // ייבוא של מי שכבר בצוות (/sync): הוא לא חדש, אז אין הודעת פתיחה
    if ((add?.payload as { via?: string } | null)?.via === "import") return;

    let byId = add && add.actor !== "system" ? add.actor : null;
    if (!byId && rankRoleId) byId = (await findRoleAddEntry(guild, member.id, rankRoleId))?.executorId ?? null;
    const by = byId && byId !== guild.client.user?.id ? await guild.members.fetch(byId).catch(() => null) : null;

    const message = { content: welcomeText(member.id), allowedMentions: { users: [member.id] } };
    if (by && !by.user.bot) {
      try {
        const hook = await channel.createWebhook({ name: "New Gamers Staff", reason: "staff bot: welcome message" });
        try {
          await hook.send({ ...message, username: by.displayName.slice(0, 80), avatarURL: by.displayAvatarURL() });
          return;
        } finally {
          // ה-Webhook זמני: נמחק מיד, כדי שהטוקן שלו לא יישאר בחדר. אם המחיקה נכשלה, מדווחים כדי למחוק ידנית
          await hook.delete("staff bot: welcome sent").catch((e) =>
            reportError(`Webhook זמני לא נמחק בחדר <#${channel.id}> (למחוק ידנית: הגדרות החדר ← Integrations)`, e));
        }
      } catch (e) {
        await reportError(`הודעת פתיחה בשם ${by.displayName} · <@${member.id}> (נשלחה מהבוט במקום)`, e);
      }
    }
    await channel.send(message);
  } catch (e) {
    await reportError(`הודעת פתיחה · <@${member.id}>`, e);
  }
}

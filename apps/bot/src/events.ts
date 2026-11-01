import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
  type ButtonInteraction, type Client, type Guild, type GuildMember, type PartialGuildMember,
} from "discord.js";
import { prisma } from "@ng/db";
import { assertCanActOn,
  activeBlacklist, addStaff, audit, day, extractNiceName, getSettings, NgError, setRank, untilText, type Actor, type DiscordGateway,
  type PromoActivityCheck,
} from "@ng/core";
import { detectDates, findRoleAddEntry } from "./detect.js";
import { selfRoleChanges } from "./lock.js";
import { expelMember, removeRankRoles } from "./removal.js";
import { can } from "./access.js";
import { reconcileRank } from "./reconcile.js";
import { approvalPing } from "./approvals.js";
import { brandEmbed, filesIfMissing, replyEmbed, withBrandFiles } from "./brand.js";
import { EmbedBuilder } from "discord.js";

/** כמה לחכות לפני שמחליטים שמי שאיבד רול דרגה באמת הוסר (ולא באמצע החלפת רול ידנית). */
const REMOVAL_GRACE_MS = 15_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
import { env } from "./env.js";

const SYSTEM: Actor = { id: "system", source: "DISCORD" };

/** רול דרגה נוסף/הוסר ידנית בדיסקורד ← התאמת ה-DB והחלת כינוי וחדר. */
export async function onMemberUpdate(
  oldM: GuildMember | PartialGuildMember,
  newM: GuildMember,
  gw: DiscordGateway,
) {
  if (newM.guild.id !== env.guildId() || newM.user.bot) return;
  // השינוי נעשה על ידי הבוט עצמו (פקודה / סנכרון), והלוגיקה כבר רצה שם
  if (selfRoleChanges.isRecent(newM.id)) return;
  const ranks = await prisma.rankConfig.findMany({ where: { roleId: { not: null } }, orderBy: { level: "desc" } });
  const hadIds = new Set(oldM.roles?.cache.keys() ?? []);
  const added = ranks.filter((r) => newM.roles.cache.has(r.roleId!) && !hadIds.has(r.roleId!));
  const lostAny = ranks.some((r) => hadIds.has(r.roleId!) && !newM.roles.cache.has(r.roleId!));
  const stillHas = ranks.filter((r) => newM.roles.cache.has(r.roleId!));

  const staff = await prisma.staffMember.findUnique({ where: { discordId: newM.id } });

  if (added.length) {
    const target = added[0]!; // הגבוהה ביותר מבין שנוספו
    if (env.dryRun()) return console.log(`[dry-run] ${newM.id} got rank role ${target.key}`);
    if (!staff || staff.status === "REMOVED") {
      // ברשימה השחורה: לא נכנס לצוות, הרול יורד, ההנהלה מקבלת התראה
      const bl = await activeBlacklist(newM.id);
      if (bl) {
        const ok = await removeRankRoles(newM, ranks.map((r) => r.roleId!), "staff bot: blacklisted");
        await gw.alert({
          tone: "danger",
          title: "⛔ ניסיון צירוף של משתמש חסום",
          description: `<@${newM.id}> קיבל את הרול **${target.displayName}**, אך הוא רשום ברשימה השחורה.`,
          fields: [
            { name: "רשומה", value: `#${bl.number}`, inline: true },
            { name: "בתוקף", value: untilText(bl.expiresAt), inline: true },
            { name: "סיבה", value: bl.reason },
            { name: "טיפול", value: ok ? "הרול הוסר, והמשתמש לא צורף לצוות." : "⚠️ לא ניתן היה להסיר את הרול. הפרטים בערוץ השגיאות." },
          ],
        });
        return;
      }
      // הרול ניתן עכשיו: תאריך הדרגה = עכשיו. תאריך הכניסה = פתיחת החדר האישי אם כבר קיים.
      const niceName = extractNiceName(newM.displayName);
      const dates = await detectDates(newM, target, { live: true, niceName });
      const { member } = await addStaff(SYSTEM, {
        discordId: newM.id, niceName, rankKey: target.key,
        joinedAt: dates.joinedAt, personalChannelId: dates.personalChannelId,
      }, gw);
      await gw.alert({
        tone: "success",
        title: "🆕 צירוף לצוות",
        description: `<@${newM.id}> צורף לצוות בדרגת **${target.displayName}**, לאחר שקיבל את רול הדרגה.`,
        fields: [{ name: "תאריך כניסה", value: day(member.joinedAt), inline: true }],
      });
    } else if (staff.rankKey !== target.key) {
      try {
        // הרול כבר ניתן ידנית: לא חוסמים, אבל מי שקידם מקבל הודעה אם האדם לא היה פעיל
        const r = await setRank(SYSTEM, newM.id, target.key, gw, { skipPermission: true, confirmInactive: true });
        if (r.inactive) await warnInactivePromotion(newM, target, r.inactive, gw);
      } catch (e) {
        if (!(e instanceof NgError) || e.code !== "FORBIDDEN") throw e;
        // עיכוב דרגה: הסנכרון מחזיר את רול הדרגה שבמערכת
        await gw.syncMember(newM.id);
        await gw.alert({
          tone: "warning",
          title: "⏸️ קידום נחסם",
          description: `<@${newM.id}> קיבל את הרול **${target.displayName}**, אך הקידום שלו מעוכב.`,
          fields: [{ name: "פרטי העיכוב", value: e.message }, { name: "טיפול", value: "הרול הוחזר לדרגה הקודמת." }],
        });
        return;
      }
      await audit(SYSTEM, "role.detected", newM.id, { rank: target.key });
    } else {
      await gw.syncMember(newM.id);
    }
    return;
  }

  // הורידו רול דרגה אבל נשאר לו רול דרגה אחר: הדרגה מתעדכנת לפי מה שנשאר (זו לא הסרה מהצוות)
  if (lostAny && stillHas.length > 0 && staff && staff.status !== "REMOVED") {
    if (env.dryRun()) return console.log(`[dry-run] ${newM.id} lost a rank role, still has another`);
    if (await reconcileRank(newM.guild, newM.id)) await gw.syncMember(newM.id);
    return;
  }

  if (lostAny && stillHas.length === 0 && staff && staff.status !== "REMOVED") {
    if (env.dryRun()) return console.log(`[dry-run] ${newM.id} lost all rank roles`);
    // אולי מחליפים לו רול ידנית (הסירו את הישן ועוד לא נתנו את החדש). בודקים שוב אחרי המתנה.
    await sleep(REMOVAL_GRACE_MS);
    const fresh = await newM.guild.members.fetch({ user: newM.id, force: true }).catch(() => null);
    if (fresh && ranks.some((r) => fresh.roles.cache.has(r.roleId!))) return;
    const current = await prisma.staffMember.findUnique({ where: { id: staff.id } });
    if (!current || current.status === "REMOVED") return;
    await prisma.staffMember.update({ where: { id: staff.id }, data: { status: "REMOVED" } });
    await audit(SYSTEM, "staff.remove", newM.id, { via: "role-removed" });
    // הוצאה מלאה גם כשהרול הורד ידנית: כל הרולים יורדים ו-Kick
    const notes = await expelMember(newM.guild, newM.id, "staff bot: rank role removed");
    await gw.alert({
      tone: "danger",
      title: "📤 הסרה מהצוות",
      description: `רול הדרגה של <@${newM.id}> הוסר, ולכן הוא הוסר מהצוות.`,
      fields: [{ name: "טיפול", value: notes.length ? `⚠️ ${notes.join("\n")}` : "כל הרולים הוסרו, והמשתמש הוצא מהשרת." }],
    });
    await promptChannelDecision(newM.client, newM.id);
  }
}

/** ערוץ ההתראות של ההנהלה, אם הוגדר ונגיש. */
async function alertChannel(client: Client) {
  const chId = env.alertChannelId();
  if (!chId) return null;
  // Dry-Run: לא שולחים כלום לערוצים
  if (env.dryRun()) return console.log("[dry-run] alert channel message skipped"), null;
  const alert = await client.channels.fetch(chId).catch(() => null);
  return alert?.isTextBased() && "send" in alert ? alert : null;
}

/**
 * מה קורה לחדר האישי אחרי הסרה מהצוות.
 * נחסם ברשימה השחורה: החדר נמחק מיד, וההנהלה מקבלת הודעה (בלי כפתורים).
 * הסרה רגילה: שאלה להנהלה עם כפתורים. מחזיר משפט קצר למי שביצע את ההסרה.
 */
export async function roomAfterRemoval(client: Client, guild: Guild, discordId: string, actor: Actor, blacklisted: boolean): Promise<string> {
  if (!blacklisted) {
    await promptChannelDecision(client, discordId);
    return "נשלחה להנהלה שאלה מה לעשות עם החדר האישי.";
  }
  const staff = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!staff?.personalChannelId) return "לא היה לו חדר אישי.";
  let result: string;
  try {
    result = await applyChannelDecision(guild, discordId, "delete", actor);
  } catch (e) {
    console.error("[room] delete after blacklist failed:", e);
    await promptChannelDecision(client, discordId);
    return "מחיקת החדר האישי נכשלה, ונשלחה להנהלה שאלה מה לעשות איתו.";
  }
  if (result !== "החדר נמחק.") return "החדר האישי כבר לא קיים.";
  const alert = await alertChannel(client);
  await alert?.send(withBrandFiles({
    embeds: [brandEmbed({
      tone: "neutral",
      title: "🗑️ החדר האישי נמחק",
      description: `<@${discordId}> (**${staff.niceName}**) נחסם ברשימה השחורה, ולכן החדר האישי שלו נמחק.`,
    })],
    allowedMentions: { parse: [] },
  }));
  return "החדר האישי נמחק.";
}

/** שואל את ההנהלה מה לעשות עם החדר האישי. */
export async function promptChannelDecision(client: Client, discordId: string) {
  const staff = await prisma.staffMember.findUnique({ where: { discordId } });
  if (!staff) return;
  const alert = await alertChannel(client);
  if (!alert) return;
  const hasCh = !!staff.personalChannelId;
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`chan:archive:${discordId}`).setLabel("ארכוב").setStyle(ButtonStyle.Primary).setDisabled(!hasCh),
    new ButtonBuilder().setCustomId(`chan:delete:${discordId}`).setLabel("מחיקה").setStyle(ButtonStyle.Danger).setDisabled(!hasCh),
    new ButtonBuilder().setCustomId(`chan:keep:${discordId}`).setLabel("להשאיר").setStyle(ButtonStyle.Secondary),
  );
  await alert.send(withBrandFiles({
    embeds: [brandEmbed({
      tone: "neutral",
      title: "📁 חדר אישי של חבר צוות שהוסר",
      description: `<@${discordId}> (**${staff.niceName}**) הוסר מהצוות.\n${hasCh ? `מה לעשות עם החדר האישי <#${staff.personalChannelId}>?` : "לחבר הצוות לא היה חדר אישי."}`,
    })],
    components: [row], ...(await approvalPing()),
  }));
}

export type ChannelAction = "archive" | "delete" | "keep";

/**
 * ההחלטה על החדר האישי של מי שהוסר. משמש את הכפתורים בדיסקורד ואת האתר (דרך התור).
 * מחזיר מה נעשה. זורק NgError אם אין קטגוריית ארכיון.
 */
export async function applyChannelDecision(guild: Guild, discordId: string, action: ChannelAction, actor: Actor): Promise<string> {
  const staff = await prisma.staffMember.findUnique({ where: { discordId } });
  // רק חדר של מי שהוסר מהצוות. חבר צוות פעיל (למשל שחזר בינתיים) נשאר עם החדר שלו
  if (action !== "keep" && staff?.status !== "REMOVED") throw new NgError("אפשר להחליט על החדר רק של מי שכבר הוסר מהצוות.", "CONFLICT");
  if (env.dryRun() && action !== "keep") {
    console.log(`[dry-run] personal room of ${discordId}: would ${action}`);
    return `[dry-run] החדר לא שונה (היה: ${action === "delete" ? "נמחק" : "מועבר לארכיון"}).`;
  }
  const ch = staff?.personalChannelId ? await guild.channels.fetch(staff.personalChannelId).catch(() => null) : null;
  let result = "החדר נשאר כמו שהוא.";
  if (ch && action === "delete") {
    await ch.delete("הוסר מהצוות");
    await prisma.staffMember.update({ where: { id: staff!.id }, data: { personalChannelId: null } });
    result = "החדר נמחק.";
  } else if (ch && action === "archive") {
    const cat = (await getSettings()).archiveCategoryId;
    if (!cat) throw new NgError("לא הוגדרה קטגוריית ארכיון (archiveCategoryId בהגדרות).");
    if ("setParent" in ch) await ch.setParent(cat, { lockPermissions: true });
    result = "החדר הועבר לארכיון.";
  }
  await audit(actor, `channel.${action}`, discordId);
  return result;
}

export async function handleChannelButton(i: ButtonInteraction) {
  const [, action, discordId] = i.customId.split(":");
  if (!(await can(i.member as GuildMember | null, "staff.remove"))) {
    return i.reply(withBrandFiles({ embeds: [replyEmbed("channel.decide", "❌ אין לך הרשאה להחליט על החדר.")], flags: MessageFlags.Ephemeral }));
  }
  // אישור קבלה לדיסקורד לפני העבודה (מחיקה / העברת חדר לוקחות זמן)
  await i.deferUpdate();
  try {
    // אותו כלל דרגות כמו באתר
    await assertCanActOn({ id: i.user.id, source: "DISCORD" }, discordId!);
    const result = await applyChannelDecision(i.guild!, discordId!, action as ChannelAction, { id: i.user.id, source: "DISCORD" });
    // ההודעה נשארת, ומתווספת לה ההחלטה
    const base = i.message.embeds[0]
      ? EmbedBuilder.from(i.message.embeds[0])
      : brandEmbed({ tone: "neutral", title: "📁 חדר אישי", description: i.message.content || "-" });
    await i.editReply({
      content: "", embeds: [base.setColor(0x57f287).addFields({ name: "✅ החלטה", value: `${result}\nעל ידי <@${i.user.id}>` })],
      components: [], files: filesIfMissing(i.message),
    });
  } catch (e) {
    await i.followUp(withBrandFiles({ embeds: [replyEmbed("channel.decide", `❌ ${(e as Error).message}`)], flags: MessageFlags.Ephemeral as const }));
  }
}

/**
 * קידום ידני (רול שניתן בדיסקורד) של מי שלא היה פעיל בשבועות האחרונים:
 * הודעה פרטית למי שנתן את הרול. אם לא ידוע מי נתן, או שה-DM חסום: לערוץ ההתראות.
 */
async function warnInactivePromotion(
  member: GuildMember,
  rank: { roleId: string | null; displayName: string },
  check: PromoActivityCheck,
  gw: DiscordGateway,
) {
  const entry = rank.roleId ? await findRoleAddEntry(member.guild, member.id, rank.roleId) : null;
  const by = entry?.executorId && entry.executorId !== member.client.user.id ? entry.executorId : null;
  const details = check.text || "אין פירוט";
  const notice = {
    tone: "warning" as const,
    title: "⚠️ קידום של מי שלא היה פעיל",
    description: `קידמת את <@${member.id}> ל**${rank.displayName}**, אבל הוא לא היה פעיל ב-${check.required} השבועות האחרונים.
הקידום נשמר. אם זה לא היה מכוון, אפשר להחזיר עם \`/staff setrank\`.`,
    fields: [{ name: "פעילות", value: details }],
  };
  const sent = by ? await gw.dm(by, notice) : false;
  if (!sent) {
    await gw.alert({
      ...notice,
      description: `<@${member.id}> קודם ל**${rank.displayName}** דרך רול בדיסקורד${by ? ` על ידי <@${by}> (ההודעה הפרטית אליו לא נמסרה)` : ""}, אבל לא היה פעיל ב-${check.required} השבועות האחרונים.`,
    });
  }
}

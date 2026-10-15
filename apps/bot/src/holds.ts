import {
  EmbedBuilder, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction,
} from "discord.js";
import { prisma } from "@ng/db";
import {
  activeBlacklist, addRankHold, addToBlacklist, DURATIONS, formatDate, liftBlacklist, liftRankHold, listBlacklist,
  listRankHolds, NgError, parseRequestDate, rankTimeline, resolveExpiry, untilText,
  type Actor, type DiscordGateway, type Duration,
} from "@ng/core";
import { removalText, removeAndExpel } from "./staffRemoval.js";

type Reply = string | { content?: string; embeds?: EmbedBuilder[] };

const DURATION_CHOICES = DURATIONS.map((d) => ({ name: d.name, value: d.value }));

/** רשימה שחורה ועיכוב דרגה. אפשרויות חובה קודם (דרישה של דיסקורד). */
export function holdCommandBuilders() {
  return [
    new SlashCommandBuilder().setName("blacklist").setDescription("רשימה שחורה: חסימה מהצוות (לא מהשרת)")
      .addSubcommand((s) => s.setName("add").setDescription("הוספה לרשימה השחורה")
        .addStringOption((o) => o.setName("duration").setDescription("לכמה זמן").setRequired(true).addChoices(...DURATION_CHOICES))
        .addStringOption((o) => o.setName("reason").setDescription("סיבה").setRequired(true).setMaxLength(300))
        .addUserOption((o) => o.setName("user").setDescription("המשתמש (אם הוא בשרת)"))
        .addStringOption((o) => o.setName("user_id").setDescription("או: Discord ID, גם של מי שלא בשרת (קליק ימני ← Copy User ID)"))
        .addIntegerOption((o) => o.setName("days").setDescription("מותאם: מספר ימים").setMinValue(1))
        .addStringOption((o) => o.setName("until").setDescription("מותאם: עד תאריך, למשל 1.12.2026")))
      .addSubcommand((s) => s.setName("remove").setDescription("הורדה מהרשימה השחורה, גם לפני שהזמן נגמר")
        .addStringOption((o) => o.setName("entry").setDescription("בחר מהרשימה").setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName("why").setDescription("סיבת ההורדה")))
      .addSubcommand((s) => s.setName("list").setDescription("טבלת הרשימה השחורה עם זמנים"))
      .addSubcommand((s) => s.setName("check").setDescription("האם משתמש ברשימה השחורה")
        .addUserOption((o) => o.setName("user").setDescription("המשתמש"))
        .addStringOption((o) => o.setName("user_id").setDescription("או: מספר המשתמש בדיסקורד"))),

    new SlashCommandBuilder().setName("rankhold").setDescription("עיכוב דרגה: חסימת קידום לזמן מוגדר")
      .addSubcommand((s) => s.setName("add").setDescription("עיכוב קידום")
        .addUserOption((o) => o.setName("user").setDescription("חבר הצוות").setRequired(true))
        .addStringOption((o) => o.setName("duration").setDescription("לכמה זמן").setRequired(true).addChoices(...DURATION_CHOICES))
        .addStringOption((o) => o.setName("reason").setDescription("סיבה (נשלחת לו בהודעה פרטית)").setRequired(true).setMaxLength(300))
        .addIntegerOption((o) => o.setName("days").setDescription("מותאם: מספר ימים").setMinValue(1))
        .addStringOption((o) => o.setName("until").setDescription("מותאם: עד תאריך, למשל 1.12.2026")))
      .addSubcommand((s) => s.setName("remove").setDescription("הסרת עיכוב, גם לפני שהזמן נגמר")
        .addStringOption((o) => o.setName("entry").setDescription("בחר מהרשימה").setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName("why").setDescription("סיבת ההסרה")))
      .addSubcommand((s) => s.setName("list").setDescription("טבלת המעוכבים עם זמנים")),
  ];
}

/** תאריך הסיום מהאפשרויות duration / days / until של הפקודה. */
export function expiryFrom(i: ChatInputCommandInteraction): Date | null {
  const untilStr = i.options.getString("until");
  const until = untilStr ? parseRequestDate(untilStr) : null;
  if (untilStr && !until) throw new NgError("תאריך לא תקין. דוגמה: 1.12.2026");
  return resolveExpiry({ duration: i.options.getString("duration") as Duration, days: i.options.getInteger("days"), until });
}

/**
 * המשתמש מ-user (מהשרת) או מ-user_id (מספר משתמש, גם של מי שלא בשרת).
 * ה-ID נבדק מול דיסקורד, כדי שטעות הקלדה לא תחסום מספר שלא קיים.
 */
async function resolveTarget(i: ChatInputCommandInteraction): Promise<{ id: string; name: string }> {
  const u = i.options.getUser("user")
    ?? await (async () => {
      const raw = i.options.getString("user_id");
      if (!raw) throw new NgError("צריך לבחור user או לכתוב user_id (מספר המשתמש בדיסקורד)");
      const id = raw.match(/\d{17,20}/)?.[0];
      if (!id) throw new NgError("user_id צריך להיות מספר של 17-20 ספרות. מעתיקים אותו בקליק ימני על המשתמש ← Copy User ID (צריך Developer Mode)");
      const user = await i.client.users.fetch(id).catch(() => null);
      if (!user) throw new NgError(`אין בדיסקורד משתמש עם ה-ID ${id}. כדאי לבדוק שהמספר הועתק נכון`);
      return user;
    })();
  return { id: u.id, name: u.globalName ?? u.username };
}

/** "<@id> שם · `id`" כדי שגם מי שלא בשרת יזוהה. */
const who = (id: string, name?: string | null) => `<@${id}>${name ? ` ${name}` : ""} · \`${id}\``;

/** מהרשימה מגיע discordId. אפשר גם להקליד מספר רשומה (#3) או מספר משתמש. */
async function entryId(i: ChatInputCommandInteraction, kind: "blacklist" | "rankhold"): Promise<string> {
  const raw = i.options.getString("entry")!.trim();
  const id = raw.match(/\d{17,20}/)?.[0];
  if (id) return id;
  const num = raw.match(/^#?(\d{1,7})$/)?.[1];
  if (num) {
    const found = kind === "blacklist"
      ? (await prisma.blacklist.findUnique({ where: { number: Number(num) } }))?.discordId
      : (await prisma.rankHold.findUnique({ where: { number: Number(num) }, include: { staff: true } }))?.staff.discordId;
    if (found) return found;
  }
  throw new NgError("לא מצאתי. בחר מהרשימה שנפתחת");
}

export async function routeHolds(key: string, i: ChatInputCommandInteraction, actor: Actor, gw: DiscordGateway): Promise<Reply | null> {
  switch (key) {
    case "blacklist.add": {
      const { id, name } = await resolveTarget(i);
      // קודם חסימה, כשהוא עוד בצוות (עם הדרגה שלו). אם הוא בצוות: אחר כך הסרה מלאה ו-Kick
      const e = await addToBlacklist(actor, id, i.options.getString("reason")!, expiryFrom(i), { name });
      const head = `⛔ ${who(id, name)} נוסף לרשימה השחורה (#${e.number}) ${untilText(e.expiresAt)}.`;
      if (!e.staffRank) return head;
      return `${head}\n${removalText(id, await removeAndExpel(i, actor, id, true))}`;
    }
    case "blacklist.remove": {
      const id = await entryId(i, "blacklist");
      const e = await liftBlacklist(actor, id, i.options.getString("why") ?? undefined);
      return `✅ <@${id}> הורד מהרשימה השחורה (#${e.number}). אפשר להכניס אותו לצוות.`;
    }
    case "blacklist.list": return blacklistTable();
    case "blacklist.check": {
      const { id, name } = await resolveTarget(i);
      const [e, past] = await Promise.all([
        activeBlacklist(id),
        prisma.blacklist.count({ where: { discordId: id } }),
      ]);
      if (!e) return `✅ ${who(id, name)} לא ברשימה השחורה.${past ? ` (היו לו ${past} חסימות בעבר)` : ""}`;
      return `⛔ ${who(id, name)} ברשימה השחורה (#${e.number}) ${untilText(e.expiresAt)}${left(e.expiresAt)}\nסיבה: ${e.reason} · נחסם ${formatDate(e.createdAt)} על ידי <@${e.by}>`;
    }
    case "rankhold.add": {
      const user = i.options.getUser("user")!;
      const h = await addRankHold(actor, user.id, i.options.getString("reason")!, expiryFrom(i), gw);
      return `⏸️ הקידום של <@${user.id}> מעוכב (#${h.number}) ${untilText(h.expiresAt)}. נשלחה לו הודעה פרטית.`;
    }
    case "rankhold.remove": {
      const id = await entryId(i, "rankhold");
      await liftRankHold(actor, id, i.options.getString("why") ?? undefined, gw);
      return `▶️ עיכוב הקידום של <@${id}> הוסר. הוא שוב בחישוב הזכאות לקידום.`;
    }
    case "rankhold.list": return holdsTable();
    case "promo.track": return trackEmbed(i.options.getUser("user")!.id);
  }
  return null;
}

const left = (expiresAt: Date | null) => {
  if (!expiresAt) return "";
  const d = Math.max(0, Math.ceil((+expiresAt - Date.now()) / 86_400_000));
  return ` · נשארו ${d} ${d === 1 ? "יום" : "ימים"}`;
};

function table(title: string, empty: string, rows: string[]): Reply {
  if (!rows.length) return empty;
  const embeds: EmbedBuilder[] = [];
  let chunk: string[] = [];
  const flush = () => {
    if (!chunk.length) return;
    embeds.push(new EmbedBuilder().setTitle(embeds.length ? `${title} (המשך)` : title).setDescription(chunk.join("\n\n")));
    chunk = [];
  };
  for (const r of rows) {
    if ([...chunk, r].join("\n\n").length > 3900) flush();
    chunk.push(r);
  }
  flush();
  return { embeds: embeds.slice(0, 10) };
}

async function blacklistTable(): Promise<Reply> {
  const [rows, ranks] = await Promise.all([listBlacklist(), prisma.rankConfig.findMany()]);
  const rankName = (k: string) => ranks.find((r) => r.key === k)?.displayName ?? k;
  return table(`⛔ רשימה שחורה (${rows.length})`, "הרשימה השחורה ריקה.", rows.map((r) =>
    `**#${r.number}** ${who(r.discordId, r.name)}${r.staffRank ? ` · היה ${rankName(r.staffRank)}` : ""}\n`
    + `⏳ ${untilText(r.expiresAt)}${left(r.expiresAt)} · מאז ${formatDate(r.createdAt)} · על ידי <@${r.by}>\nסיבה: ${r.reason}`));
}

async function holdsTable(): Promise<Reply> {
  const rows = await listRankHolds();
  return table(`⏸️ עיכובי דרגה (${rows.length})`, "אין עיכובי דרגה פעילים.", rows.map((r) =>
    `**#${r.number}** <@${r.discordId}> ${r.niceName} · ${r.rankName}\n`
    + `⏳ ${untilText(r.expiresAt)}${left(r.expiresAt)} · מאז ${formatDate(r.createdAt)} · על ידי <@${r.by}>\nסיבה: ${r.reason}`));
}

async function trackEmbed(discordId: string): Promise<Reply> {
  const t = await rankTimeline(discordId);
  const lines = t.segments.map((s) =>
    `${s.current ? "➡️" : "•"} **${s.rankName}** · ${formatDate(s.from)} ← ${s.to ? formatDate(s.to) : "היום"} · ${s.days} ימים`);
  const p = t.promo;
  const next = !p.nextRankName
    ? "בדרגה הגבוהה ביותר"
    : `${p.nextRankName} · ${p.daysLeft ? `עוד ${p.daysLeft} ימים בדרגה (מ-${formatDate(p.eligibleAt)})` : `עבר את זמן המינימום (${p.minDays} ימים)`}`
      + (p.note ? `\n⚠️ ${p.note}` : "") + (p.earlyNote ? `\n-# ${p.earlyNote}.` : "");
  const blockers = p.blockers.length
    ? p.blockers.map((b) => `• ${b}`).join("\n")
    : p.nextRankName ? (p.daysLeft ? "רק הזמן בדרגה" : "✅ כלום, זכאי לקידום") : "-";
  return {
    embeds: [new EmbedBuilder().setTitle(`📈 מעקב דרגה · ${t.niceName}`)
      .setDescription(lines.join("\n") || "אין היסטוריה")
      .addFields(
        { name: "בצוות מאז", value: formatDate(t.joinedAt), inline: true },
        { name: "בדרגה הנוכחית", value: `${p.daysInRank} ימים`, inline: true },
        { name: "קידום הבא", value: next },
        { name: "מה חוסם", value: blockers.slice(0, 1024) },
      )],
  };
}

/** רשימה נפתחת: רק מי שחסום / מעוכב עכשיו. */
export async function holdsAutocomplete(i: AutocompleteInteraction): Promise<boolean> {
  const kind = i.commandName;
  if ((kind !== "blacklist" && kind !== "rankhold") || i.options.getSubcommand(false) !== "remove") return false;
  const typed = i.options.getFocused().toLowerCase();
  const rows = kind === "blacklist" ? await listBlacklist() : await listRankHolds();
  const name = (id: string, nice: string | null) => nice ?? i.guild?.members.cache.get(id)?.displayName ?? id;
  const choices = rows
    .map((r) => ({
      name: `#${r.number} · ${name(r.discordId, "name" in r ? r.name : r.niceName)} · ${untilText(r.expiresAt)} · ${r.reason}`.slice(0, 100),
      value: r.discordId,
    }))
    .filter((c) => !typed || c.name.toLowerCase().includes(typed))
    .slice(0, 25);
  await i.respond(choices.length ? choices : [{ name: kind === "blacklist" ? "הרשימה השחורה ריקה" : "אין עיכובים פעילים", value: "none" }]);
  return true;
}

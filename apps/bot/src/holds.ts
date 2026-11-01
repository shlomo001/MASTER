import {
  EmbedBuilder, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction, type Guild, type GuildMember,
} from "discord.js";
import { prisma } from "@ng/db";
import {
  addRankHold, blacklistCheck, addToBlacklist, DURATIONS, formatDate, liftBlacklist, liftRankHold, listBlacklist,
  listRankHolds, NgError, parseRequestDate, rankTimeline, resolveExpiry, setBlacklistLock, setRankHoldLock, untilText,
  type Actor, type DiscordGateway, type Duration,
} from "@ng/core";
import { can, roleLevelOf } from "./access.js";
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
        .addStringOption((o) => o.setName("notes").setDescription("הערות (אין? לכתוב xxx)").setRequired(true).setMaxLength(500))
        .addStringOption((o) => o.setName("approved_by").setDescription("Discord ID של מי שאישר").setRequired(true))
        .addUserOption((o) => o.setName("user").setDescription("המשתמש (אם הוא בשרת)"))
        .addStringOption((o) => o.setName("user_id").setDescription("או: Discord ID, גם של מי שלא בשרת (קליק ימני ← Copy User ID)"))
        .addIntegerOption((o) => o.setName("days").setDescription("מותאם: מספר ימים").setMinValue(1))
        .addStringOption((o) => o.setName("until").setDescription("מותאם: עד תאריך, למשל 1.12.2026"))
        .addBooleanOption((o) => o.setName("lock").setDescription("נעילה: רק מי שבדרגה שלך ומעלה יוכל להוריד")))
      .addSubcommand((s) => s.setName("remove").setDescription("הורדה מהרשימה השחורה, גם לפני שהזמן נגמר")
        .addStringOption((o) => o.setName("entry").setDescription("בחר מהרשימה").setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName("why").setDescription("סיבת ההורדה")))
      .addSubcommand((s) => s.setName("lock").setDescription("נעילת חסימה: רק מי שבדרגה שלך ומעלה יוכל להוריד")
        .addStringOption((o) => o.setName("entry").setDescription("בחר מהרשימה").setRequired(true).setAutocomplete(true)))
      .addSubcommand((s) => s.setName("unlock").setDescription("פתיחת חסימה נעולה")
        .addStringOption((o) => o.setName("entry").setDescription("בחר מהרשימה").setRequired(true).setAutocomplete(true)))
      .addSubcommand((s) => s.setName("list").setDescription("טבלת הרשימה השחורה עם זמנים"))
      .addSubcommand((s) => s.setName("check").setDescription("האם משתמש ברשימה השחורה, וחסימות קודמות")
        .addUserOption((o) => o.setName("user").setDescription("המשתמש"))
        .addStringOption((o) => o.setName("user_id").setDescription("או: Discord ID, גם של מי שלא בשרת"))),

    new SlashCommandBuilder().setName("rankhold").setDescription("עיכוב דרגה: חסימת קידום לזמן מוגדר")
      .addSubcommand((s) => s.setName("add").setDescription("עיכוב קידום")
        .addUserOption((o) => o.setName("user").setDescription("חבר הצוות").setRequired(true))
        .addStringOption((o) => o.setName("duration").setDescription("לכמה זמן").setRequired(true).addChoices(...DURATION_CHOICES))
        .addStringOption((o) => o.setName("reason").setDescription("סיבה (נשלחת לו בהודעה פרטית)").setRequired(true).setMaxLength(300))
        .addIntegerOption((o) => o.setName("days").setDescription("מותאם: מספר ימים").setMinValue(1))
        .addStringOption((o) => o.setName("until").setDescription("מותאם: עד תאריך, למשל 1.12.2026"))
        .addBooleanOption((o) => o.setName("lock").setDescription("נעילה: רק מי שבדרגה שלך ומעלה יוכל להוריד")))
      .addSubcommand((s) => s.setName("remove").setDescription("הסרת עיכוב, גם לפני שהזמן נגמר")
        .addStringOption((o) => o.setName("entry").setDescription("בחר מהרשימה").setRequired(true).setAutocomplete(true))
        .addStringOption((o) => o.setName("why").setDescription("סיבת ההסרה")))
      .addSubcommand((s) => s.setName("lock").setDescription("נעילת עיכוב: רק מי שבדרגה שלך ומעלה יוכל להסיר")
        .addStringOption((o) => o.setName("entry").setDescription("בחר מהרשימה").setRequired(true).setAutocomplete(true)))
      .addSubcommand((s) => s.setName("unlock").setDescription("פתיחת עיכוב נעול")
        .addStringOption((o) => o.setName("entry").setDescription("בחר מהרשימה").setRequired(true).setAutocomplete(true)))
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

/** נעילה כבר בהוספה (האפשרות lock): רק למי שמורשה לנעול */
async function lockOnAdd(i: ChatInputCommandInteraction, member: GuildMember, key: "blacklist.lock" | "rankhold.lock") {
  if (!i.options.getBoolean("lock")) return undefined;
  if (!(await can(member, key))) throw new NgError("אין לך הרשאה לנעול", "FORBIDDEN");
  return roleLevelOf(member);
}

/** "אישור": מזהה שהודבק בטופס, אחרי בדיקה מול דיסקורד */
async function approverId(i: ChatInputCommandInteraction): Promise<string> {
  const id = i.options.getString("approved_by")!.match(/\d{17,20}/)?.[0];
  if (!id) throw new NgError("approved_by צריך להיות Discord ID של 17-20 ספרות (קליק ימני על המשתמש ← Copy User ID)");
  if (!(await i.client.users.fetch(id).catch(() => null))) throw new NgError(`אין בדיסקורד משתמש עם ה-ID ${id}. כדאי לבדוק שהמספר הועתק נכון`);
  return id;
}

const LOCKED = " 🔒 נעול: רק מי שבדרגה שלך ומעלה יוכל להוריד.";

export async function routeHolds(
  key: string, i: ChatInputCommandInteraction, actor: Actor, gw: DiscordGateway, ctx: { guild: Guild; member: GuildMember },
): Promise<Reply | null> {
  const level = () => roleLevelOf(ctx.member);
  switch (key) {
    case "blacklist.add": {
      const { id, name } = await resolveTarget(i);
      const lock = await lockOnAdd(i, ctx.member, "blacklist.lock");
      const notes = i.options.getString("notes")!;
      const approvedBy = await approverId(i);
      // קודם חסימה, כשהוא עוד בצוות (עם הדרגה שלו). אם הוא בצוות: אחר כך הסרה מלאה ו-Kick
      const e = await addToBlacklist(actor, id, i.options.getString("reason")!, expiryFrom(i), { name, lock, notes, approvedBy });
      const head = `⛔ ${who(id, name)} נוסף לרשימה השחורה (#${e.number}) ${untilText(e.expiresAt)}.${lock ? LOCKED : ""}`;
      if (!e.staffRank) return head;
      return `${head}\n${removalText(id, await removeAndExpel(i, ctx.guild, actor, id, true, { newRole: "אזרח", reason: e.reason, notes }))}`;
    }
    case "blacklist.remove": {
      const id = await entryId(i, "blacklist");
      const e = await liftBlacklist(actor, id, i.options.getString("why") ?? undefined, level());
      return `✅ <@${id}> הורד מהרשימה השחורה (#${e.number}). אפשר להכניס אותו לצוות.`;
    }
    case "blacklist.lock": case "blacklist.unlock": {
      const id = await entryId(i, "blacklist");
      const locked = key === "blacklist.lock";
      const e = await setBlacklistLock(actor, id, locked, level());
      return locked ? `🔒 החסימה של <@${id}> (#${e.number}) נעולה.${LOCKED.replace(" 🔒 נעול:", "")}` : `🔓 החסימה של <@${id}> (#${e.number}) נפתחה.`;
    }
    case "blacklist.list": return blacklistTable();
    case "blacklist.check": return checkText(i);
    case "rankhold.add": {
      const user = i.options.getUser("user")!;
      const lock = await lockOnAdd(i, ctx.member, "rankhold.lock");
      const h = await addRankHold(actor, user.id, i.options.getString("reason")!, expiryFrom(i), gw, { lock });
      return `⏸️ הקידום של <@${user.id}> מעוכב (#${h.number}) ${untilText(h.expiresAt)}. נשלחה לו הודעה פרטית.${lock ? LOCKED : ""}`;
    }
    case "rankhold.remove": {
      const id = await entryId(i, "rankhold");
      await liftRankHold(actor, id, i.options.getString("why") ?? undefined, gw, level());
      return `▶️ עיכוב הקידום של <@${id}> הוסר. הוא שוב בחישוב הזכאות לקידום.`;
    }
    case "rankhold.lock": case "rankhold.unlock": {
      const id = await entryId(i, "rankhold");
      const locked = key === "rankhold.lock";
      const h = await setRankHoldLock(actor, id, locked, level());
      return locked ? `🔒 העיכוב של <@${id}> (#${h.number}) נעול.${LOCKED.replace(" 🔒 נעול:", "")}` : `🔓 העיכוב של <@${id}> (#${h.number}) נפתח.`;
    }
    case "rankhold.list": return holdsTable();
    case "promo.track": return trackEmbed(i.options.getUser("user")!.id);
  }
  return null;
}

const HISTORY_LABEL = { active: "פעילה", lifted: "הורדה", expired: "פג תוקף" } as const;

/**
 * בדיקה לפי משתמש או Discord ID: חסום עכשיו? ומה היה בעבר.
 * גם כשאין משתמש כזה בדיסקורד (חשבון שנמחק) מציגים מה שרשום אצלנו, עם אזהרה.
 */
async function checkText(i: ChatInputCommandInteraction): Promise<string> {
  const picked = i.options.getUser("user");
  let id = picked?.id;
  if (!id) {
    const raw = i.options.getString("user_id");
    if (!raw) throw new NgError("צריך לבחור user או לכתוב user_id (מספר המשתמש בדיסקורד)");
    id = raw.match(/(?<!\d)\d{17,20}(?!\d)/)?.[0];
    if (!id) throw new NgError("user_id צריך להיות מספר של 17-20 ספרות. מעתיקים אותו בקליק ימני על המשתמש ← Copy User ID (צריך Developer Mode)");
  }
  const [r, user, ranks] = await Promise.all([
    blacklistCheck(id),
    picked ?? i.client.users.fetch(id).catch(() => null),
    prisma.rankConfig.findMany(),
  ]);
  const rankName = (k: string | null) => (k ? ranks.find((x) => x.key === k)?.displayName ?? k : null);
  const name = r.name ?? (user ? user.globalName ?? user.username : null);
  if (!user && !r.history.length && !r.staff) {
    return `⚠️ אין בדיסקורד משתמש עם ה-ID ${id}, ואין עליו רישום. כדאי לבדוק שהמספר הועתק נכון.`;
  }
  const lines: string[] = [];
  const staff = r.staff ? ` · ${r.staff.status === "REMOVED" ? "היה " : ""}${rankName(r.staff.rankKey)}` : "";
  if (r.active) {
    const a = r.active;
    lines.push(`⛔ ${who(id, name ?? "משתמש")}${staff} **ברשימה השחורה** (#${a.number}) ${untilText(a.expiresAt)}${left(a.expiresAt)}${a.locked ? " · 🔒 נעול" : ""}`);
    lines.push(`סיבה: ${a.reason} · נחסם ${formatDate(a.createdAt)} על ידי <@${a.by}>`);
  } else {
    lines.push(`✅ ${who(id, name ?? "משתמש")}${staff} **לא ברשימה השחורה.**`);
  }
  if (!user) lines.push("⚠️ המשתמש לא נמצא בדיסקורד כרגע.");
  const past = r.history.filter((h) => h.status !== "active");
  if (past.length) {
    lines.push("", `**חסימות קודמות (${past.length}):**`);
    for (const h of past.slice(0, 5)) {
      const end = h.liftedAt ? formatDate(h.liftedAt) : h.expiresAt ? formatDate(h.expiresAt) : "-";
      const how = h.status === "lifted" ? ` · הורד על ידי <@${h.liftedBy}>${h.liftWhy ? `: ${h.liftWhy}` : ""}` : "";
      lines.push(`• #${h.number} ${HISTORY_LABEL[h.status]} · ${formatDate(h.createdAt)} עד ${end} · ${h.reason}${how}`);
    }
    if (past.length > 5) lines.push(`ועוד ${past.length - 5}. את כולן רואים באתר.`);
  }
  return lines.join("\n");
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
    `**#${r.number}**${r.locked ? " 🔒" : ""} ${who(r.discordId, r.name)}${r.staffRank ? ` · היה ${rankName(r.staffRank)}` : ""}\n`
    + `⏳ ${untilText(r.expiresAt)}${left(r.expiresAt)} · מאז ${formatDate(r.createdAt)} · על ידי <@${r.by}>\nסיבה: ${r.reason}`));
}

async function holdsTable(): Promise<Reply> {
  const rows = await listRankHolds();
  return table(`⏸️ עיכובי דרגה (${rows.length})`, "אין עיכובי דרגה פעילים.", rows.map((r) =>
    `**#${r.number}**${r.locked ? " 🔒" : ""} <@${r.discordId}> ${r.niceName} · ${r.rankName}\n`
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
  const sub = i.options.getSubcommand(false);
  if ((kind !== "blacklist" && kind !== "rankhold") || !["remove", "lock", "unlock"].includes(sub ?? "")) return false;
  const typed = i.options.getFocused().toLowerCase();
  const rows = kind === "blacklist" ? await listBlacklist() : await listRankHolds();
  const name = (id: string, nice: string | null) => nice ?? i.guild?.members.cache.get(id)?.displayName ?? id;
  const choices = rows
    .map((r) => ({
      name: `${r.locked ? "🔒 " : ""}#${r.number} · ${name(r.discordId, "name" in r ? r.name : r.niceName)} · ${untilText(r.expiresAt)} · ${r.reason}`.slice(0, 100),
      value: r.discordId,
    }))
    .filter((c) => !typed || c.name.toLowerCase().includes(typed))
    .slice(0, 25);
  await i.respond(choices.length ? choices : [{ name: kind === "blacklist" ? "הרשימה השחורה ריקה" : "אין עיכובים פעילים", value: "none" }]);
  return true;
}

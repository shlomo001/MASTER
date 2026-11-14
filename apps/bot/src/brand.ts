import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AttachmentBuilder, EmbedBuilder, type Client, type Message } from "discord.js";
import type { Notice, NoticeTone } from "@ng/core";
import { env } from "./env.js";

/** העיצוב האחיד של כל ההודעות של הבוט: כרטיס עם פס צבע, לוגו, חתימה ושעה. */
export const FOOTER_TEXT = "New Gamers | מערכת צוות";

export const TONE_COLORS: Record<NoticeTone, number> = {
  info: 0x5865f2, success: 0x57f287, warning: 0xfee75c, danger: 0xed4245, neutral: 0x99aab5,
};

/** הלוגו המונפש של הפרויקט. מצורף לכל הודעה, והכרטיס מפנה אליו. */
const BRAND_FILE = resolve(dirname(fileURLToPath(import.meta.url)), "../assets/brand.gif");
const BRAND_NAME = "brand.gif";

let image: string | null = null;
let file: Buffer | null = null;

/** תמונה מכתובת קבועה (בלי קובץ מצורף). */
export function setBrandImage(url: string | null) {
  image = url;
  file = null;
}

/** תמונה מקובץ: מצורפת לכל הודעה. */
export function useBrandFile(buf: Buffer) {
  file = buf;
  image = `attachment://${BRAND_NAME}`;
}

/** BRAND_IMAGE_URL גובר. אחרת הקובץ assets/brand.gif. אחרת הלוגו של השרת. */
export async function initBrand(client: Client) {
  if (process.env.BRAND_IMAGE_URL) {
    setBrandImage(process.env.BRAND_IMAGE_URL);
    return console.log("[brand] image: BRAND_IMAGE_URL");
  }
  if (existsSync(BRAND_FILE)) {
    useBrandFile(readFileSync(BRAND_FILE));
    return console.log(`[brand] image: assets/${BRAND_NAME} (${Math.round(file!.length / 1024)} KB, attached to each message)`);
  }
  const guild = await client.guilds.fetch(env.guildId()).catch(() => null);
  setBrandImage(guild?.iconURL({ size: 256 }) ?? null);
  console.log(`[brand] image: ${image ? "server icon" : "none"}`);
}

/** הקבצים שצריך לצרף להודעה חדשה כדי שהלוגו יופיע. */
export function brandFiles(): AttachmentBuilder[] {
  return file ? [new AttachmentBuilder(file, { name: BRAND_NAME })] : [];
}

/** בעריכת הודעה קיימת: מצרפים רק אם אין לה כבר את הלוגו (אחרת הוא יופיע פעמיים). */
export function filesIfMissing(message: Pick<Message, "attachments">): AttachmentBuilder[] {
  return [...message.attachments.values()].some((a) => a.name === BRAND_NAME) ? [] : brandFiles();
}

/** מוסיף להודעה חדשה את קובץ הלוגו, אם צריך. */
export function withBrandFiles<T extends object>(payload: T): T & { files?: AttachmentBuilder[] } {
  const files = brandFiles();
  return files.length ? { ...payload, files } : payload;
}

/** מוסיף לכרטיס קיים את הלוגו, החתימה והשעה, בלי לדרוס כותרת, צבע או שעה שכבר יש לו. */
export function decorate(e: EmbedBuilder, tone: NoticeTone = "info"): EmbedBuilder {
  const d = e.data;
  if (d.color === undefined) e.setColor(TONE_COLORS[tone]);
  if (image && !d.thumbnail) e.setThumbnail(image);
  if (!d.footer) e.setFooter({ text: FOOTER_TEXT, ...(image ? { iconURL: image } : {}) });
  if (!d.timestamp) e.setTimestamp(new Date());
  return e;
}

/** הודעה מובנית מה-core → כרטיס. */
export function brandEmbed(n: Notice): EmbedBuilder {
  const e = new EmbedBuilder().setTitle(n.title.slice(0, 256)).setColor(TONE_COLORS[n.tone]);
  if (n.description) e.setDescription(n.description.slice(0, 4096));
  if (n.fields?.length) {
    e.addFields(n.fields.slice(0, 25).map((f) => ({
      name: f.name.slice(0, 256), value: (f.value || "-").slice(0, 1024), ...(f.inline ? { inline: true } : {}),
    })));
  }
  return decorate(e, n.tone);
}

/** הודעה לשליחה (טקסט רגיל נשאר טקסט). */
export function toPayload(m: string | Notice): { content?: string; embeds?: EmbedBuilder[]; files?: AttachmentBuilder[] } {
  return typeof m === "string" ? { content: m } : withBrandFiles({ embeds: [brandEmbed(m)] });
}

/** כותרת הכרטיס לכל פקודה. */
export const COMMAND_TITLES: Record<string, string> = {
  "staff.list": "רשימת הצוות", "staff.view": "פרופיל חבר צוות", "staff.add": "צירוף לצוות", "staff.setrank": "שינוי דרגה",
  "staff.name": "עדכון שם", "staff.activity": "עדכון פעילות", "staff.notslot": "סימון לא סלוט", "staff.note": "הערה פנימית",
  "staff.remove": "הסרה מהצוות",
  "warn.give": "מתן אזהרה", "warn.remove": "הסרת אזהרה", "warn.list": "אזהרות פעילות",
  "leave.add": "רישום היעדרות", "leave.end": "סיום היעדרות", "leave.list": "בהיעדרות כעת", "leave.request": "בקשת היעדרות",
  "leave.requests": "בקשות היעדרות ממתינות", "leave.panel": "לוח היעדרויות", "leave.mine": "ההיעדרויות שלי", "leave.cancel": "ביטול בקשת היעדרות",
  "leave.decide": "החלטה על בקשת היעדרות",
  "promo.eligible": "זכאים לקידום", "promo.history": "היסטוריית דרגות", "promo.track": "מעקב דרגה",
  "config.show": "הגדרות הדרגות", "config.rank": "עדכון הגדרות דרגה", "config.logs": "ערוצי לוג", "config.minimum": "מינימום שבועי",
  "config.activity": "ערוץ טבלאות הפעילות", "config.staffrole": "רול צוות קבוע", "config.access": "גישה לחדרים אישיים",
  "activity.missing": "לא עברו את המינימום", "activity.status": "פעילות הצוות", "activity.import": "קליטת טבלת פעילות", "activity.history": "היסטוריית פעילות",
  "blacklist.add": "הוספה לרשימה השחורה", "blacklist.remove": "הורדה מהרשימה השחורה", "blacklist.list": "רשימה שחורה",
  "blacklist.check": "בדיקת רשימה שחורה",
  "rankhold.add": "עיכוב דרגה", "rankhold.remove": "הסרת עיכוב דרגה", "rankhold.list": "עיכובי דרגה",
  "sync.null": "סנכרון", "report.null": "דוח שבועי", "status.null": "בדיקת תקינות", "help.null": "עזרה", "setup": "הגדרה ראשונה",
  "channel.decide": "חדר אישי", "permission": "אין הרשאה",
  "sit.add": "התפקדות צפייה בסיט", "sits.panel": "לוח צפיות בסיטים",
  "talkneed": "צריכים שיחה",
};

const LEAD = /^(✅|❌|⚠️|⛔|⏸️|▶️|🚫)\s*/u;
const TONE_BY_SIGN: Record<string, NoticeTone> = {
  "✅": "success", "▶️": "success", "❌": "danger", "⛔": "danger", "⚠️": "warning", "⏸️": "warning", "🚫": "neutral",
};

/** תשובה טקסטואלית → כרטיס. הצבע לפי הסימן שבתחילת הטקסט, הכותרת לפי הפקודה. */
export function replyEmbed(key: string, text: string): EmbedBuilder {
  const m = text.match(LEAD);
  const tone = m ? TONE_BY_SIGN[m[1]!]! : "info";
  return brandEmbed({ tone, title: COMMAND_TITLES[key] ?? "מערכת צוות", description: m ? text.slice(m[0].length) : text });
}

type Reply = string | { content?: string; embeds?: EmbedBuilder[] };

/** כל תשובה לפקודה (טקסט / כרטיסים / שניהם) → כרטיסים מעוצבים. */
export function replyPayload(key: string, out: Reply): { content: string; embeds: EmbedBuilder[]; files: AttachmentBuilder[] } {
  const embeds = typeof out === "string"
    ? [replyEmbed(key, out)]
    : [...(out.content ? [replyEmbed(key, out.content)] : []), ...(out.embeds ?? []).map((e) => decorate(e))];
  return { content: "", embeds: embeds.slice(0, 10), files: brandFiles() };
}

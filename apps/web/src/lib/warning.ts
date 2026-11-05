import { extractDiscordId } from "./discordId";

export interface WarningDraft {
  reason: string;
  detail: string;
  notes: string;
  type: string;
  expiry: "default" | "days" | "until" | "never";
  days: number;
  until: string;
}

export const EMPTY_WARNING: WarningDraft = { reason: "", detail: "", notes: "", type: "SINGLE", expiry: "default", days: 30, until: "" };

/** חבר הצוות לפי ID שהודבק (גם תיוג או קישור), או null אם אינו ברשימה */
export function findStaff<T extends { discordId: string }>(staff: T[] | undefined, input: string): T | null {
  const id = extractDiscordId(input);
  return (id && staff?.find((m) => m.discordId === id)) || null;
}

/** גוף הבקשה למתן אזהרה. ברירת המחדל לסוג לא שולחת תפוגה, והשרת קובע אותה */
export function warningBody(f: WarningDraft) {
  const expiry = f.expiry === "days" ? { days: f.days } : f.expiry === "until" ? { until: f.until } : f.expiry === "never" ? { days: 0 } : {};
  return { reason: f.reason, detail: f.detail, notes: f.notes, type: f.type, ...expiry };
}

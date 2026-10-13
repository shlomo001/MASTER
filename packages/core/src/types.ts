import type { Source } from "@ng/db";

export interface Actor {
  id: string; // discord id של המבצע
  source: Source;
}

/** מימוש של פעולות בדיסקורד. הבוט מממש, ה-API וה-core רק קוראים. */
export interface DiscordGateway {
  /** מחיל כינוי + רול דרגה + חדר אישי לפי מצב ה-DB. */
  syncMember(discordId: string): Promise<SyncResult>;
  /** שולח הודעה פרטית. מחזיר false אם חסומה. */
  dm(discordId: string, text: string): Promise<boolean>;
  /** שולח הודעה לערוץ התראות הנהלה. */
  alert(text: string): Promise<void>;
  /** שולח לערוץ הדוחות. */
  report(text: string): Promise<void>;
}

export interface SyncResult {
  nickname?: "set" | "skipped" | "failed" | "dry";
  role?: "set" | "skipped" | "failed" | "dry";
  channel?: "created" | "moved" | "ok" | "skipped" | "failed" | "dry";
  notes: string[];
}

export class NgError extends Error {
  constructor(message: string, public code = "BAD_REQUEST") {
    super(message);
  }
}

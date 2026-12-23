/**
 * הסיכום שנשלח לחדר האישי של חבר הצוות אחרי שיחה אישית, בפורמט של ההנהלה.
 * בלי imports בכוונה: האתר מציג תצוגה מקדימה זהה (apps/web/src/lib/records.ts), ובדיקה משווה בין השתיים.
 */
export interface TalkRoomFields { raised: string; mgmtNotes: string; summary: string; minChange?: string | null }

export const TALK_ROOM_MISSING = "‹חסר›";

export function talkRoomText(name: string, f: TalkRoomFields): string {
  const val = (s: string) => s.trim() || TALK_ROOM_MISSING;
  const min = f.minChange?.trim();
  return [
    `### סיכום שיחה אישית ומשמעת | ${name.trim() || TALK_ROOM_MISSING}`,
    "",
    "**דברים שעלו בשיחה:**",
    val(f.raised),
    "",
    "**הערות הנהלה:**",
    f.mgmtNotes.trim() || "אין",
    "",
    "**סיכום:**",
    val(f.summary),
    ...(min ? ["", "**עדכון במינימום:**", min] : []),
  ].join("\n");
}

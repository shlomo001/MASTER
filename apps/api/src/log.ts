/**
 * לוגים מובנים: שורת JSON אחת לכל אירוע, כך שאפשר לחפש ולסנן.
 * לא רושמים טוקנים, עוגיות, גוף בקשות או query. JSON גם מונע הזרקת שורות ללוג.
 */
type Level = "info" | "warn" | "error";

export function logEvent(level: Level, event: string, fields: Record<string, unknown> = {}) {
  if (process.env.VITEST) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields });
  if (level === "error") console.error(line);
  else console.log(line);
}

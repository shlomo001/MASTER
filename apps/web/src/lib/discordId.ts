/** מוציא Discord ID ממה שהודבק: מספר, תיוג <@123> / <@!123> או קישור לפרופיל. null אם אין */
export function extractDiscordId(input: string): string | null {
  const m = input.match(/(?<!\d)\d{17,20}(?!\d)/);
  return m ? m[0] : null;
}

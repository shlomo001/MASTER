/** כינוי בשרת: קידומת + שם יפה. מגבלת דיסקורד 32 תווים. */
export function buildNickname(prefix: string, niceName: string): string {
  const full = prefix ? `${prefix} ${niceName}` : niceName;
  return full.length <= 32 ? full : full.slice(0, 32);
}

/** שם חדר: אותיות קטנות, רווחים למקפים, תווים לא חוקיים מוסרים. מגבלה 100. */
export function buildChannelName(prefix: string, niceName: string): string {
  const raw = `${prefix} ${niceName}`.trim().toLowerCase();
  const cleaned = raw
    .replace(/[^\p{L}\p{N}_\- ]/gu, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
  return (cleaned || "staff").slice(0, 100);
}

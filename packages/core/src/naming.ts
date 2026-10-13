const NICK_MAX = 32; // מגבלת דיסקורד

/** כינוי בשרת בפורמט "• קידומת | שם •". אם ארוך מדי, מקצרים את השם ולא את המסגרת. */
export function buildNickname(prefix: string, niceName: string): string {
  const head = prefix ? `• ${prefix} | ` : "• ";
  const tail = " •";
  const room = NICK_MAX - head.length - tail.length;
  const name = room > 0 ? [...niceName].slice(0, room).join("") : "";
  const full = `${head}${name}${tail}`;
  return full.length <= NICK_MAX ? full : [...niceName].slice(0, NICK_MAX).join("");
}

/** שם חדר בפורמט "שם-סיומת" (למשל kobi-admin). אותיות קטנות, תווים לא חוקיים מוסרים. מגבלה 100. */
export function buildChannelName(suffix: string, niceName: string): string {
  const slug = (s: string) =>
    s.toLowerCase()
      .replace(/[^\p{L}\p{N}_\- ]/gu, "")
      .trim()
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
  const name = slug(niceName) || "staff";
  const sfx = slug(suffix);
  return (sfx ? `${name}-${sfx}` : name).slice(0, 100);
}

/** מחלץ את השם מכינוי בפורמט "• קידומת | שם •" (או מחזיר את הכינוי כמו שהוא). */
export function extractNiceName(nickname: string): string {
  const m = nickname.match(/^\s*•?\s*(?:[^|•]+\|\s*)?(.+?)\s*•?\s*$/u);
  return (m?.[1] ?? nickname).trim() || nickname;
}

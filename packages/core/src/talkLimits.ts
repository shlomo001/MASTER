/**
 * שדות השיחה האישית בלי הגבלה שרואים באתר. התקרה כאן רק כדי שבקשה לא תהיה ענקית (גוף הבקשה עד 64KB).
 * טקסט ארוך מ-2,000 התווים של הודעה בדיסקורד מתפצל לכמה הודעות (splitDiscord).
 */
export const TALK_TEXT_MAX = 6000;
export const TALK_RAISED_MAX = TALK_TEXT_MAX;
export const TALK_MGMT_NOTES_MAX = TALK_TEXT_MAX;
export const TALK_SUMMARY_MAX = TALK_TEXT_MAX;
export const TALK_SHORT_MAX = TALK_TEXT_MAX;

/** הודעה אחת בדיסקורד */
export const DISCORD_MESSAGE_MAX = 2000;

/**
 * מפצל טקסט להודעות של עד max תווים, בגבולות שורה. שורה ארוכה מדי נחתכת ברווח האחרון לפני הגבול.
 * שום תו לא הולך לאיבוד. טקסט קצר: הודעה אחת, כמו שהוא.
 */
export function splitDiscord(text: string, max = DISCORD_MESSAGE_MAX): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let cur = "";
  const push = () => { if (cur.trim()) out.push(cur.replace(/\n+$/, "")); cur = ""; };
  for (const raw of text.split("\n")) {
    let line = raw;
    while (line.length > max) {
      push();
      const cut = line.lastIndexOf(" ", max);
      const at = cut > max / 2 ? cut : max;
      out.push(line.slice(0, at));
      line = line.slice(at).replace(/^ /, "");
    }
    const next = cur ? `${cur}\n${line}` : line;
    if (next.length > max) { push(); cur = line; } else cur = next;
  }
  push();
  return out;
}

/**
 * מפרש תאריך חופשי כמו בשיטס: "19.7.2026", "1.8,2026", "9.19.2026" (חודש ויום הפוכים).
 * מחזיר null אם אי אפשר לפרש.
 */
export function parseLooseDate(input: unknown): Date | null {
  if (input instanceof Date) return isNaN(+input) ? null : input;
  if (typeof input !== "string") return null;
  const m = input.trim().match(/^(\d{1,2})[.,/\-](\d{1,2})[.,/\-](\d{4})$/);
  if (!m) return null;
  let day = Number(m[1]);
  let month = Number(m[2]);
  const year = Number(m[3]);
  if (month > 12 && day <= 12) [day, month] = [month, day];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day, 12));
  return d.getUTCMonth() === month - 1 ? d : null;
}

export function formatDate(d: Date): string {
  return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}`;
}

/** קריאות ל-API. כל פעולה שמשנה משהו שולחת את הכותרת שה-API דורש (הגנה מבקשות מאתרים אחרים). */
export class ApiError extends Error {
  /** needsConfirm: הפעולה דורשת אישור מפורש (למשל קידום של מי שלא היה פעיל), ואפשר לשלוח שוב עם אישור */
  /** retryAfter: כמה שניות לחכות לפני ניסיון נוסף (מכותרת Retry-After, כשיש) */
  constructor(message: string, public status: number, public needsConfirm = false, public retryAfter?: number) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    // x-ng-site: באיזה אתר אנחנו (dev / ראשי). השרת יכול להגביל את אזור ההנהלה לאתרים מסוימים (MGMT_SITES)
    headers: { "content-type": "application/json", "x-ng-csrf": "1", "x-ng-site": location.host },
    credentials: "same-origin",
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const d = data as { error?: string; needsConfirm?: boolean } | null;
    const ra = Number(res.headers.get("retry-after"));
    throw new ApiError(d?.error ?? "משהו השתבש. נסה שוב.", res.status, !!d?.needsConfirm, Number.isFinite(ra) && ra > 0 ? ra : undefined);
  }
  return data as T;
}

export const post = <T = unknown>(path: string, body: unknown = {}) => api<T>(path, { method: "POST", body });
export const patch = <T = unknown>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body });
export const put = <T = unknown>(path: string, body: unknown) => api<T>(path, { method: "PUT", body });

/** העלאת קובץ גולמי (תמונה), לא JSON */
export async function putFile<T = unknown>(path: string, file: Blob): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: "PUT",
    headers: { "content-type": file.type, "x-ng-csrf": "1", "x-ng-site": location.host },
    credentials: "same-origin",
    body: file,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError((data as { error?: string } | null)?.error ?? "משהו השתבש. נסה שוב.", res.status);
  return data as T;
}

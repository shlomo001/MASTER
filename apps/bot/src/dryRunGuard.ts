import { env } from "./env.js";

/**
 * רשת ביטחון למצב Dry-Run, מתחת לכל הקוד של הבוט: כל בקשה לדיסקורד עוברת כאן.
 * מותר רק: לקרוא (GET), לענות למי שהפעיל פקודה או כפתור (interaction), ולרשום את הפקודות.
 * כל השאר (רולים, כינויים, ערוצים, הרשאות, הודעות, הודעות פרטיות, מחיקות, העפות) נחסם לפני שהוא יוצא,
 * גם אם חלק אחר בקוד שכח לבדוק Dry-Run.
 */
export function allowedInDryRun(method: string, route: string, appId: string): boolean {
  if (method === "GET") return true;
  // תשובה ללחיצה / פקודה (כולל defer וחלון)
  if (/^\/interactions\/\d+\/[^/]+\/callback$/.test(route)) return true;
  // המשך התשובה לפקודה (editReply / followUp) עובר דרך ה-webhook של האפליקציה עצמה
  if (route.startsWith(`/webhooks/${appId}/`)) return true;
  // רישום הפקודות בשרת
  if (method === "PUT" && route.startsWith(`/applications/${appId}/guilds/`) && route.endsWith("/commands")) return true;
  return false;
}

interface QueueingRest { queueRequest: (request: { method: string; fullRoute: string }) => Promise<unknown> }

/** עוטף את שליחת הבקשות של discord.js. בודק בכל בקשה, כך שמצב הבדיקה נקבע לפי DRY_RUN בזמן ההרצה. */
export function installDryRunGuard(rest: QueueingRest, appId: string, isDry: () => boolean = env.dryRun): void {
  const send = rest.queueRequest.bind(rest);
  rest.queueRequest = async (request) => {
    if (isDry() && !allowedInDryRun(request.method, request.fullRoute, appId)) {
      console.warn(`[dry-run] BLOCKED ${request.method} ${request.fullRoute}`);
      throw new Error(`מצב בדיקה (Dry-Run): הפעולה נחסמה ולא נשלחה לדיסקורד (${request.method} ${request.fullRoute})`);
    }
    return send(request);
  };
}

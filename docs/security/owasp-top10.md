# מיפוי ל-OWASP Top 10:2025

לכל קטגוריה: מה מגן עלינו, איפה זה בקוד ואיך זה נבדק. המקור: [OWASP Top 10:2025](https://top10.owasp.org/2025/).

המסמך הזה הוא בדיקה עצמית מול רשימת מודעות. הוא **לא** הסמכה ולא תחליף למבדק חדירות חיצוני.

## A01: Broken Access Control
- **כל נתיב הנהלה בטבלה:** `apps/api/src/routePerms.ts`. נתיב שלא בטבלה נחסם (`adminGate` ב-`apps/api/src/app.ts`).
- **"/me" לא מקבל מזהה משתמש:** הזהות נלקחת רק מההתחברות.
- **היררכיית דרגות:** `assertCanActOn` ו-`assertCanGrantRank` ב-`packages/core/src/permissions.ts`. אי אפשר לתת דרגה ברמתך או מעליה, לצרף את עצמך, לתת לעצמך היעדרות או להסיר את עצמך מהרשימה השחורה. גם היעדרויות (רישום, סיום מוקדם, אישור ודחייה של בקשה) רק על דרגה נמוכה ממך. הבעלים פטורים.
- **הגדרות:** `assertSafeConfig` ב-`apps/api/src/admin.ts`. מי שאינו הבעלים לא יכול לבחור רול שמעליו או ערוץ שלא קיים.
- **SSRF** (נכלל כאן מ-2025): כל הקריאות היוצאות מה-API הן לכתובת קבועה של דיסקורד, ומזהים נבדקים (`discordId`).
- **נבדק ב:** `packages/core/test/rankGrant.test.ts`, `packages/core/test/hardening.test.ts`, `apps/api/test/security.test.ts`, `apps/api/test/api.test.ts`, `apps/api/test/mgmt.test.ts`.
- **מגבלה:** `x-ng-site` נשלח מהדפדפן. הוא מתג לתצוגה, לא גבול אבטחה.

## A02: Security Misconfiguration
- **כותרות אבטחה:** `secureHeaders` ב-API, ו-CSP, X-Frame-Options ועוד ב-`netlify.toml`. HSTS נוסף על ידי Netlify.
- **קונטיינרים:** קריאה בלבד, בלי הרשאות, משתמש לא מורשה (`deploy/docker-compose.yml`, `Dockerfile`).
- **רשתות:** למסד אין פורט פתוח, וה-API נגיש רק דרך Caddy.
- **הפרדת סודות:** `deploy/server/split-env.sh`.
- **דיסקורד מדומה:** רק עם דגל מפורש וגם מסד מקומי (`apps/api/src/index.ts`).
- **נבדק ב:** `apps/api/test/security.test.ts`, ו-ZAP baseline שבועי.

## A03: Software Supply Chain Failures
- **התקנה לפי lockfile בלבד:** `--frozen-lockfile`, ורשימה סגורה של חבילות שמריצות סקריפטים (`pnpm-workspace.yaml`).
- **נעיצה:** כל פעולה ב-CI ל-SHA, ואימג'י הבסיס ל-digest.
- **שער תלויות:** `scripts/audit-check.mjs`, Dependabot, Trivy, ו-SBOM בכל בנייה.
- **מגבלה:** הקומיטים והאימג'ים לא חתומים, והאימג' נבנה על השרת בהעלאה.

## A04: Cryptographic Failures
- **סשנים:** טוקן אקראי של 256 ביט, במסד נשמר רק SHA-256 (`packages/core/src/sessions.ts`).
- **עוגיות:** `HttpOnly`, `Secure`, `SameSite=Lax`.
- **OAuth:** `state` אקראי, קשור לעוגייה, לשימוש חד פעמי.
- **תעבורה:** TLS ב-Netlify וב-Caddy.
- **מגבלה:** הגיבויים לא מוצפנים ונשמרים על השרת ([מרשם הסיכונים](risk-register.md)).

## A05: Injection
- **SQL:** Prisma, ו-SQL גולמי רק עם פרמטרים (`lease.ts`, `queue.ts`, `settings.ts`).
- **XSS:** React, בלי `dangerouslySetInnerHTML`, ו-CSP.
- **ייצוא ל-CSV:** הגנה מנוסחאות (`toCsv` ב-`packages/core/src/auditText.ts`).
- **תיוגים בדיסקורד:** `allowedMentions` מוגבל בכל שליחה.
- **קלט:** סכמות zod לכל נתיב, ולכל סוג פעולה בתור (`parseQueuePayload`).
- **נבדק ב:** `apps/api/test/api.test.ts`, `apps/bot/test/pendingActions.test.ts`, Semgrep.

## A06: Insecure Design
- **הגבלת קצב:** `apps/api/src/rateLimit.ts`. התחברות לפי IP, וקריאה וכתיבה לפי סשן. ההגבלה לפי סשן חלה על כל הנתיבים (חוץ מההתחברות ובדיקות החיים), כך שנתיב חדש לא נשאר בלי הגבלה.
- **הפרדה:** האתר לא מחובר לדיסקורד. פעולות עוברות בתור, והבוט מבצע.
- **בעיה לפני שהיא קורית:** [מודל איומים](threat-model.md) ו-[מרשם סיכונים](risk-register.md).
- **מגבלה:** הספירה בזיכרון של כל עותק. כתובת ה-IP נלקחת מכותרת שאפשר לזייף אם ניגשים ישירות לשרת, ולכן הגנת הסשן היא העיקרית.

## A07: Authentication Failures
- **התחברות דרך דיסקורד בלבד:** אין סיסמאות במערכת.
- **רק חברי השרת והבעלים מקבלים סשן:** `/auth/callback`.
- **תוקף:** 14 ימים, וניתוק אחרי 7 ימים בלי פעילות.
- **ביטול:** ניתוק מכל המכשירים, וסגירת סשנים בהסרה מהצוות.
- **הרשאות נבדקות מחדש:** מול דיסקורד בכל פעולה.
- **נבדק ב:** `packages/core/test/hardening.test.ts`, `apps/api/test/security.test.ts`.

## A08: Software or Data Integrity Failures
- **תור:** סכמה לכל פעולה, תפוגה, ובדיקה מחדש לפני Kick (`apps/bot/src/pendingActions.ts`).
- **טרנזקציות:** שינוי דרגה, החלטה על היעדרות, הסרה מהצוות ושמירת הגדרות.
- **נבדק ב:** `apps/bot/test/pendingActions.test.ts`, `packages/core/test/hardening.test.ts`.

## A09: Security Logging and Alerting Failures
- **יומן פעולות:** כל שינוי נרשם ב-`AuditLog` ונשלח לערוצי הלוג.
- **אירועי התחברות:** `auth.login`, `auth.denied`, `auth.logout_all`.
- **לוגים מובנים:** JSON לכל בקשה, ודחיות כ-`security.denied` (`apps/api/src/log.ts`). בלי טוקנים ובלי query.
- **התראות:** webhook שלא תלוי בבוט (`deploy/alert.sh`), וניטור חיצוני על `/api/ready`.
- **מגבלה:** הלוגים נשמרים רק ב-Docker בשרת, ואין התראה אוטומטית על גל של דחיות.

## A10: Mishandling of Exceptional Conditions
- **תקלה בדיסקורד:** קריאה ממשיכה ממטמון קצר, וכתיבה תמיד נכשלת (`accessOf` ב-`apps/api/src/app.ts`).
- **קריאות חיצוניות:** timeout, כיבוד 429 ואיחוד קריאות (`apps/api/src/discord.ts`).
- **תור ויומן:** ניסיונות חוזרים עם השהיה, וכפתור "נסה שוב" (`packages/core/src/queue.ts`).
- **קריסות:** `uncaughtException` נרשם, והתהליך עולה מחדש.
- **שגיאות:** 500 כללי למשתמש, בלי פרטים פנימיים.
- **נבדק ב:** `apps/bot/test/pendingActions.test.ts`, `apps/api/test/discord.test.ts`, `apps/api/test/security.test.ts`.

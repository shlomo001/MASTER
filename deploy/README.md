# הבוט בשרת

הבוט רץ בשרת `2.28.15.125` (משתמש `deploy`) בתיקייה `~/newgamers-staff`, ב-Docker:
`postgres` (מסד משלו, לא של הבוטים האחרים בשרת), `migrate` (מעדכן את מבנה המסד בכל העלאה) ו-`bot`.

## העלאת גרסה
ראו [העלאת גרסה](../docs/runbooks/deploy.md): מה עושים לפני ואחרי כל העלאה.

שאר המדריכים: [שחזור מגיבוי](../docs/runbooks/restore.md), [אירוע אבטחה](../docs/runbooks/incident.md), [החלפת סודות](../docs/runbooks/secrets.md).

מהמחשב (Git Bash):
```
bash deploy/deploy.sh        # מה שיש ב-main בגיטהאב
```
הסקריפט מעלה את הקוד, בונה על השרת ומפעיל, בלי חזרה אוטומטית. ה-.env בשרת לא נוגעים בו.

## פקודות בשרת
```
ssh -i ~/.ssh/family_bot deploy@2.28.15.125
cd ~/newgamers-staff
docker compose -f deploy/docker-compose.yml ps             # מצב
docker compose -f deploy/docker-compose.yml logs -f bot    # לוגים
docker compose -f deploy/docker-compose.yml restart bot    # הפעלה מחדש
cat DEPLOYED_VERSION                                       # איזה קומיט רץ
```
טעינת קובץ הגדרות (דרגות, רולים, ערוצים):
```
docker compose -f deploy/docker-compose.yml run --rm --no-deps bot node --import tsx apps/bot/src/scripts/config.ts import config/test-server.json
```

## ה-.env בשרת
`~/newgamers-staff/.env` (chmod 600), לא בגיט:
```
POSTGRES_USER=ng
POSTGRES_PASSWORD=<סיסמה אקראית>
POSTGRES_DB=newgamers
DATABASE_URL=postgresql://ng:<אותה סיסמה>@postgres:5432/newgamers
DISCORD_BOT_TOKEN=...
DISCORD_APP_ID=...
DISCORD_GUILD_ID=...
DRY_RUN=false
INSTANCE_NAME=server
```
`deploy/server/split-env.sh` מפצל אותו לקובץ לכל שירות (`.env.postgres`, `.env.migrate`, `.env.bot`, `.env.api`), כך שכל שירות מקבל רק את הסודות שלו. מריצים אותו אחרי כל שינוי, ראו [החלפת סודות](../docs/runbooks/secrets.md).

## עוזר ה-AI (עמוד "עוזר AI" באתר)
שאלות בעברית על הנתונים, ותשובות מ-Claude. **קריאה בלבד:** משתמש מסד נפרד (`ng_ai`) שרואה רק תצוגות בסכמה `ai`, בלי שום גישה לטבלאות.
כל אחד רואה רק את מי שבדרגה נמוכה ממנו. בלי שתי השורות האלה העוזר כבוי, ושום דבר אחר לא משתנה.
1. **מפתח API:** ב-[platform.claude.com](https://platform.claude.com) ← API keys. באותו מקום מגדירים **מגבלת הוצאה חודשית** (גיבוי לתקרה שבאתר).
   מוסיפים ל-`.env` בשרת: `ANTHROPIC_API_KEY=...`. לא בצ'אט ולא בגיט.
2. **משתמש המסד** (פעם אחת, אחרי העלאה של הגרסה עם העוזר): `bash deploy/server/create-ai-role.sh prod`. הוא מוסיף ל-`.env` את `AI_DATABASE_URL`.
3. `bash deploy/server/split-env.sh . && docker compose -f deploy/docker-compose.yml up -d` (המפתח מגיע רק ל-API, לא לבוט).
4. באתר: **הרשאות** ← "עוזר AI" (בהתחלה רק הבעלים). **הגדרות** ← תקרה חודשית (ברירת מחדל $50), מודל ומגבלת שאלות ביום. ההוצאה החודשית: **מצב המערכת**.

כיבוי מיידי: בהגדרות, או מחיקת `ANTHROPIC_API_KEY` מ-`.env` והעלאה מחדש. התצוגות (`packages/db/prisma/ai/views.sql`) נוצרות מחדש בכל עדכון מבנה.

## גיבויים
`deploy/backup.sh` רץ כל לילה ב-04:25 (crontab של `deploy`), ושומר 90 ימים ב-`~/backups/newgamers-*.dump`. כישלון או דיסק מלא שולחים התראה (`ALERT_WEBHOOK_URL`). `deploy/restore-drill.sh` בודק פעם בשבוע שהגיבוי באמת משתחזר.

## האתר (ניהול צוות)
- **הדפים:** ב-Netlify, בכתובת `https://staff.new-gamers.co.il` (רשומת CNAME `staff` ← `ng-staff-manager.netlify.app` אצל mynames.co.il; הכתובת `ng-staff-manager.netlify.app` מפנה אליה). נבנים מהמאגר לפי `netlify.toml`: `main` הוא האתר הראשי ו-`dev` כתובת בדיקה (`dev--ng-staff-manager.netlify.app`).
  - האתר מחובר לגיטהאב דרך האפליקציה של Netlify, וכל דחיפה ל-`main` או ל-`dev` בונה ומעלה לבד. אין מה להריץ.
  - ב-Netlify הנעילה ל"צוות Netlify" כבויה לאתר הזה. הגישה לנתונים נבדקת ב-API לפי התחברות דיסקורד.
- **ה-API:** השירות `api` כאן, מאותו אימג' של הבוט. נגיש רק דרך ה-Caddy של family-bot בכתובת `https://ng.2-28-15-125.sslip.io`, בלי פורט פתוח בשרת.
  - ה-api מצטרף לרשת `family-bot_web` של Caddy. לכן family-bot צריך לרוץ לפני `docker compose up` כאן.
  - ב-`~/family-bot/deploy/Caddyfile` יש בלוק `ng.2-28-15-125.sslip.io` שמעביר ל-`newgamers-api:3001`. אם family-bot מועלה מחדש והקובץ מוחלף, צריך להחזיר את הבלוק (גיבוי: `Caddyfile.bak-*`).
- **פעולות בדיסקורד מהאתר** (סנכרון, הודעות פרטיות, הסרה וכו') נרשמות בתור, והבוט מבצע אותן תוך כמה שניות.
- **הגדרות ב-.env:**
  ```
  DISCORD_CLIENT_SECRET=...        # Developer Portal ← OAuth2
  WEB_ORIGINS=https://staff.new-gamers.co.il,https://ng-staff-manager.netlify.app,https://dev--ng-staff-manager.netlify.app   # הראשונה = ברירת המחדל
  OWNER_IDS=1379211585104511044    # רק הם רואים באתר הגדרות ומצב המערכת (שאר ההנהלה לא)
  BRAND_IMAGE_URL=https://staff.new-gamers.co.il/brand.gif   # הלוגו מהאתר במקום קובץ מצורף לכל הודעה
  ```
- **פיתוח במחשב:**
  - `pnpm --filter @ng/api dev-seed` (נתוני דוגמה במסד המקומי).
  - `DEV_DISCORD_STUB=1 DEV_MANAGER_IDS=100000000000000010 COOKIE_SECURE=false pnpm api` ו-`pnpm --filter @ng/web dev`.
  - כניסה: `pnpm --filter @ng/api dev-session <discordId>` ולהדביק את העוגייה בדפדפן.

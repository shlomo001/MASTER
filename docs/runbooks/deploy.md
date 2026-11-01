# העלאת גרסה

## הדרך הרגילה
```
PR ל-dev ← CI ← סביבת הבדיקות (אוטומטי) ← בדיקה ידנית באתר dev
        ← PR ל-main ← CI ← "Deploy production" (לחיצה ידנית)
```

1. **ל-dev:** דחיפה ל-`dev` מריצה CI. אם הוא ירוק, `Deploy staging` מעלה לסביבת הבדיקות.
2. **בדיקה:** ב-https://dev--ng-staff-manager.netlify.app.
3. **ל-main:** PR מ-`dev` ל-`main`, מיזוג אחרי CI ירוק.
4. **לייצור:** ב-GitHub: **Actions ← Deploy production ← Run workflow**, מענף `main`.

**מה קורה בלחיצה:**
- בודק שהגרסה ב-main ושה-CI עבר עליה.
- השרת בודק שאותו קוד בדיוק עבר בסביבת הבדיקות. אם לא, הוא מסרב.
- גיבוי של המסד, מיגרציה, עלייה ובדיקת תקינות של ה-API והבוט.
- **אם משהו נכשל:** חוזר לבד לגרסה הקודמת ושולח התראה.
- מעלה את האתר ובודק את `/api/ready`.

## חזרה לגרסה קודמת
**Actions ← Rollback ← Run workflow**, ובוחרים סביבה. חוזר הבוט וה-API.
- **מיגרציות לא מתבטלות ולא רצות בחזרה.** לכן הן נכתבות לפי [expand/contract](../security/ssdlc.md).
- **אחרי חזרה:** העלאה הבאה חייבת לכלול את המיגרציה שכבר רצה. העלאה מחדש של הגרסה הישנה עצמה תיכשל בבדיקת מבנה המסד.
- **האתר:** חוזרים ב-Netlify: **Deploys**, בוחרים גרסה קודמת ו-**Publish deploy**.
- **אם מיגרציה הרסה נתונים:** [שחזור מגיבוי](restore.md).

## מצב
```bash
ssh -i ~/.ssh/family_bot deploy@2.28.15.125 '~/bin/ng-deploy status'
```
אחרי המעבר, הקובץ `.current-version` בתיקיית כל סביבה אומר מה רץ. הערך הוא ה-tree של הקוד (`git rev-parse 'HEAD^{tree}'`).

## חירום: בלי GitHub
אם GitHub למטה וחייבים להעלות תיקון, מהמחשב:
```bash
bash deploy/deploy.sh main
```
זה בונה על השרת, בלי בדיקות ובלי חזרה אוטומטית. אחרי זה רושמים מה קרה ולמה.

## עדכון השער בשרת
`~/bin/ng-deploy` הוא עותק שמותקן ידנית, והעלאות לא מעדכנות אותו בכוונה: מפתח ה-CI לא יכול לשנות את הכללים של עצמו.
אחרי שינוי ב-`deploy/server/ng-deploy.sh` מריצים בשרת, מתיקיית הפרויקט: `install -m 755 deploy/server/ng-deploy.sh ~/bin/ng-deploy`.

## הקמה ראשונה (פעם אחת)
1. בשרת: `bash deploy/server/install-gate.sh "<המפתח הציבורי של ה-CI>"`.
2. ב-Caddyfile של family-bot: הבלוקים מ-`deploy/caddy/newgamers.caddy`.
3. ב-GitHub: **Settings ← Secrets and variables ← Actions**.

| סוד | מה |
|---|---|
| `NG_DEPLOY_SSH_KEY` | המפתח הפרטי של ה-CI |
| `NG_DEPLOY_HOST` | `deploy@2.28.15.125` |
| `NG_DEPLOY_KNOWN_HOSTS` | מפתח השרת (`ssh-keyscan -t ed25519 2.28.15.125`), אחרי שבדקת מולו |
| `NETLIFY_AUTH_TOKEN`, `NETLIFY_SITE_ID` | מ-Netlify |
| `ALERT_WEBHOOK_URL` | webhook לערוץ ההתראות |
| `STAGING_DISCORD_BOT_TOKEN`, `STAGING_DISCORD_APP_ID`, `STAGING_DISCORD_GUILD_ID`, `STAGING_DISCORD_CLIENT_SECRET` | בוט הבדיקות |

| משתנה (לשונית Variables) | ערך |
|---|---|
| `STAGING_ENABLED` | `true` |
| `STAGING_API_ORIGIN` | `https://api-staging.staff.new-gamers.co.il` |
| `PROD_API_ORIGIN` | `https://api.staff.new-gamers.co.il` |
| `STAGING_OWNER_IDS` | ה-ID שלך בדיסקורד |

4. **Actions ← Staging setup ← Run workflow:** מעביר את ההגדרות לשרת.
5. דחיפה ל-`dev`: העלאה ראשונה לסביבת הבדיקות. בשרת הבדיקות מריצים `/setup`.
6. ב-Netlify: **Stop builds**. **רק אחרי** שהעלאה דרך ה-CI הצליחה.
7. בייצור: מוחקים את `dev--` מ-`WEB_ORIGINS` ב-`.env`.
8. ב-cron של `deploy`: `45 4 * * 0 $HOME/newgamers-staff/deploy/restore-drill.sh >> $HOME/backups/backup.log 2>&1`.
9. משתמש מסד מוגבל, קודם בבדיקות ואז בייצור: `bash deploy/server/create-app-role.sh staging`.

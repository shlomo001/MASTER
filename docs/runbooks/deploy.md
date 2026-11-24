# העלאת גרסה

## מה פעיל היום
הוחלט לא להקים סביבת בדיקות (נובמבר 2026), ולכן ההעלאה ידנית:

1. **ל-dev:** דחיפה ל-`dev` מריצה CI ומעלה את האתר לכתובת dev. **אתר dev מחובר לשרת ולנתונים האמיתיים.** מה שמשנים שם משתנה באמת.
2. **ל-main:** PR מ-`dev` ל-`main`, אחרי CI ירוק ובאישור. Netlify מעלה את האתר הראשי לבד.
3. **לפני העלאה לשרת:** גיבוי, בדיקה שהוא משתחזר, וספירת הרשומות בכל טבלה.
4. **לשרת:** `bash deploy/deploy.sh main`.
5. **אחרי:** ספירת הרשומות שוב, `/api/ready` תקין, התחברות לאתר ופקודה בבוט.

**אין חזרה אוטומטית.** אם גרסה שבורה עלתה: מעלים את הגרסה הקודמת עם `git revert` ו-`deploy.sh`. אם נתונים נפגעו: [שחזור מגיבוי](restore.md).

## אם יוחלט להפעיל סביבת בדיקות
כל מה שמתחת לכותרת הזו **לא פעיל היום**. התהליכים והשער בשרת נמצאים במאגר ונבדקו מקומית.

### הדרך עם סביבת בדיקות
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
10. עוזר ה-AI (לא חובה): `bash deploy/server/create-ai-role.sh <prod|staging>` ו-`ANTHROPIC_API_KEY` ב-`.env`. ראו [deploy/README.md](../../deploy/README.md#עוזר-ה-ai-עמוד-עוזר-ai-באתר).

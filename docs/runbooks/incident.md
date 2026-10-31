# תגובה לאירוע אבטחה

דוגמאות לאירוע: טוקן שדלף, חשבון מנהל שנפרץ, שינויים שאף אחד לא עשה, בוט שמבצע פעולות לא מוכרות.

## 1. עוצרים את הנזק (דקות ראשונות)
| מה קרה | מה עושים |
|---|---|
| טוקן הבוט דלף | **Reset Token** ב-Discord Developer Portal, ואז [החלפת סודות](secrets.md) |
| חשבון מנהל נפרץ | מורידים לו את הרולים בדיסקורד. ההרשאות נבדקות מחדש בכל פעולה, אז הגישה נחסמת מיד |
| הבוט מתנהג מוזר | בשרת: `docker compose -f deploy/docker-compose.yml stop bot` |
| האתר נפרץ או חשוד | בשרת: `docker compose -f deploy/docker-compose.yml stop api`. הבוט ממשיך לעבוד |
| מפתח ה-CI דלף | מוחקים את השורה שלו ב-`~/.ssh/authorized_keys` בשרת |

## 2. שומרים ראיות, לפני שמתקנים
```bash
docker compose -f deploy/docker-compose.yml logs --since 72h api > ~/incident-api.log
docker compose -f deploy/docker-compose.yml logs --since 72h bot > ~/incident-bot.log
deploy/backup.sh
```
**ביומן הפעולות:**
```sql
SELECT "createdAt", actor, source, action, target FROM "AuditLog"
WHERE "createdAt" > now() - interval '3 days' ORDER BY "createdAt" DESC;
```
**התחברויות:** `action LIKE 'auth.%'`. **בלוגים של ה-API:** חיפוש `security.denied`.

## 3. מבינים מה קרה
- מתי זה התחיל, ומה היה הפתח?
- אילו נתונים נחשפו או השתנו?
- מי מושפע? אם נחשפו נתונים אישיים של חברי צוות, מודיעים להם.

## 4. מתקנים ומחזירים
- תיקון הפתח, עם בדיקה שמדגימה את ההתקפה.
- החלפת כל סוד שאולי נחשף.
- אם נתונים השתבשו: [שחזור מגיבוי](restore.md).
- בסוף: `/api/ready` תקין, התחברות עובדת, והבוט מגיב.

## 5. לומדים
- רושמים מה קרה, איך זוהה ומה השתנה.
- מעדכנים את [מודל האיומים](../security/threat-model.md) ואת [מרשם הסיכונים](../security/risk-register.md).

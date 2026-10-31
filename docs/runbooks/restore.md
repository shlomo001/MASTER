# שחזור מסד הנתונים מגיבוי

מתי להשתמש: נתונים אבדו או השתבשו, או שעוברים לשרת חדש.

**הגיבויים נמצאים רק בשרת**, ב-`~/backups/newgamers-*.dump` (14 ימים אחרונים). אם השרת עצמו אבד, אין ממה לשחזר. זה סיכון שהתקבל, ומתועד ב-`docs/security/risk-register.md`.

## לפני שמתחילים
שחזור מחליף את **כל** הנתונים בגיבוי, וכל מה שקרה אחריו נמחק. ודא שזה מה שצריך.

## השלבים
כל הפקודות מתוך `~/newgamers-staff` בשרת.

1. **בוחרים גיבוי:**
   ```bash
   ls -lt ~/backups/newgamers-*.dump | head
   ```
2. **בודקים אותו בלי לגעת במסד האמיתי:**
   ```bash
   BACKUP_FILE=~/backups/newgamers-XXXXXXXX-XXXXXX.dump deploy/restore-drill.sh
   ```
   ממשיכים רק אם מודפס `Restore drill OK`.
3. **גיבוי של המצב הנוכחי**, למקרה שנרצה לחזור אליו:
   ```bash
   deploy/backup.sh
   ```
4. **עוצרים את הבוט וה-API**, כדי שלא יכתבו בזמן השחזור:
   ```bash
   docker compose -f deploy/docker-compose.yml stop bot api
   ```
5. **משחזרים:**
   ```bash
   docker compose -f deploy/docker-compose.yml exec -T postgres \
     sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --exit-on-error' \
     < ~/backups/newgamers-XXXXXXXX-XXXXXX.dump
   ```
6. **מעלים חזרה:**
   ```bash
   NG_VERSION=$(cat .current-version) docker compose -f deploy/docker-compose.yml --env-file deploy/env/prod.compose up -d --no-build
   ```
   אם הגיבוי ישן מהקוד, שירות `migrate` משלים את המיגרציות החסרות בעלייה.
7. **בודקים:**
   - `curl -s https://staff.new-gamers.co.il/api/ready` מחזיר `{"ok":true}`.
   - אפשר להתחבר לאתר, ורשימת הצוות נראית נכון.
   - הבוט מחובר, ופקודה כמו `/status` עובדת.

## אחרי שחזור
- פעולות שנעשו אחרי זמן הגיבוי אבדו, אבל בדיסקורד הן עדיין קיימות. מריצים `/sync` ובודקים אי-התאמות.
- רושמים מה קרה, מתי ולמה.

## בדיקה שבועית
`deploy/restore-drill.sh` רץ פעם בשבוע מ-cron על הגיבוי האחרון, ומתריע בערוץ ההתראות אם הוא נכשל או אם הגיבוי ישן מ-48 שעות. הזמן שנמדד מודפס ל-`~/backups/backup.log`.

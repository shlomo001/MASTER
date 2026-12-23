#!/usr/bin/env bash
# בדיקת שחזור: מוכיחה שהגיבוי האחרון באמת משתחזר. לא נוגעת במסד האמיתי:
# משחזרת למסד זמני בקונטיינר נפרד בלי רשת, בודקת את התוכן ומוחקת אותו.
# בשרת (משתמש deploy, פעם בשבוע):  crontab -e  ←  45 4 * * 0 $HOME/newgamers-staff/deploy/restore-drill.sh >> $HOME/backups/backup.log 2>&1
# קובץ אחר לבדיקה:  BACKUP_FILE=/path/to/file.dump deploy/restore-drill.sh
set -euo pipefail
cd "$(dirname "$0")/.."

BACKUP_DIR="${BACKUP_DIR:-$HOME/backups}"
MAX_AGE_HOURS="${MAX_AGE_HOURS:-48}"
NAME="ng-restore-drill-$$"
STARTED=$(date +%s)
STEP="התחלה"

# -v: בלעדיו נשאר בדיסק ה-volume של המסד הזמני אחרי כל בדיקה
cleanup() { docker rm -f -v "$NAME" >/dev/null 2>&1 || true; }
fail() {
  cleanup
  deploy/alert.sh "בדיקת השחזור של הגיבוי נכשלה (שלב: $STEP). ייתכן שאי אפשר לשחזר מהגיבוי!"
}
trap fail ERR
trap cleanup EXIT

STEP="חיפוש גיבוי"
FILE="${BACKUP_FILE:-$(ls -t "$BACKUP_DIR"/newgamers-*.dump | head -1)}"
[ -s "$FILE" ]
if [ -z "${BACKUP_FILE:-}" ]; then
  # גיבוי ישן אומר שהגיבוי היומי הפסיק לרוץ
  AGE_HOURS=$(( ( $(date +%s) - $(stat -c %Y "$FILE") ) / 3600 ))
  [ "$AGE_HOURS" -le "$MAX_AGE_HOURS" ]
fi

STEP="הקמת מסד זמני"
docker run -d --rm --name "$NAME" --network none --memory 256m \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=drill -e POSTGRES_USER=drill postgres:16-alpine >/dev/null
for _ in $(seq 1 30); do
  docker exec "$NAME" pg_isready -U drill -d drill -h 127.0.0.1 >/dev/null 2>&1 && break
  sleep 2
done
docker exec "$NAME" pg_isready -U drill -d drill -h 127.0.0.1 >/dev/null

STEP="שחזור"
docker exec -i "$NAME" pg_restore -U drill -d drill --no-owner --no-acl --exit-on-error < "$FILE"

STEP="בדיקת תוכן"
count() { docker exec "$NAME" psql -U drill -d drill -Atc "SELECT count(*) FROM \"$1\""; }
MIGRATIONS=$(count _prisma_migrations)
RANKS=$(count RankConfig)
STAFF=$(count StaffMember)
[ "$MIGRATIONS" -gt 0 ]
[ "$RANKS" -gt 0 ]
[ "$STAFF" -gt 0 ]

trap - ERR
echo "Restore drill OK: $(basename "$FILE") · $(( $(date +%s) - STARTED ))s · migrations=$MIGRATIONS ranks=$RANKS staff=$STAFF"

#!/usr/bin/env bash
# גיבוי יומי של מסד הבוט, נשמרים 90 ימים אחרונים. כישלון או דיסק מלא: התראה (deploy/alert.sh).
# בשרת (משתמש deploy):  crontab -e  ←  25 4 * * * $HOME/newgamers-staff/deploy/backup.sh >> $HOME/backups/backup.log 2>&1
# שחזור: docs/runbooks/restore.md
set -euo pipefail
cd "$(dirname "$0")/.."

BACKUP_DIR="$HOME/backups"
STAMP=$(date -u +%Y%m%d-%H%M%S)
TARGET="$BACKUP_DIR/newgamers-$STAMP.dump"
DISK_ALERT_PCT="${DISK_ALERT_PCT:-85}"
umask 077
mkdir -p "$BACKUP_DIR"

fail() {
  rm -f "$TARGET"
  deploy/alert.sh "הגיבוי של newgamers נכשל ב-$STAMP. צריך לבדוק את השרת."
}
trap fail ERR

docker compose -f deploy/docker-compose.yml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' \
  > "$TARGET"
# קובץ ריק או קטן מאוד הוא לא גיבוי
[ "$(wc -c < "$TARGET")" -gt 1024 ]

find "$BACKUP_DIR" -name 'newgamers-*.dump' -mtime +90 -delete
echo "Backup written: $TARGET"

trap - ERR
USED=$(df --output=pcent "$BACKUP_DIR" | tail -1 | tr -dc '0-9')
if [ "$USED" -ge "$DISK_ALERT_PCT" ]; then
  deploy/alert.sh "הדיסק בשרת מלא ב-${USED}%. כדאי לפנות מקום לפני שגיבויים והעלאות ייכשלו."
fi

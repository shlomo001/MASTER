#!/usr/bin/env bash
# גיבוי יומי של מסד הבוט, נשמרים 14 ימים אחרונים.
# בשרת (משתמש deploy):  crontab -e  ←  25 4 * * * $HOME/newgamers-staff/deploy/backup.sh >> $HOME/backups/backup.log 2>&1
# שחזור:  docker compose -f deploy/docker-compose.yml exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean' < FILE.dump
set -euo pipefail
cd "$(dirname "$0")/.."

BACKUP_DIR="$HOME/backups"
STAMP=$(date -u +%Y%m%d-%H%M%S)
umask 077
mkdir -p "$BACKUP_DIR"

docker compose -f deploy/docker-compose.yml exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' \
  > "$BACKUP_DIR/newgamers-$STAMP.dump"

find "$BACKUP_DIR" -name 'newgamers-*.dump' -mtime +14 -delete
echo "Backup written: $BACKUP_DIR/newgamers-$STAMP.dump"

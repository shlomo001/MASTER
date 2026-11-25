#!/usr/bin/env bash
# מפצל את .env לקובץ לכל שירות, כדי שכל שירות יקבל רק את הסודות שהוא צריך:
# המסד לא רואה את טוקן הבוט, והבוט לא רואה את סוד ההתחברות של האתר.
# APP_DATABASE_URL (אם הוגדר): משתמש מסד מוגבל לבוט ול-API. המיגרציות תמיד ב-DATABASE_URL.
# עוזר ה-AI (ANTHROPIC_API_KEY, AI_DATABASE_URL): רק ל-API. הבוט לא מקבל אותם.
# שימוש:  split-env.sh <תיקיית הפרויקט>
set -euo pipefail
DIR="${1:?usage: split-env.sh <project dir>}"
SRC="$DIR/.env"
[ -f "$SRC" ] || { echo "Missing $SRC" >&2; exit 1; }
umask 077

only() { grep -E "^($1)=" "$SRC" || true; }
except() { grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$SRC" | grep -Ev "^($1)=" || true; }

APP_URL=$(only APP_DATABASE_URL | cut -d= -f2-)
[ -n "$APP_URL" ] || APP_URL=$(only DATABASE_URL | cut -d= -f2-)
[ -n "$APP_URL" ] || { echo "DATABASE_URL is missing in $SRC" >&2; exit 1; }

# אחרי כישלון באמצע לא נשארים קבצים חצי כתובים
write() { cat > "$DIR/$1.tmp"; mv "$DIR/$1.tmp" "$DIR/$1"; }

only 'POSTGRES_USER|POSTGRES_PASSWORD|POSTGRES_DB' | write .env.postgres
only 'DATABASE_URL' | write .env.migrate
COMMON_SKIP='POSTGRES_USER|POSTGRES_PASSWORD|POSTGRES_DB|DATABASE_URL|APP_DATABASE_URL|ALERT_WEBHOOK_URL'
{ except "$COMMON_SKIP|DISCORD_CLIENT_SECRET|WEB_ORIGINS|ANTHROPIC_API_KEY|AI_DATABASE_URL"; echo "DATABASE_URL=$APP_URL"; } | write .env.bot
{ except "$COMMON_SKIP|INSTANCE_NAME|DRY_RUN"; echo "DATABASE_URL=$APP_URL"; } | write .env.api

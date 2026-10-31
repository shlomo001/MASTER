#!/usr/bin/env bash
# התראה לערוץ בדיסקורד דרך webhook, בלי תלות בבוט (שיכול להיות למטה).
# שימוש:  deploy/alert.sh "הודעה"
# הכתובת: ALERT_WEBHOOK_URL בסביבה או ב-.env של הפרויקט. בלי כתובת: רק מדפיס.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 0

MESSAGE="${1:-}"
URL="${ALERT_WEBHOOK_URL:-}"
if [ -z "$URL" ] && [ -f .env ]; then
  URL=$(grep -E '^ALERT_WEBHOOK_URL=' .env | head -1 | cut -d= -f2- || true)
fi

echo "[alert] $MESSAGE"
[ -n "$URL" ] || exit 0

# הודעה בתוך JSON: בלי תיוגים, ומרכאות ושורות חדשות מוברחות
ESCAPED=$(printf '%s' "$MESSAGE" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr '\n' ' ')
curl -fsS --max-time 15 -H 'Content-Type: application/json' \
  -d "{\"content\":\"🚨 ${ESCAPED}\",\"allowed_mentions\":{\"parse\":[]}}" "$URL" >/dev/null \
  || echo "[alert] failed to send to the webhook" >&2
exit 0

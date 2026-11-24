#!/usr/bin/env bash
# משתמש המסד של עוזר ה-AI: רק קריאה, ורק מהתצוגות בסכמה ai (בלי שום גישה לטבלאות עצמן).
# המשתמש ng_ai והתצוגות נוצרים בעדכון המבנה (packages/db/prisma/ai/views.sql), אבל בלי התחברות.
# הסקריפט נותן לו סיסמה אקראית ומוסיף ל-.env את AI_DATABASE_URL. מריצים פעם אחת לכל סביבה, אחרי העלאה.
# שימוש (מתיקיית הפרויקט בשרת):  bash deploy/server/create-ai-role.sh <prod|staging>
# אחר כך: split-env.sh ו-up (ראו docs/runbooks/secrets.md), כדי שה-API יקבל את הכתובת.
# כיבוי: מוחקים את השורה AI_DATABASE_URL מ-.env ומעלים שוב (העוזר נכבה, שום דבר אחר לא משתנה).
set -euo pipefail
ENV_NAME="${1:?usage: create-ai-role.sh <prod|staging>}"
cd "$(dirname "$0")/../.."
[ -f .env ] || { echo "Missing .env" >&2; exit 1; }
grep -q '^AI_DATABASE_URL=' .env && { echo "AI_DATABASE_URL already set"; exit 0; }

compose() { docker compose -f deploy/docker-compose.yml --env-file "deploy/env/$ENV_NAME.compose" "$@"; }
OWNER=$(grep '^POSTGRES_USER=' .env | cut -d= -f2-)
DB=$(grep '^POSTGRES_DB=' .env | cut -d= -f2-)
PW=$(openssl rand -hex 24)

if ! compose exec -T postgres psql -U "$OWNER" -d "$DB" -Atc "SELECT 1 FROM pg_roles WHERE rolname = 'ng_ai'" | grep -q 1; then
  echo "ng_ai does not exist yet: deploy the version with the AI assistant first" >&2
  exit 1
fi
compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$OWNER" -d "$DB" -c "ALTER ROLE ng_ai LOGIN PASSWORD '$PW'" >/dev/null

( umask 077; echo "AI_DATABASE_URL=postgresql://ng_ai:$PW@postgres:5432/$DB" >> .env )
echo "ng_ai can log in now. Add ANTHROPIC_API_KEY to .env if missing, then run split-env.sh and up."

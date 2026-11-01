#!/usr/bin/env bash
# משתמש מסד מוגבל לבוט ול-API: קריאה וכתיבה בטבלאות בלבד, בלי superuser ובלי שינוי מבנה.
# המיגרציות ממשיכות לרוץ במשתמש הבעלים. מריצים פעם אחת לכל סביבה, קודם בסביבת הבדיקות.
# שימוש (מתיקיית הפרויקט בשרת):  bash deploy/server/create-app-role.sh <prod|staging>
# אחר כך מעלים גרסה (או מריצים up), ו-split-env.sh מעביר את הבוט וה-API למשתמש החדש.
# חזרה אחורה: מוחקים את השורה APP_DATABASE_URL מ-.env ומעלים שוב.
set -euo pipefail
ENV_NAME="${1:?usage: create-app-role.sh <prod|staging>}"
cd "$(dirname "$0")/../.."
[ -f .env ] || { echo "Missing .env" >&2; exit 1; }
grep -q '^APP_DATABASE_URL=' .env && { echo "APP_DATABASE_URL already set"; exit 0; }

compose() { docker compose -f deploy/docker-compose.yml --env-file "deploy/env/$ENV_NAME.compose" "$@"; }
OWNER=$(grep '^POSTGRES_USER=' .env | cut -d= -f2-)
DB=$(grep '^POSTGRES_DB=' .env | cut -d= -f2-)
PW=$(openssl rand -hex 24)

compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$OWNER" -d "$DB" <<SQL
CREATE ROLE ng_app LOGIN PASSWORD '$PW' NOSUPERUSER NOCREATEDB NOCREATEROLE;
GRANT CONNECT ON DATABASE "$DB" TO ng_app;
GRANT USAGE ON SCHEMA public TO ng_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ng_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ng_app;
-- טבלאות שמיגרציות עתידיות ייצרו
ALTER DEFAULT PRIVILEGES FOR ROLE "$OWNER" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ng_app;
ALTER DEFAULT PRIVILEGES FOR ROLE "$OWNER" IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ng_app;
-- בלי גישה להיסטוריית המיגרציות
REVOKE ALL ON "_prisma_migrations" FROM ng_app;
SQL

( umask 077; echo "APP_DATABASE_URL=postgresql://ng_app:$PW@postgres:5432/$DB" >> .env )
echo "Created ng_app. Deploy again to switch the bot and the API to it."

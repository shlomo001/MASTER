# החלפת סודות

**מתי:** כל רבעון, כשמישהו עם גישה עוזב, ומיד אם סוד נחשף (גם בצ'אט, בצילום מסך או בקומיט שנמחק).

אחרי כל שינוי ב-`.env` בשרת של ייצור, מתוך `~/newgamers-staff`:
```bash
bash deploy/server/split-env.sh . && docker compose -f deploy/docker-compose.yml --env-file deploy/env/prod.compose up -d --no-build
```
אם `NG_VERSION` לא מוגדר, מוסיפים לפני הפקודה `NG_VERSION=$(cat .current-version)`.

| סוד | איפה מחליפים | איפה מעדכנים |
|---|---|---|
| טוקן הבוט | Developer Portal ← Bot ← Reset Token | `DISCORD_BOT_TOKEN` ב-`.env` בשרת, וב-`.env` במחשב אם צריך |
| Client Secret | Developer Portal ← OAuth2 ← Reset Secret | `DISCORD_CLIENT_SECRET` ב-`.env` בשרת |
| סיסמת המסד | ראו בהמשך | `POSTGRES_PASSWORD` ו-`DATABASE_URL` |
| מפתח ה-CI | `ssh-keygen -t ed25519`, ו-`install-gate.sh` עם המפתח הציבורי החדש | הסוד `NG_DEPLOY_SSH_KEY`, ומחיקת המפתח הישן מ-`authorized_keys` |
| טוקן Netlify | Netlify ← User settings ← Applications | הסוד `NETLIFY_AUTH_TOKEN` |
| Webhook ההתראות | הגדרות הערוץ ← Integrations ← Webhooks | הסוד `ALERT_WEBHOOK_URL`, ואז **Staging setup** |
| בוט הבדיקות | כמו הבוט הראשי, באפליקציית הבדיקות | הסודות `STAGING_*`, ואז **Staging setup** |
| מפתח Claude (עוזר AI) | platform.claude.com ← API keys: יוצרים חדש ומוחקים את הישן | `ANTHROPIC_API_KEY` ב-`.env` בשרת |
| סיסמת `ng_ai` (עוזר AI) | מוחקים את השורה `AI_DATABASE_URL` מ-`.env` ומריצים שוב `create-ai-role.sh` | נוצרת לבד |

## סיסמת המסד
```bash
docker compose -f deploy/docker-compose.yml exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "ALTER ROLE \"$POSTGRES_USER\" PASSWORD '"'"'הסיסמה-החדשה'"'"'"'
```
אחר כך מעדכנים את `POSTGRES_PASSWORD` ואת `DATABASE_URL` ב-`.env` ומעלים מחדש, כמו בפקודה למעלה.

## אחרי החלפה
- `/api/ready` מחזיר `{"ok":true}`, והתחברות לאתר עובדת.
- הסוד הישן באמת לא עובד.
- מוחקים עותקים ישנים של `.env`, כמו `~/backups/newgamers-env.bak-*`.

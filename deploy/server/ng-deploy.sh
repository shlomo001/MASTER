#!/usr/bin/env bash
# השער של ההעלאות בשרת. מפתח ה-SSH של ה-CI מוגבל לסקריפט הזה בלבד (command= ב-authorized_keys),
# כך שגם אם המפתח דולף אפשר רק להעלות גרסה, ואי אפשר להריץ פקודה חופשית או לקרוא סודות.
#
#   load <tag>                 טוען אימג' מ-stdin (docker save | gzip)
#   has <tag>                  האם האימג' קיים ועבר בסביבת הבדיקות
#   up <env> <tag>             העלאה עם גיבוי, מיגרציה ובדיקת תקינות. כישלון: חוזר לגרסה הקודמת
#   rollback <env>             חזרה לגרסה הקודמת (אימג' בלבד; מיגרציות רק קדימה)
#   mark-passed <tag>          סביבת הבדיקות רצה על הגרסה הזו ותקינה: מאשר אותה לייצור
#   set-env <env>              מעדכן הגדרות מ-stdin (KEY=VALUE), רק מרשימה קבועה
#   status [env]               מה רץ עכשיו
#
# <env>: prod | staging. <tag>: מזהה של 40 תווים (git tree hash).
set -euo pipefail

BASE="${NG_BASE:-$HOME}"
REPO=newgamers-staff
KEEP_IMAGES=3
HEALTH_TIMEOUT="${NG_HEALTH_TIMEOUT:-240}"

die() { echo "ng-deploy: $*" >&2; exit 1; }

# הפקודה מגיעה מ-SSH_ORIGINAL_COMMAND (מפתח ה-CI) או מהארגומנטים (הפעלה ידנית בשרת)
if [ -n "${SSH_ORIGINAL_COMMAND:-}" ]; then
  # תווים מיוחדים נדחים לפני הכול. לא מועבר ל-shell, אז אין הרצת פקודות דרך הקלט
  case "$SSH_ORIGINAL_COMMAND" in
    *[!a-zA-Z0-9\ _-]*) die "invalid characters in command" ;;
  esac
  read -r -a ARGS <<< "$SSH_ORIGINAL_COMMAND"
else
  ARGS=("$@")
fi
CMD="${ARGS[0]:-}"

valid_tag() { [[ "$1" =~ ^[0-9a-f]{40}$ ]] || die "invalid tag"; }
valid_env() { case "$1" in prod|staging) ;; *) die "invalid environment" ;; esac; }
dir_of() { if [ "$1" = prod ]; then echo "$BASE/newgamers-staff"; else echo "$BASE/newgamers-staging"; fi; }
image_of() { echo "$REPO:$1"; }

compose() {
  local env="$1" version="$2"; shift 2
  (cd "$(dir_of "$env")" && NG_VERSION="$version" docker compose -f deploy/docker-compose.yml --env-file "deploy/env/$env.compose" "$@")
}

# קובצי ההעלאה מגיעים עם האימג', אז הם תואמים בדיוק לגרסה. הקודמים מוחלפים רק אחרי שהכול נפרס
install_files() {
  local dir="$1" tag="$2" tmp
  tmp="$dir/.deploy.new"
  mkdir -p "$dir"
  rm -rf "$tmp"
  mkdir -p "$tmp"
  docker run --rm --network none --entrypoint tar "$(image_of "$tag")" -C /app/deploy -cf - . | tar -xf - -C "$tmp"
  rm -rf "$dir/deploy"
  mv "$tmp" "$dir/deploy"
}

# חזרה לגרסה קודמת: רק הבוט וה-API, בלי מיגרציות. המסד יכול כבר להיות חדש מהקוד הישן,
# ובדיקת המבנה של המיגרציות הייתה נכשלת וחוסמת את החזרה בדיוק כשהיא נחוצה.
start_previous() {
  compose "$1" "$2" up -d --no-build --no-deps bot api
}

wait_healthy() {
  local env="$1" version="$2" deadline=$(( $(date +%s) + HEALTH_TIMEOUT )) svc id state ok
  while [ "$(date +%s)" -lt "$deadline" ]; do
    ok=1
    for svc in api bot; do
      id=$(compose "$env" "$version" ps -q "$svc")
      state=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || echo missing)
      [ "$state" = healthy ] || ok=0
    done
    [ "$ok" = 1 ] && return 0
    sleep 5
  done
  return 1
}

prune_images() {
  local keep=() env d f
  for env in prod staging; do
    d=$(dir_of "$env")
    for f in current-version previous-version; do
      [ -f "$d/.$f" ] && keep+=("$(cat "$d/.$f")")
    done
  done
  docker images "$REPO" --format '{{.Tag}}' | grep -E '^[0-9a-f]{40}$' | tail -n "+$(( KEEP_IMAGES + 1 ))" | while read -r old; do
    case " ${keep[*]:-} " in *" $old "*) ;; *) docker image rm "$(image_of "$old")" >/dev/null 2>&1 || true ;; esac
  done
  docker image prune -f >/dev/null 2>&1 || true
}

do_up() {
  local env="$1" tag="$2" dir prev
  dir=$(dir_of "$env")
  docker image inspect "$(image_of "$tag")" >/dev/null 2>&1 || die "image not loaded: $tag"
  # לייצור עולה רק גרסה שעברה בסביבת הבדיקות. נאכף כאן, ולא רק ב-CI
  if [ "$env" = prod ] && [ ! -f "$(dir_of staging)/.passed/$tag" ]; then
    die "$tag did not pass staging; refusing to deploy to production"
  fi
  [ -f "$dir/.env" ] || die "$dir/.env is missing"
  prev=$(cat "$dir/.current-version" 2>/dev/null || true)

  install_files "$dir" "$tag"
  bash "$dir/deploy/server/split-env.sh" "$dir"

  # גיבוי לפני מיגרציה: אם הגיבוי נכשל, לא מעלים. בהעלאה ראשונה אין עדיין מסד לגבות
  if [ "$env" = prod ] && [ -n "$(compose "$env" "$tag" ps -q postgres 2>/dev/null)" ]; then
    bash "$dir/deploy/backup.sh"
  fi

  echo "==> Deploying $tag to $env"
  if compose "$env" "$tag" up -d --no-build --remove-orphans && wait_healthy "$env" "$tag"; then
    [ -z "$prev" ] || [ "$prev" = "$tag" ] || echo "$prev" > "$dir/.previous-version"
    echo "$tag" > "$dir/.current-version"
    echo "$tag" > "$dir/DEPLOYED_VERSION"
    prune_images
    echo "==> $env is healthy on $tag"
    return 0
  fi

  echo "==> $env failed on $tag" >&2
  compose "$env" "$tag" ps -a >&2 || true
  compose "$env" "$tag" logs --tail 40 migrate api bot 2>&1 | cut -c1-300 >&2 || true
  if [ -n "$prev" ] && [ "$prev" != "$tag" ]; then
    echo "==> Rolling back $env to $prev" >&2
    install_files "$dir" "$prev"
    bash "$dir/deploy/server/split-env.sh" "$dir"
    if start_previous "$env" "$prev" && wait_healthy "$env" "$prev"; then
      bash "$dir/deploy/alert.sh" "ההעלאה של $tag ל-$env נכשלה, והמערכת חזרה לגרסה הקודמת ($prev)." || true
    else
      bash "$dir/deploy/alert.sh" "ההעלאה של $tag ל-$env נכשלה, וגם החזרה לגרסה הקודמת נכשלה! צריך לבדוק מיד." || true
    fi
  else
    bash "$dir/deploy/alert.sh" "ההעלאה של $tag ל-$env נכשלה, ואין גרסה קודמת לחזור אליה." || true
  fi
  return 1
}

do_rollback() {
  local env="$1" dir prev cur
  dir=$(dir_of "$env")
  prev=$(cat "$dir/.previous-version" 2>/dev/null || true)
  cur=$(cat "$dir/.current-version" 2>/dev/null || true)
  [ -n "$prev" ] || die "no previous version for $env"
  docker image inspect "$(image_of "$prev")" >/dev/null 2>&1 || die "previous image is gone: $prev"
  install_files "$dir" "$prev"
  bash "$dir/deploy/server/split-env.sh" "$dir"
  start_previous "$env" "$prev"
  wait_healthy "$env" "$prev" || die "$env is not healthy after rollback to $prev"
  echo "$prev" > "$dir/.current-version"
  echo "$prev" > "$dir/DEPLOYED_VERSION"
  echo "$cur" > "$dir/.previous-version"
  echo "==> $env rolled back to $prev"
}

do_mark_passed() {
  local tag="$1" d cur
  d=$(dir_of staging)
  cur=$(cat "$d/.current-version" 2>/dev/null || true)
  [ "$cur" = "$tag" ] || die "staging is not running $tag"
  wait_healthy staging "$tag" || die "staging is not healthy"
  mkdir -p "$d/.passed"
  touch "$d/.passed/$tag"
  # רק האחרונים נשמרים
  ls -1t "$d/.passed" | tail -n +21 | while read -r old; do rm -f "$d/.passed/$old"; done
  echo "==> $tag passed staging"
}

# מה מותר לעדכן מרחוק. סודות הייצור לא עוברים כאן, חוץ מכתובת ההתראות
SETTABLE_STAGING='DISCORD_BOT_TOKEN|DISCORD_APP_ID|DISCORD_GUILD_ID|DISCORD_CLIENT_SECRET|WEB_ORIGINS|OWNER_IDS|ALERT_WEBHOOK_URL|BRAND_IMAGE_URL|MANAGER_ROLE_ID'
SETTABLE_PROD='ALERT_WEBHOOK_URL'

do_set_env() {
  local env="$1" dir file allowed line key value
  dir=$(dir_of "$env"); file="$dir/.env"
  if [ "$env" = prod ]; then allowed="$SETTABLE_PROD"; else allowed="$SETTABLE_STAGING"; fi
  mkdir -p "$dir"
  ( umask 077; [ -f "$file" ] || : > "$file" )
  if [ "$env" = staging ] && ! grep -q '^POSTGRES_PASSWORD=' "$file"; then
    local pw; pw=$(openssl rand -hex 24)
    { echo "POSTGRES_USER=ng"; echo "POSTGRES_PASSWORD=$pw"; echo "POSTGRES_DB=newgamers_staging"
      echo "DATABASE_URL=postgresql://ng:$pw@postgres:5432/newgamers_staging"; echo "DRY_RUN=false"; echo "INSTANCE_NAME=staging"; } >> "$file"
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    [ -n "$line" ] || continue
    key="${line%%=*}"; value="${line#*=}"
    echo "$key" | grep -Eqx "$allowed" || die "not allowed: $key"
    case "$value" in *$'\r'*|*"'"*|*'"'*|*'`'*|*'$'*) die "invalid value for $key" ;; esac
    if [ "$key" = ALERT_WEBHOOK_URL ]; then
      case "$value" in https://discord.com/api/webhooks/*) ;; *) die "ALERT_WEBHOOK_URL must be an https Discord webhook" ;; esac
    fi
    grep -v "^$key=" "$file" > "$file.tmp" || true
    echo "$key=$value" >> "$file.tmp"
    mv "$file.tmp" "$file"
    chmod 600 "$file"
    echo "updated $key"
  done
}

do_status() {
  local env d
  for env in ${1:-prod staging}; do
    d=$(dir_of "$env")
    echo "$env current=$(cat "$d/.current-version" 2>/dev/null || echo none) previous=$(cat "$d/.previous-version" 2>/dev/null || echo none)"
  done
  df -h "$BASE" | tail -1
}

case "$CMD" in
  load)
    [ "${#ARGS[@]}" = 2 ] || die "usage: load <tag>"; valid_tag "${ARGS[1]}"
    gunzip -c | docker load >/dev/null
    docker image inspect "$(image_of "${ARGS[1]}")" >/dev/null 2>&1 || die "the loaded image has no tag ${ARGS[1]}"
    echo "loaded ${ARGS[1]}"
    ;;
  has)
    [ "${#ARGS[@]}" = 2 ] || die "usage: has <tag>"; valid_tag "${ARGS[1]}"
    docker image inspect "$(image_of "${ARGS[1]}")" >/dev/null 2>&1 || die "image not loaded"
    [ -f "$(dir_of staging)/.passed/${ARGS[1]}" ] || die "did not pass staging"
    echo "ready ${ARGS[1]}"
    ;;
  up)
    [ "${#ARGS[@]}" = 3 ] || die "usage: up <env> <tag>"; valid_env "${ARGS[1]}"; valid_tag "${ARGS[2]}"
    do_up "${ARGS[1]}" "${ARGS[2]}"
    ;;
  rollback)
    [ "${#ARGS[@]}" = 2 ] || die "usage: rollback <env>"; valid_env "${ARGS[1]}"
    do_rollback "${ARGS[1]}"
    ;;
  mark-passed)
    [ "${#ARGS[@]}" = 2 ] || die "usage: mark-passed <tag>"; valid_tag "${ARGS[1]}"
    do_mark_passed "${ARGS[1]}"
    ;;
  set-env)
    [ "${#ARGS[@]}" = 2 ] || die "usage: set-env <env>"; valid_env "${ARGS[1]}"
    do_set_env "${ARGS[1]}"
    ;;
  status)
    [ "${#ARGS[@]}" -le 2 ] || die "usage: status [env]"
    if [ "${#ARGS[@]}" = 2 ]; then valid_env "${ARGS[1]}"; do_status "${ARGS[1]}"; else do_status; fi
    ;;
  *)
    die "unknown command"
    ;;
esac

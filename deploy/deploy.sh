#!/usr/bin/env bash
# העלאה ידנית מהמחשב, בונה על השרת. הדרך הרגילה היא תהליכי ה-CI (docs/runbooks/deploy.md).
# נשאר למקרה חירום, ולמעבר אליהם (Git Bash / Mac / Linux):
#   bash deploy/deploy.sh          ← הענף main מגיטהאב
#   bash deploy/deploy.sh dev      ← ענף אחר
# מעלה בדיוק את מה שנמצא בגיטהאב (לא שינויים מקומיים שלא נדחפו).
set -euo pipefail
BRANCH="${1:-main}"
HOST="${DEPLOY_HOST:-deploy@2.28.15.125}"
KEY="${DEPLOY_KEY:-$HOME/.ssh/family_bot}"
DIR=newgamers-staff
SSH=(ssh -i "$KEY" -o BatchMode=yes "$HOST")

cd "$(dirname "$0")/.."
git fetch -q origin "$BRANCH"
REV=$(git rev-parse --short "origin/$BRANCH")
echo "==> Deploying origin/$BRANCH ($REV) to $HOST"

"${SSH[@]}" "test -f ~/$DIR/.env" || { echo "Missing ~/$DIR/.env on the server (see deploy/README.md)"; exit 1; }

# הקוד הישן נמחק (חוץ מ-.env) כדי שקבצים שנמחקו בגיט לא יישארו
git archive --format=tar "origin/$BRANCH" | "${SSH[@]}" "
  set -e
  cd ~/$DIR
  find . -mindepth 1 -maxdepth 1 ! -name '.env*' ! -name .current-version ! -name .previous-version -exec rm -rf {} +
  tar -x
  echo $REV > DEPLOYED_VERSION
"

"${SSH[@]}" "cd ~/$DIR && bash deploy/server/split-env.sh . && docker compose -f deploy/docker-compose.yml up -d --build --remove-orphans && docker compose -f deploy/docker-compose.yml ps"
echo "==> Done. Logs: ssh -i $KEY $HOST 'cd ~/$DIR && docker compose -f deploy/docker-compose.yml logs -f bot'"

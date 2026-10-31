#!/usr/bin/env bash
# התקנה חד-פעמית בשרת (משתמש deploy): מתקין את השער, ונותן למפתח ה-CI גישה אליו בלבד.
# שימוש:  bash deploy/server/install-gate.sh "<המפתח הציבורי של ה-CI>"
set -euo pipefail
PUBKEY="${1:?usage: install-gate.sh '<ssh public key>'}"
case "$PUBKEY" in
  ssh-ed25519\ *) ;;
  *) echo "Expected an ssh-ed25519 public key" >&2; exit 1 ;;
esac
SRC="$(cd "$(dirname "$0")" && pwd)/ng-deploy.sh"

mkdir -p "$HOME/bin" "$HOME/.ssh" "$HOME/newgamers-staging"
install -m 755 "$SRC" "$HOME/bin/ng-deploy"
chmod 700 "$HOME/.ssh"
touch "$HOME/.ssh/authorized_keys"
chmod 600 "$HOME/.ssh/authorized_keys"

# restrict: בלי מסוף, בלי העברת פורטים ובלי סוכן. כל חיבור עם המפתח הזה מריץ רק את השער
LINE="restrict,command=\"$HOME/bin/ng-deploy\" $PUBKEY"
grep -qF "$PUBKEY" "$HOME/.ssh/authorized_keys" || echo "$LINE" >> "$HOME/.ssh/authorized_keys"
echo "Gate installed: $HOME/bin/ng-deploy"

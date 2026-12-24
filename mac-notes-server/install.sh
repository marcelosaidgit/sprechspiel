#!/bin/bash
# Installs the Imaginary friend notes server on this Mac:
#  - runs it in the background whenever you're logged in (launchd)
#  - publishes it on a public HTTPS address with Tailscale Funnel
# Run:  bash install.sh   Off/on: --off / --on   Uninstall: --uninstall
set -euo pipefail
DIR="$HOME/.imaginary-friend"
PLIST="$HOME/Library/LaunchAgents/com.imaginaryfriend.notes.plist"
PORT=8787
TS=$(command -v tailscale || echo "/Applications/Tailscale.app/Contents/MacOS/Tailscale")

case "${1:-}" in
  --off) "$TS" funnel --https=443 off; echo "Public address switched off. Notes now wait on the phone."; exit 0 ;;
  --on)  "$TS" funnel --bg "$PORT"; echo "Public address switched on."; exit 0 ;;
esac

if [[ "${1:-}" == "--uninstall" ]]; then
  launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  "$TS" funnel --https=443 off 2>/dev/null || true
  echo "Removed. Your notes stay in ~/Documents/Imaginary friend notes."
  exit 0
fi

if ! /usr/bin/python3 -c 'print()' >/dev/null 2>&1; then
  echo "Python 3 is missing. macOS will offer to install the Command Line Tools: accept, then run this script again."
  xcode-select --install || true
  exit 1
fi

mkdir -p "$DIR"
cp "$(dirname "$0")/notes_server.py" "$DIR/notes_server.py"
/usr/bin/python3 - <<'PY'
import secrets, pathlib
p = pathlib.Path.home() / ".imaginary-friend" / "token"
if not p.exists():
    p.write_text(secrets.token_urlsafe(18)); p.chmod(0o600)
PY

mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.imaginaryfriend.notes</string>
  <key>ProgramArguments</key><array><string>/usr/bin/python3</string><string>$DIR/notes_server.py</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$DIR/server.log</string>
  <key>StandardErrorPath</key><string>$DIR/server.log</string>
</dict></plist>
PL
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
sleep 1
curl -fsS "http://127.0.0.1:$PORT/" >/dev/null && echo "✅ Notes server is running."

if [[ ! -x "$TS" ]] && ! command -v tailscale >/dev/null; then
  echo "Tailscale isn't installed. Install it from https://tailscale.com/download/mac, sign in, then run this script again."
  exit 1
fi
"$TS" funnel --bg "$PORT"
URL=$("$TS" status --json | /usr/bin/python3 -c 'import json,sys; print("https://" + json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')

echo
echo "Paste these into the app (📝 Notes → Connection):"
echo "  Server address: $URL"
echo "  Password:       $(cat "$DIR/token")"
echo
echo "Notes are saved in: ~/Documents/Imaginary friend notes"

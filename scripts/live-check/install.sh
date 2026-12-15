#!/bin/bash
# Install or update the RaiseMark live check on this Mac (D13, docs/08 §11): copies main's
# runner into ~/Library/Application Support/RaiseMark Live Check and loads the LaunchAgent.
# Runs in: bash on the owner's Mac, from a checkout of this repo. Copies main's committed files
# (git show origin/main:...), never the working tree, so an uncommitted or branch copy can't be
# installed by mistake.
# Must never: read, print or store the token (the owner adds it to Keychain themself).
# Shared with: scripts/live-check/raisemark-live-check.sh, scripts/live-check/com.raisemark.live-check.plist.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
git fetch -q origin main
DEST="$HOME/Library/Application Support/RaiseMark Live Check"
PLIST="$HOME/Library/LaunchAgents/com.raisemark.live-check.plist"
mkdir -p "$DEST" "$HOME/Library/LaunchAgents"
git show origin/main:scripts/live-check/raisemark-live-check.sh > "$DEST/raisemark-live-check.sh"
chmod 700 "$DEST/raisemark-live-check.sh"
node_dir=$(dirname "$(command -v node)")
git show origin/main:scripts/live-check/com.raisemark.live-check.plist \
  | sed -e "s#__HOME__#$HOME#g" -e "s#__PATH__#$node_dir:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin#g" > "$PLIST"
launchctl bootout "gui/$(id -u)/com.raisemark.live-check" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
if security find-generic-password -s raisemark-live-check > /dev/null 2>&1; then
  echo "Installed. The live check runs every 10 minutes; its log is $DEST/live-check.log"
else
  echo "Installed, but the Keychain item raisemark-live-check is missing: add the token as described in docs/08 §11."
fi

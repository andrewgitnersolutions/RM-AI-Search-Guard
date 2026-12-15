#!/bin/bash
# RaiseMark live check runner (D13). launchd starts this every 10 minutes and after the Mac
# wakes (com.raisemark.live-check.plist). It keeps a copy of main's scripts, never staging's or a
# candidate's, and runs `node scripts/live-check/run.mjs poll` from it. When a release candidate
# is waiting, that opens a test window with it loaded and asks the owner Pass / Fail / Later,
# then posts the answer to GitHub.
# Runs in: bash on the owner's Mac, as the owner, from ~/Library/Application Support/RaiseMark Live Check
# (install.sh copies it there from main). Network: github.com (public clone, API with the token)
# and, through run.mjs, a separate test browser window the owner looks at.
# Must never: print the token, run code from any branch but main, or run two checks at once.
# Shared with: scripts/live-check/run.mjs, scripts/live-check/install.sh, docs/08 §11.
set -euo pipefail
HOME_DIR="$HOME/Library/Application Support/RaiseMark Live Check"
REPO="${RM_REPO:-andrewgitnersolutions/RM-AI-Search-Guard}"
LOG="$HOME_DIR/live-check.log"
mkdir -p "$HOME_DIR"
cd "$HOME_DIR"
exec >> "$LOG" 2>&1
# Keep the log short: it only ever holds statuses and errors, never page text.
if [ "$(wc -l < "$LOG")" -gt 2000 ]; then tail -n 1000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"; fi
stamp() { date '+%Y-%m-%d %H:%M'; }

# One check at a time: the owner's dialog stays up to 55 minutes, longer than a tick. A lock
# older than 2 hours is from a run that died.
LOCK="$HOME_DIR/.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +120 2>/dev/null)" ]; then rm -rf "$LOCK"; mkdir "$LOCK"; else exit 0; fi
fi
trap 'rm -rf "$LOCK"' EXIT

# The token lives in the login Keychain (docs/08 §11), never in a file or the environment of launchd.
if ! RM_LIVE_CHECK_TOKEN=$(security find-generic-password -s raisemark-live-check -w 2>/dev/null); then
  echo "$(stamp) no Keychain item named raisemark-live-check; see docs/08 §11"
  exit 1
fi
export RM_LIVE_CHECK_TOKEN RM_REPO="$REPO"

if [ ! -d repo.git ]; then git clone -q --bare --filter=blob:none "https://github.com/$REPO.git" repo.git; fi
git -C repo.git fetch -q origin "+refs/heads/main:refs/heads/main"
main=$(git -C repo.git rev-parse main)
if [ "$(cat pinned/.sha 2>/dev/null || true)" != "$main" ]; then
  rm -rf pinned.new && mkdir pinned.new
  git -C repo.git archive main | tar -x -C pinned.new
  # --ignore-scripts: no dependency install scripts run on the Mac.
  (cd pinned.new && npm ci --ignore-scripts --no-audit --no-fund --silent && npx --no-install playwright install chromium > /dev/null)
  echo "$main" > pinned.new/.sha
  rm -rf pinned && mv pinned.new pinned
  echo "$(stamp) using main ${main:0:7}"
fi

if out=$(node pinned/scripts/live-check/run.mjs poll 2>&1); then
  echo "$(stamp) $out"
else
  echo "$(stamp) $out"
fi
case "$out" in
  error:*|"live check:"*)
    osascript -e "display notification \"$(printf '%s' "${out:0:120}" | tr -d '"\\')\" with title \"RaiseMark live check\"" > /dev/null 2>&1 || true ;;
esac

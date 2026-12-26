#!/bin/zsh
# README screenshots at 13-inch MacBook size (1440x900 points, saved at 2x).
# Start the demo first:  python3 scripts/demo_server.py
set -euo pipefail
root="${0:A:h:h}"; url="${1:-http://127.0.0.1:8790}"
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[[ -x "$chrome" ]] || { echo "Needs Google Chrome for headless screenshots."; exit 1; }
mkdir -p "$root/docs/images"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
shot(){ "$chrome" --headless=new --hide-scrollbars --force-device-scale-factor=2 --window-size=1440,900 \
    --user-data-dir="$work/profile-$4" --no-first-run --virtual-time-budget="$2" --screenshot="$3" "$1" >/dev/null 2>&1; }
moving(){   # the music moves: take a few moments and keep the busiest one (most drawn = largest file)
  for budget in 5000 5150 5300 5450 5600 5750 5900 6050; do shot "$url/?tab=$1" $budget "$work/$1-$budget.png" $1; done
  cp "$(ls -S "$work"/$1-*.png | head -1)" "$root/docs/images/$1.png"; }
still(){ for tab in music rooms sound settings; do shot "$url/?tab=$tab" 6000 "$root/docs/images/$tab.png" still; done; }
pids=(); moving listen & pids+=$!; moving visual & pids+=$!; still & pids+=$!
for pid in $pids; do wait $pid; done
cp "$root/docs/images/visual.png" "$root/docs/images/home.png"
ls "$root/docs/images"

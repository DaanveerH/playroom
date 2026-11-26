#!/bin/zsh
# README screenshots at 13-inch MacBook size (1440x900 points, saved at 2x).
# Start the demo first:  python3 scripts/demo_server.py
set -euo pipefail
root="${0:A:h:h}"; url="${1:-http://127.0.0.1:8790}"
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[[ -x "$chrome" ]] || { echo "Needs Google Chrome for headless screenshots."; exit 1; }
mkdir -p "$root/docs/images"
shot(){ "$chrome" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 --window-size=1440,900 \
    --virtual-time-budget="$2" --screenshot="$3" "$url/?tab=$1" 2>/dev/null; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
for tab in listen music rooms sound visual; do
  if [[ $tab == listen || $tab == visual ]]; then
    # The music moves: take a few moments and keep the busiest one (most drawn = largest file).
    for budget in 5000 5150 5300 5450 5600 5750 5900 6050; do shot $tab $budget "$work/$tab-$budget.png"; done
    cp "$(ls -S "$work"/$tab-*.png | head -1)" "$root/docs/images/$tab.png"
  else
    shot $tab 6000 "$root/docs/images/$tab.png"
  fi
  echo "docs/images/$tab.png"
done

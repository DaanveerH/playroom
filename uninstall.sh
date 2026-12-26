#!/bin/zsh
# Remove the app and its audio helper. Your settings, map and prepared audio stay, unless you add --data.
# Your music and downloads are never touched.
set -euo pipefail
root="${0:A:h}"
case "${1:-}" in ''|--data) ;; *) echo 'Usage: ./uninstall.sh [--data]'; exit 1;; esac
get(){ /usr/bin/python3 "$root/identity.py" "$1"; }
name=$(get name); label=$(get label)
osascript -e "if application \"$name\" is running then tell application \"$name\" to quit" 2>/dev/null || true
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$label.plist"
rm -rf "$HOME/Applications/$name.app"
data="$HOME/Library/Application Support/$name"
if [[ "${1:-}" == --data && -d "$data" ]]; then
  read -q "answer?Also move your settings, map and caches ($data) to the Trash? [y/N] " || { echo; echo 'Kept.'; exit 0; }
  echo; mv "$data" "$HOME/.Trash/$name data $(date +%Y-%m-%d-%H%M%S)"
elif [[ -d "$data" ]]; then echo "Your settings and map are still in $data"; fi
echo "Removed $name."

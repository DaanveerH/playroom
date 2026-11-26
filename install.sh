#!/bin/zsh
set -euo pipefail
root="${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
command -v ffmpeg >/dev/null || { echo 'Install FFmpeg first: brew install ffmpeg'; exit 1; }
command -v ffprobe >/dev/null || { echo 'Install FFmpeg first: brew install ffmpeg'; exit 1; }
"$root/build.sh"
app="$HOME/Applications/Play Room.app"
job="$HOME/Library/LaunchAgents/io.github.daanveerh.playroom.media.plist"
for name in "Play Room" "Roomtone"; do
  osascript -e "if application \"$name\" is running then tell application \"$name\" to quit" 2>/dev/null || true
done
launchctl bootout "gui/$(id -u)/io.github.daanveerh.playroom.media" 2>/dev/null || true
# Replace the app's previous name, Roomtone. Settings move over on first launch.
launchctl bootout "gui/$(id -u)/io.github.daanveerh.roomtone.media" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/io.github.daanveerh.roomtone.media.plist"
rm -rf "$HOME/Applications/Roomtone.app"
mkdir -p "$HOME/Applications"
rm -rf "$app"
ditto "$root/dist/Play Room.app" "$app"
/usr/bin/python3 "$root/install.py" "$app" --media-agent
launchctl bootstrap "gui/$(id -u)" "$job"
command -v yt-dlp >/dev/null || echo 'Optional: brew install yt-dlp to save music from links.'
echo "Installed. Open Play Room from ~/Applications."

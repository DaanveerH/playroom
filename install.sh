#!/bin/zsh
# Build and install the app, or update it. The version you have stays in place until the new one is ready.
set -euo pipefail
root="${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
xcode-select -p >/dev/null 2>&1 || { echo "Install Apple's Command Line Tools first: xcode-select --install"; exit 1; }
for tool in ffmpeg ffprobe; do
  command -v $tool >/dev/null || { echo 'Install FFmpeg first: brew install ffmpeg'; exit 1; }
done
get(){ /usr/bin/python3 "$root/identity.py" "$1"; }
name=$(get name); label=$(get label); original=$(get original)
"$root/build.sh"
apps="$HOME/Applications"; app="$apps/$name.app"; new="$apps/.$name.new.app"; old="$apps/.$name.old.app"
job="$HOME/Library/LaunchAgents/$label.plist"; domain="gui/$(id -u)"
mkdir -p "$apps"

# Finish or undo an install that was interrupted halfway.
[[ -d "$app" || ! -d "$old" ]] || mv "$old" "$app"
rm -rf "$new" "$old"
ditto "$root/dist/$name.app" "$new"

quit(){ osascript -e "if application \"$1\" is running then tell application \"$1\" to quit" 2>/dev/null || true; }
stop_helper(){   # bootout returns before the helper is gone, so wait for it
  launchctl bootout "$domain/$1" 2>/dev/null || true
  for _ in {1..50}; do launchctl print "$domain/$1" >/dev/null 2>&1 || return 0; sleep .1; done
}
start_helper(){
  for _ in {1..10}; do launchctl bootstrap "$domain" "$job" 2>/dev/null && return 0; sleep .5; done
  return 1
}
quit "$name"; stop_helper "$label"
[[ ! -d "$app" ]] || mv "$app" "$old"
mv "$new" "$app"
if ! { /usr/bin/python3 "$root/install.py" "$app" --agent-only && start_helper; }; then
  if [[ -d "$old" ]]; then
    stop_helper "$label"; rm -rf "$app"; mv "$old" "$app"; start_helper || true
    echo 'The update did not finish, so your previous version is back.'
  else
    echo 'The app is installed, but its audio helper did not start. Log out and in, then run ./install.sh again.'
  fi
  exit 1
fi
rm -rf "$old"

if [[ "$original" == 1 ]]; then   # replace the app's previous name, Roomtone; its settings have moved over
  quit Roomtone; stop_helper io.github.daanveerh.roomtone.media
  rm -f "$HOME/Library/LaunchAgents/io.github.daanveerh.roomtone.media.plist"
  rm -rf "$apps/Roomtone.app"
fi
command -v yt-dlp >/dev/null || echo 'Optional: brew install yt-dlp to save music from links.'
command -v go-librespot >/dev/null || echo 'Optional: brew install go-librespot to play Spotify.'
echo "Installed $name $(get version). Open it from ~/Applications."

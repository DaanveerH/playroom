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
name=$(get name); label=$(get label); original=$(get original); port=$(get audio_port)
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
start_helper(){   # started means it answers, not only that launchd accepted it
  for _ in {1..10}; do launchctl bootstrap "$domain" "$job" 2>/dev/null && break; sleep .5; done
  for _ in {1..40}; do curl -s -o /dev/null -m 1 "http://127.0.0.1:$port/" && return 0; sleep .25; done
  return 1
}
quit "$name"; stop_helper "$label"
[[ "$original" != 1 ]] || stop_helper io.github.daanveerh.roomtone.media   # it used the same port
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
# Apply the floating transparent 3D icon directly on the bundle so Finder and the Dock keep its alpha silhouette.
if [[ -f "$app/Contents/Resources/AppIcon3D.png" ]]; then
  /usr/bin/swift -e 'import AppKit; let a = CommandLine.arguments; if let img = NSImage(contentsOfFile: a[1]) { _ = NSWorkspace.shared.setIcon(img, forFile: a[2], options: []) }' \
    "$app/Contents/Resources/AppIcon3D.png" "$app" 2>/dev/null || true
fi

if [[ "$original" == 1 ]]; then   # replace the app's previous name, Roomtone; its settings have moved over
  quit Roomtone; stop_helper io.github.daanveerh.roomtone.media
  rm -f "$HOME/Library/LaunchAgents/io.github.daanveerh.roomtone.media.plist"
  rm -rf "$apps/Roomtone.app"
fi
command -v yt-dlp >/dev/null || echo 'Optional: brew install yt-dlp to save music from links.'
command -v go-librespot >/dev/null || echo 'Optional: brew install go-librespot to play Spotify.'
echo "Installed $name $(get version). Open it from ~/Applications."

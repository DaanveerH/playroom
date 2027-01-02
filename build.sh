#!/bin/zsh
set -euo pipefail
root="${0:A:h}"
name=$(/usr/bin/python3 "$root/identity.py" name)
app="$root/dist/$name.app"
builddir=$(mktemp -d)
trap 'rm -rf "$builddir"' EXIT
rm -rf "$app"   # so files removed from the repo do not keep shipping
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/service/web"
cp "$root/App.swift" "$builddir/main.swift"
/usr/bin/swiftc -target "$(uname -m)-apple-macos13.0" -O "$builddir/main.swift" "$root/NativeVideo.swift" "$root/LocalAudio.swift" "$root/MediaKeys.swift" "$root/OtherSound.swift" -o "$app/Contents/MacOS/PlayRoom" -framework Cocoa -framework WebKit -framework AVFoundation -framework MediaPlayer -framework CoreAudio
for file in identity server sonos local library media video downloads spectrum blueprint musicbox spotify trackid beatgrid mixdesk decisions; do
  cp "$root/$file.py" "$app/Contents/Resources/service/"
done
cp "$root/app.json" "$app/Contents/Resources/service/"
cp "$root/web/"* "$app/Contents/Resources/service/web/"
/usr/bin/swift "$root/icon.swift" "$builddir"
/usr/bin/iconutil -c icns "$builddir/PlayRoom.iconset" -o "$app/Contents/Resources/AppIcon.icns"
cp "$builddir/AppIcon3D.png" "$app/Contents/Resources/AppIcon3D.png"
/usr/bin/python3 "$root/install.py" "$app"
# Sign with a stable local identity when there is one (scripts/make-signing-cert.sh), so macOS
# remembers the Local Network permission across rebuilds. Otherwise sign ad hoc.
identity="${PLAYROOM_SIGNING_NAME:-Play Room Local Signing}"
if security find-identity -v -p codesigning 2>/dev/null | grep -q "\"$identity\""; then
  /usr/bin/codesign --force --deep --sign "$identity" "$app"
else
  /usr/bin/codesign --force --deep --sign - "$app"
fi
echo "Built $app"

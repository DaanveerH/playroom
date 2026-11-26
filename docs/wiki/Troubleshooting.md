# Troubleshooting

**macOS asks for Local Network access every time.** The app is ad-hoc signed, so each build looks new to macOS. Run `./scripts/make-signing-cert.sh && ./install.sh` once; after you allow it one more time, it is remembered.

**No speakers found.** Be on the same Wi-Fi as the speakers (not a guest network), and check System Settings › Privacy & Security › Local Network has Play Room switched on. A speaker blinking orange is offline: unplug it for 30 seconds or check the Sonos app.

**A room is missing.** Play Room shows one Sonos household. If a speaker was set up in a different household, add it to the same system in the Sonos app.

**Rooms switch but the music restarts.** Some older speakers cannot hand over playback; Play Room then starts the same track at the same moment in the new room.

**Video is slow.** AV1, VP9 and video taller than 1440 pixels get a one-time 1080p copy on first show. A 2.5-hour set takes about 20 minutes on an M1.

**The Rooms tab shows boxes in a row.** That is the starter layout. Import a blueprint under Rooms › Set up rooms.

**Downloads fail.** Install or update yt-dlp: `brew install yt-dlp` or `brew upgrade yt-dlp`.

**Logs:** `~/Library/Application Support/Play Room/control.log` and `media.log`.

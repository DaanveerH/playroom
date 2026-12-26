# Troubleshooting

**macOS asks for Local Network access every time.** The app is ad-hoc signed, so each build looks new to macOS. Run `./scripts/make-signing-cert.sh && ./install.sh` once; after you allow it one more time, it is remembered.

**It says This Mac, not my Sonos.** No Sonos answered, so Play Room plays through the Mac's own sound output. Be on the same Wi-Fi as the speakers (not a guest network), and check System Settings › Privacy & Security › Local Network has Play Room switched on. A speaker blinking orange is offline: unplug it for 30 seconds or check the Sonos app. Play Room looks again every few seconds while the Mac is not playing; **Settings › Speakers › Find again** looks now.

**A room is missing.** Play Room shows one Sonos household. If a speaker was set up in a different household, add it to the same system in the Sonos app.

**Rooms switch but the music restarts.** Some older speakers cannot hand over playback; Play Room then starts the same track at the same moment in the new room.

**Video is slow.** AV1, VP9 and video taller than 1440 pixels get a one-time 1080p copy on first show. A 2.5-hour set takes about 20 minutes on an M1.

**The Rooms tab shows rooms in a row.** That is the starter layout. Move things with **Arrange**, change rooms or import a blueprint in Settings › Home map, or run setup again.

**Christmas is in the way.** Switch it off in Settings › General. The choice lasts for this winter.

**Saving from a link fails.** YouTube changes often. Press **Update** beside yt-dlp in Settings › About, then try again. Play Room already retries when YouTube refuses once.

**Playing files says it needs FFmpeg.** `brew install ffmpeg`, then try again. No restart needed.

**A room will not play Spotify.** Add Spotify in the Sonos app under Settings › Services. More in [Spotify](Spotify.md).

**Start setup again.** Settings › General › Run setup.

**Disk space.** Prepared audio and video copies can be cleared in Settings › Music. They are made again when needed.

**Logs:** Settings › About › Show in Finder, or `~/Library/Application Support/Play Room/control.log` and `media.log`.

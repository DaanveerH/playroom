# Play Room

Purpose: a small macOS Sonos controller with optional silent video above its controls.
Keep it lightweight. No Electron, web framework, cloud service, account, or AI search. The one exception is Spotify, opt-in and off until the user signs in.

- `App.swift`: AppKit window, WKWebView, menu, and local controller lifecycle.
- `NativeVideo.swift`: retained AVPlayer, speaker-clock sync, fast show/hide.
- `LocalAudio.swift`, `local.py`: this Mac as the speaker when no Sonos is found. `local.py` answers the controller's speaker calls; the app's own audio player makes the sound and reports its position.
- `MediaKeys.swift`, `OtherSound.swift`: media keys, headphone buttons and Control Center. Gives way to an app that starts playing later, and takes the keys back once every other app is quiet.
- `web/`: plain HTML, CSS, and JavaScript controls, no libraries, no build step. Loaded in this order, sharing one scope: `core.js` (helpers, connection, state), `player.js`, `rooms.js`, `sound.js`, `music.js`, `link.js`, `viz.js`, `settings.js` (the settings page), `app.js` (render, keyboard, start). `setup.js` is first run. `home.js` is the clickable 3D home (plan, furniture, camera, picking) from an optional `home.json` in Application Support; `stage.js` draws it with WebGL2; `season.js` places the Christmas tree, lights and snow; `arrange.js` is the map editor.
- `musicbox.py`: carols the app synthesises itself (public-domain tunes) into Application Support on first play.
- `server.py`, `sonos.py`: authenticated loopback API (8776), discovery, speaker commands.
- `media.py`: network audio server (8775), registered files only, byte-range seeking.
- `library.py`, `video.py`: local search and cached FFmpeg preparation; software-only video (AV1, VP9, >1440p) gets a one-time 1080p H.264 copy.
- `blueprint.py`: checks blueprints (the home format, docs/wiki/Blueprints.md) and builds the starter layout.
- `spectrum.py`: one-time FFmpeg frequency map per prepared track (10 slices/s, 32 bands) for the live visualizer.
- `spotify.py`: optional Spotify: runs go-librespot on loopback for sign-in, search and playlists; Sonos rooms play through their own linked account (docs/wiki/Spotify.md).
- `downloads.py`: links to YouTube and SoundCloud (or other sites yt-dlp knows): `lookup` describes one, `Downloader` saves into ~/Music/Play Room Downloads. The link always comes after `--`.
- `app.json`, `identity.py`: the app's name, bundle id, version and ports. Never write these anywhere else.
- `build.sh`: builds `dist/Play Room.app`; `install.sh` installs or updates it and its audio helper; `uninstall.sh` removes them.
- `scripts/demo_server.py`: the interface with pretend speakers; `scripts/screenshots.sh` for README images.

Wiki: docs/wiki/Home.md.

Checks: `./scripts/test.sh` (the same tests as `python3 -m unittest discover -v`, side by side) and `./build.sh` on macOS with FFmpeg.
Tests use temporary data and mock speakers. Never change real speaker playback in automated tests.
Keep video muted with audio tracks disabled. Hiding video must not stop Sonos or reload the player. On this Mac, sound comes only from `LocalAudio.swift`, except Spotify, which go-librespot plays.
Keep controller authentication and registered-file restrictions. Do not commit media, settings, logs, or personal paths.
Use only system frameworks and the Python standard library; FFmpeg, yt-dlp and go-librespot stay external programs, never bundled.
Blueprints of real homes are personal: keep `home.json` out of the repo. Colour is reserved for the music; the rest stays monochrome. At Christmas the lights show the music too, and Settings › General switches it all off. Words use the system font; monospace is for numbers, labels and the name.
Settings hold what you set now and then; anything changed while music plays stays on its tab.

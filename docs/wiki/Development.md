# Development

## Run the interface without speakers

```sh
python3 scripts/demo_server.py                      # http://127.0.0.1:8790
python3 scripts/demo_server.py --blueprint my-home.json
python3 scripts/demo_server.py --starter           # the furnished starter layout
python3 scripts/demo_server.py --setup six         # first run: none, blocked, offline, one, two, six, same
```

The demo is the real `server.py` with everything outside it replaced: speakers, music files, the spectrum (a synthetic 124 BPM beat), Spotify and downloads. A new action works there without being written twice. Its settings live in a temporary folder. Open a page directly with `?tab=listen|music|rooms|sound|visual`, or `?tab=settings&section=general|speakers|map|music|spotify|about`.

## Tests

```sh
./scripts/test.sh                 # each test in its own process, five at a time
SLOW=1 ./scripts/test.sh          # and list the slowest
python3 -m unittest discover -v   # the same tests, one after another
```

Tests use temporary folders and mock speakers. They never change real playback. CI runs them and `./build.sh` on macOS for every push.

## Build and install

```sh
./build.sh       # dist/Play Room.app
./install.sh     # installs to ~/Applications, registers the audio helper, updates safely
```

During UI work you can copy `web/` into the installed app instead of reinstalling:
`cp web/* ~/Applications/"Play Room.app"/Contents/Resources/service/web/`, then reopen the app.

## Signing and the Local Network prompt

macOS remembers the Local Network permission per code signature. Ad-hoc builds change signature every time, so macOS asks again. `scripts/make-signing-cert.sh` creates a self-signed "Play Room Local Signing" certificate once; `build.sh` uses it when present (or set `PLAYROOM_SIGNING_NAME` to another identity, such as an Apple Development certificate).

## Screenshots

With the demo running: `./scripts/screenshots.sh` writes `docs/images/*.png` at 1440×900, 2× (a 13-inch MacBook screen). It needs Google Chrome.

## Rules that keep it small

- No Electron, web framework, cloud service, account, or AI search. Spotify is the one exception, off until you connect it. Python standard library and system frameworks only; FFmpeg, yt-dlp and go-librespot stay external tools.
- Plain HTML, CSS and JavaScript in `web/`, no build step.
- Keep video muted with audio tracks disabled. Hiding video must not stop Sonos or reload the player.
- Keep controller authentication and the media helper's registered-file rule.
- Never commit media, settings, logs, blueprints of real homes, or personal paths.
- Colour is for the music. The rest of the interface stays monochrome.

## Forking checklist

1. Change `app.json`: `name`, `id` (your own bundle id), `author`, `version` and both ports. The build, installer, audio helper, data folder and downloads folder follow it, so your app can live beside this one.
2. Change the name people read in `web/` (the title and wordmark in `index.html`, the copy in `setup.js`), and the icon in `icon.swift`.
3. Run the demo, keep the tests passing.
4. Draw your own home in setup; it stays on your Mac.

# Development

## Run the interface without speakers

```sh
python3 scripts/demo_server.py                      # http://127.0.0.1:8790
python3 scripts/demo_server.py --blueprint my-home.json
python3 scripts/demo_server.py --starter           # the furnished starter layout
```

The demo serves the real `web/` files with pretend speakers, a sample library, and a synthetic 124 BPM beat for the visualizers. Grouping, volume and sound controls work against the pretend speakers. Open a tab directly with `?tab=listen|music|rooms|sound|visual`.

## Tests

```sh
python3 -m unittest discover -v
```

Tests use temporary folders and mock speakers. They never change real playback. CI runs them and `./build.sh` on macOS for every push.

## Build and install

```sh
./build.sh       # dist/Play Room.app
./install.sh     # installs to ~/Applications, registers the audio helper, replaces Roomtone
```

During UI work you can copy `web/` into the installed app instead of reinstalling:
`cp web/* ~/Applications/"Play Room.app"/Contents/Resources/service/web/`, then switch tabs to reload.

## Signing and the Local Network prompt

macOS remembers the Local Network permission per code signature. Ad-hoc builds change signature every time, so macOS asks again. `scripts/make-signing-cert.sh` creates a self-signed "Play Room Local Signing" certificate once; `build.sh` uses it when present (or set `PLAYROOM_SIGNING_NAME` to another identity, such as an Apple Development certificate).

## Screenshots

With the demo running: `./scripts/screenshots.sh` writes `docs/images/*.png` at 1440×900, 2× (a 13-inch MacBook screen). It needs Google Chrome.

## Rules that keep it small

- No Electron, web framework, cloud service, account, or AI search. Python standard library and system frameworks only; FFmpeg and yt-dlp stay external tools.
- Plain HTML, CSS and JavaScript in `web/`, no build step.
- Keep video muted with audio tracks disabled. Hiding video must not stop Sonos or reload the player.
- Keep controller authentication and the media helper's registered-file rule.
- Never commit media, settings, logs, blueprints of real homes, or personal paths.
- Colour is for the music. The rest of the interface stays monochrome.

## Forking checklist

1. Change the bundle identifier and helper label in `install.py`, `install.sh` and `App.swift` (`io.github.daanveerh.playroom`).
2. Run the demo, change `web/`, keep the tests passing.
3. Add a blueprint of your own home under Map settings; it stays on your Mac.

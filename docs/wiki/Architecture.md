# Architecture

Play Room is four small pieces that talk over localhost and your Wi-Fi.

```
 Play Room.app (Swift, AppKit)                         your Sonos speakers
 ├─ window: WKWebView showing web/  ──HTTP 127.0.0.1:8776──►  server.py ──UPnP/SOAP :1400──►  rooms
 ├─ native video (AVPlayer, muted)                              │
 └─ starts server.py                                            │ registers prepared audio
                                                                ▼
 media helper (launchd, keeps playing after you quit) ◄──HTTP :8775── speakers fetch the audio
```

| File | Job |
|---|---|
| `App.swift` | The window, menus, file pickers, and starting the controller. Only loads pages from `127.0.0.1:8776`. |
| `NativeVideo.swift` | A retained AVPlayer that follows the speaker's clock. Always muted; hiding it never stops the music. |
| `LocalAudio.swift` | This Mac's own audio player, used when no Sonos is found. Asks the controller four times a second what to do and reports its position. |
| `MediaKeys.swift` | Tells macOS what is playing, so the media keys, headphone buttons and Control Center reach Play Room. Another app that starts playing gets them, as usual. |
| `OtherSound.swift` | Whether another app is making sound, so the keys can come back once it is quiet: macOS leaves them with the last app that played, even paused. |
| `server.py` | The controller: an authenticated loopback API, speaker discovery and polling, grouping, playback, sound settings. |
| `sonos.py` | SOAP calls, SSDP discovery, the household topology, stereo pairs. |
| `local.py` | This Mac as a speaker: answers the controller's speaker calls (play, seek, volume, position) from what `LocalAudio.swift` reports. Plays only registered, prepared audio. |
| `media.py` | The audio helper: serves only registered, prepared files, with byte ranges for seeking. Also holds the data folder and the one-time move from Roomtone. |
| `library.py` | Finds music, fuzzy search, prepares audio with FFmpeg. |
| `video.py` | Picks a picture the Mac can play smoothly: the original, a repackaged copy, or a one-time 1080p H.264 copy for AV1, VP9 or over 1440p. |
| `spectrum.py` | A one-time frequency map of each prepared track for the visualizers. |
| `blueprint.py` | Checks blueprints, builds the starter layout, draws a home from setup's answers, and resizes, adds and removes rooms. |
| `spotify.py` | Optional Spotify: runs go-librespot, asks it for search and playlists, and builds the Sonos queue entries. |
| `trackid.py` | Extracts short windows from the current registered audio, estimates tuning, and runs the selected recognition checks. |
| `identity.py`, `app.json` | The app's name, bundle id, version and ports, in one place. |
| `downloads.py` | Says what a link is, and saves it with yt-dlp: one at a time, the rest in line. Unfinished pieces stay in a temporary folder. |
| `musicbox.py` | Six carols, synthesised on first play. |
| `web/index.html`, `style.css` | The page and its look. Tokens for colour, type and spacing are at the top of the stylesheet. |
| `web/core.js` | Helpers, the connection to `server.py`, the one `state`, sliders. Loaded first; the files below share its scope. |
| `web/player.js` | Tabs, transport, saved moments, video buttons, cover. |
| `web/mix.html`, `web/mix*.js` | [Mix](Mix.md) has its own transport and WebGL scene. The shared scheduler supplies gain and bass curves to a two-deck source in `LocalAudio.swift`. The rendered sample count sets the visual clock. `mixcontrol.js` models manual gain, bass, mid, high and tempo overrides; `mixview.js` turns frames into truthful automix state; `mixpanel.js` draws the lanes, focus and operable deck controls. `mixaudio.js` and `LocalAudio.swift` apply the same manual values to the Web Audio and native engines. |
| `mixdesk.py`, `beatgrid.py` | Library-only PCM preparation, beat and spectral estimates, optional private profiles and playlist title lookup. |
| `web/trackid.js` | Independent time selector, match evidence, release links and local clip export. |
| `web/link.js` | The card for a pasted link, and what is being saved. |
| `web/rooms.js`, `sound.js`, `music.js`, `viz.js` | One tab each, and the live spectrum. |
| `web/settings.js` | The settings page: one function per section. |
| `web/app.js` | Draws everything from the latest state, the keyboard, and starting up. |
| `web/home.js` | The 3D home: plan, furniture, camera, picking, names. One view shared by the Rooms and Visual tabs. |
| `web/stage.js` | Draws it with WebGL2: walls, floor, characters, light, glow. |
| `web/season.js` | Where the tree, lights, banner, snow and sleigh go, and when it is Christmas. |
| `web/setup.js` | First run: speakers, home, music, Spotify. Also the Connect Spotify panel. |
| `web/arrange.js` | The map editor. Works on a copy of the plan until you save. |

## A click, end to end

1. You click the Bedroom on the Rooms tab. `home.js` reports the room; `rooms.js` works out the new set of rooms and posts `{"action":"group","ids":[…]}`.
2. `server.py` `group()` keeps whatever is playing: if the current room is leaving, it hands the music to a room that stays (`DelegateGroupCoordinationTo`, or seek-and-play as a fallback). Then it joins and leaves rooms, waits until the speakers agree, and updates its state at once so the page does not flicker.
3. The poll loop (every 2 s) reads transport, position, volume and each room. A read that started before a change you made is not allowed to undo it.

## Data

Everything personal lives in `~/Library/Application Support/Play Room` (override with `PLAYROOM_DATA_DIR`):

| Path | Holds |
|---|---|
| `settings.json` | Music folders, chosen rooms, layout matches, bookmarks, whether setup is done |
| `home.json` | Your blueprint, exactly as imported |
| `audio/`, `media.json` | Prepared audio and the helper's list of what it may serve |
| `video/`, `spectrum/` | One-time video copies and frequency maps |
| `spotify/` | The Spotify sign-in and go-librespot's settings (mode 700) |
| `Track ID/` | Optional ShazamIO helper, exported clips and optional local text for the clipboard |
| `runtime.json` | The controller's token for this session (mode 600) |
| `control.log`, `media.log` | Logs |

## Security

- The controller listens on loopback only, checks the `Host` and `Origin` headers, and needs a per-session token (`X-Playroom-Token`).
- The media helper is reachable from your network (speakers must fetch audio), but it serves only files the controller registered.
- go-librespot's own port has no password, so it is loopback only, changes each start, and is never given to the page. Covers are fetched by the controller, and only the one now playing.
- Download links are passed to yt-dlp after `--`, so a link can never become an option.
- Blueprints are validated and size-limited before they are saved or drawn; all text drawn into the page is escaped.

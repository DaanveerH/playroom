# Play Room

A native macOS music player and real-time 3D audiovisual controller for your Sonos rooms and your desk.
Click a room to play there, tune each speaker, and watch the music come alive across your 3D home blueprint or live procedural DJ hardware.

![Play Room: music moving through the living room and bedroom](docs/images/home.png)

- **Rooms and sound together.** A 3D map of your home with clickable rooms and stereo pairs, plus Sound profiles (Flat, Warm, Bass, Voice) and per-room volume, bass and treble right below the map.
- **Unified Visual stage (`Deck` | `Room` with click-to-swap inset).** Switch seamlessly between acoustic ASCII waves spreading across your 3D floorplan and live procedural WebGL2 hardware reacting to what is playing. In Live Deck mode, the mixer is the house: dragging a 3D channel fader or Bass/Treble pot directly adjusts that Play Room speaker.
- **Two-deck Mix.** Native `AVAudioEngine` two-deck mixer (`/mix.html`) with beat-grid scheduling, sample-accurate continuous tempo trim (±8%), complementary 3-band EQ (Low / Mid / High), direct 3D control dragging, focused automix spotlighting, and full keyboard/VoiceOver controls.
- **Four modular procedural hardware rigs** (100% code-generated independent visual studies; no manufacturer affiliation or endorsement):
  - **DDJ-1000-OW** — asymmetric matte white, brushed aluminum and safety-orange two-deck controller.
  - **Transparent CDJ-2000NXS2 × 4 + DJM-900NXS2** — polycarbonate skeleton exposing internal amber PCBs and perforated steel shields.
  - **2× Technics SL-1200MK2 (Silver) + Varia Instruments RDM20** — die-cast platters with 4-row stroboscopic dots, kinematic S-shaped tonearms tracking playback progress, and twin warm-peach analog VU meters with 300 ms IEC needle ballistics on walnut.
  - **Teenage Engineering TP-7 + TX-6** — motorized spinning aluminum tape reel with 3-pin hub and six-channel micro-mixer with color-coded encoders on honed slate.
- **Your own music.** Local files and multi-hour sets with resume bookmarks, typo-tolerant search, silent synced video (`AVPlayer`), link saving with `yt-dlp`, optional Spotify (`go-librespot`), and user-initiated Track ID (`ShazamIO` / opt-in `AudD`).
- **No Sonos nearby?** Plays through this Mac's audio output and reconnects to Sonos automatically when on Wi-Fi.
- **Settings › Archive.** Seasonal themes (Christmas tree, lights, garland, snow), synthesized Music Box carols, the archived paper deck look, iPhone Duo bezel preview, full-screen Automix lanes, and built-in demo reels live cleanly in Archive, all off by default.
- **Small and local.** Native macOS Swift/AppKit shell, plain HTML/CSS/JS with WebGL2, and a Python standard-library controller. Zero Electron, zero frontend bundler.

Play Room is an independent project. It is not made by or affiliated with Sonos or any audio hardware manufacturer.

## Install

Needs macOS 13 or later, Apple's Command Line Tools (`xcode-select --install`) and [Homebrew](https://brew.sh).

```sh
brew install ffmpeg yt-dlp        # add go-librespot if you want Spotify
git clone https://github.com/DaanveerH/playroom.git
cd playroom
./install.sh
open ~/Applications/"Play Room.app"
```

The first time it opens, a short setup finds your speakers, draws your home from rough room sizes, looks for music and offers Spotify. Skip any of it, and run it again from **Settings**.

Use the same Wi-Fi as your speakers and allow **Local Network** access when macOS asks.

To stop macOS asking again after every update, give the app a stable signature once (it asks for your password):

```sh
./scripts/make-signing-cert.sh && ./install.sh
```

**Update:** `git pull && ./install.sh`. The version you have stays in place if the new one fails to build or start.

**Uninstall:** `./uninstall.sh`. It keeps your settings and map; add `--data` to move those to the Trash too.

Updating from Roomtone, the app's earlier name? `./install.sh` replaces it and moves your settings over.

## Using it

The tabs across the top are the things the app does. The bar at the bottom (play, what is playing, volume) is there on every tab. Keys `1`–`5` switch tabs, space plays or pauses, the arrow keys skip and change volume, and `⌘,` opens Settings. The keyboard's ⏮ ⏯ ⏭ keys work from any app. As with any player, they follow whatever started playing last; when that goes quiet and Play Room is still playing, they come back to it (macOS 14.4 or later).

### Listen

![Listen](docs/images/listen.png)

What is playing, where, and the live spectrum. Bars are coloured by pitch: magenta bass, amber mids, cyan highs. They follow the speaker's playback position, so the bars move with what you hear. **Show video** puts a silent, synced picture above the controls (⇧⌘V).

**Track ID.** While playing a local set, press **I** or click **Track ID** under the timeline. Drag the selection or type a time without interrupting playback. **Find track** uses an optional Shazam client. Tick **AudD** to send up to 12 seconds of audio for this lookup. **Save moment** keeps the recording and its links. **Copy prompt** saves a short clip locally and copies its path, timestamp and any results. See [Track ID](docs/wiki/Track-ID.md) for setup and privacy.

### Mix

Open **Mix** in the header to play two decks on this Mac. Choose a style, open the queue at the top right and pick two to twelve local recordings. **Load mix** keeps your order. **Tune & play** picks an order and starts the mix. Spotify playlist titles can help find your own files. Only local audio goes to the decks. [Mix controls and fitting](docs/wiki/Mix.md) explains the camera, beat matching and local tempo profiles.

### Music

![Music](docs/images/music.png)

Search everything in your music folders. A long set you left halfway offers **Resume**, **Next** plays a track after this one, and **+ Queue** adds it to the end.

**Save from a link.** Paste a YouTube or SoundCloud link into the search box. A card shows what it is; press **Save**. It lands in `~/Music/Play Room Downloads` and in your library, with its cover and artist, ready to play.

| Choice | Options |
|---|---|
| Save as | Music, or music with video (MP4, H.264, plays smoothly here) |
| Quality | Small, Medium, Best, with a rough size. Video: 480p, 720p, up to 1080p |
| Playlists and sets | Tick the songs you want, up to 200 |
| More options | Format (M4A, MP3, Opus, FLAC, WAV), only a part (from and to), a size limit |

Your choices are remembered, so the next link is one press. Several links wait in line. Only save what you have the right to keep.

**Spotify.** Switch **This Mac / Spotify** at the top of the tab, press **Connect Spotify** and approve it in your browser. Then search, or pick one of your playlists or Liked Songs. It needs Spotify Premium, `brew install go-librespot`, and Spotify added in the Sonos app. go-librespot is an unofficial client: read [what that means](docs/wiki/Spotify.md) before you connect.

### Rooms

![Rooms](docs/images/rooms.png)

Click a room to play there; click again to stop. With stereo pairs, click one speaker to play only that one. The `[x]` buttons under the view do the same. Drag to look around, shift-drag to slide the map, pinch to zoom.

**Arrange** edits the map: drag furniture, speakers and the tree. Add from the row of buttons; turn (R), resize, nudge (arrows), remove (Delete), undo (⌘Z), then **Save**. **Keep angle** opens the map from this side next time. Rooms themselves are renamed, resized, added and removed in **Settings › Home map**.

### Sound

![Sound](docs/images/sound.png)

Pick a **profile** for everything that is playing, then fine-tune each room: volume, bass and treble (they fill from zero, so +8 reads as boosted; double-click to reset).

### Visual

![Visual](docs/images/visual.png)

Your rooms with the music moving through them. Each playing speaker sends out what you hear: colour is the part of the music, the character is how loud it is (`. , :` quiet, `; - = ~` building, `/ \ | -` strokes along a wave's crest), and the further from the speaker, the further back in time. Highs fade within a few feet; bass reaches the far wall, as in a real room. The camera frames the rooms that are playing and drifts a little; **top**, **reset** and **fill window** (F, Esc to leave) are under the picture.

### Settings

![Settings](docs/images/settings.png)

Everything you set now and then, on one page: keep the window on top, match speakers to rooms, Loudness and Trueplay, the rooms on your map, music folders, Spotify, and which helpers are installed. Changes apply at once. Open it with `⌘,`.

## Your home: blueprints

Out of the box, Play Room draws a starter layout: one furnished room per Sonos room, which you can rearrange. Setup draws a closer one from room kinds and rough sizes. For an exact plan, write a small JSON blueprint (feet, or metres with `"units": "m"`; x to the right, y down) and import it under **Settings › Home map**:

```json
{
  "name": "Loft",
  "rooms":    [{"name": "Living Room", "rect": [0, 0, 16, 20]},
               {"name": "Bedroom", "rect": [16, 4, 12, 16]}],
  "speakers": [{"room": "living-room", "at": [8, 1.2], "height": 2.2, "stand": true},
               {"room": "bedroom", "at": [18, 7.6], "label": "left"},
               {"room": "bedroom", "at": [26, 7.6], "label": "right"}],
  "furniture": [{"kind": "sofa", "at": [3, 10], "turn": 270}, {"kind": "bed", "at": [22, 9]}]
}
```

Walls are drawn along the rooms unless you list them (with windows and counters if you like), and the camera angle can be set with `"view"`. Name rooms like your Sonos rooms and they match up on their own. The full format is in [Blueprints](docs/wiki/Blueprints.md); start from [blank.json](examples/blueprints/blank.json), or see a complete example in [loft.json](examples/blueprints/loft.json). **Export as template** saves the current plan to start from.

Your blueprint stays on your Mac (`~/Library/Application Support/Play Room/home.json`).

## Fork it

Everything is small, readable files. A good first hour:

```sh
./scripts/test.sh                      # tests use pretend speakers; nothing plays
python3 scripts/demo_server.py         # the whole interface with pretend speakers
open "http://127.0.0.1:8790/?tab=visual"
```

Edit `web/` and reload the browser: no build step. Change the Python in the repo root and restart the demo. `./build.sh` makes the app; `./install.sh` installs it. To ship it under your own name, change `app.json`: name, bundle id, version and ports all come from there. Regenerate these screenshots with `./scripts/screenshots.sh` while the demo runs.

Read [the wiki](docs/wiki/Home.md) next: how the pieces fit, the local API, the visualizer, blueprints, and the rules that keep it small.

## Good to know

- An audio helper keeps music playing after you quit the app. It serves prepared audio on port 8775 to your network, so use a trusted network.
- Away from your Sonos the room is called **This Mac**: play, seek, volume, bookmarks and the visualizer work the same; bass, treble and profiles are Sonos only. The sound stops when you quit the app, and Play Room looks for Sonos again whenever the Mac is not playing.
- Settings, caches and your blueprint live in `~/Library/Application Support/Play Room`.
- Stop the helper: `launchctl bootout gui/$(id -u)/io.github.daanveerh.playroom.media`. Keep it from starting at login: remove `~/Library/LaunchAgents/io.github.daanveerh.playroom.media.plist`.
- The first play of a long set takes a moment to prepare; 4K or AV1 video gets a one-time smooth 1080p copy.

MIT licensed.

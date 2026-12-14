# Play Room

A small Mac app for your Sonos speakers that knows what your home looks like.
Click a room to play there, tune each speaker, and watch the music move through your rooms.

![Play Room: music moving through the living room and bedroom](docs/images/home.png)

- **Rooms you can click.** A 3D view of your home: tap a room (or one speaker of a stereo pair) and the music moves there without restarting.
- **Sound that makes sense.** One profile for everything playing (Flat, Warm, Bass, Voice), then volume, bass and treble per room.
- **A visualizer that is your room.** Sound spreads out from each speaker as small ASCII characters: kicks roll out as rings, highs sparkle near the speaker.
- **Your own music.** Local files and sets, typo-tolerant search, silent synced video, and saving from a link with yt-dlp.
- **No Sonos nearby?** It plays on this Mac instead, through whatever macOS is using (AirPods, headphones, the built-in speakers), and goes back to Sonos when it finds your speakers.
- **Small and local.** Native macOS window, plain HTML/CSS/JS, Python standard library. No Electron, account, or cloud.

Play Room is an independent project for Sonos speakers. It is not made by or affiliated with Sonos.

## Install

Needs macOS 13 or later, Apple's Command Line Tools (`xcode-select --install`) and [Homebrew](https://brew.sh).

```sh
brew install ffmpeg yt-dlp
git clone https://github.com/daanorg/playroom.git
cd playroom
./install.sh
open ~/Applications/"Play Room.app"
```

Use the same Wi-Fi as your speakers and allow **Local Network** access when macOS asks.

To stop macOS asking again after every update, give the app a stable signature once (it asks for your password):

```sh
./scripts/make-signing-cert.sh && ./install.sh
```

Updating from Roomtone, the app's earlier name? `./install.sh` replaces it and moves your settings over.

## Using it

The tabs across the top are the things the app does. The bar at the bottom (play, what is playing, volume) is there on every tab. Keys `1`–`5` switch tabs, space plays or pauses, the arrow keys skip and change volume.

### Listen

![Listen](docs/images/listen.png)

What is playing, where, and the live spectrum. Bars are coloured by pitch: magenta bass, amber mids, cyan highs. They follow the speaker's playback position, so the bars move with what you hear. **Show video** puts a silent, synced picture above the controls (⇧⌘V).

### Music

![Music](docs/images/music.png)

Search everything in your music folders, add a folder, or open **Save music from a link** to download from YouTube, SoundCloud and other sites:

| Choice | Options |
|---|---|
| Save | Music, or music with video (MP4, H.264, plays smoothly here) |
| Format | M4A, MP3, Opus, FLAC (lossless), WAV |
| Quality | Low, Medium, Best (for video: 480p, 720p, up to 1080p) |
| Size | Skip anything bigger than 50 MB, 200 MB or 1 GB |

Downloads land in `~/Music/Play Room Downloads` and appear in your library. Only save what you have the right to keep.

### Rooms

![Rooms](docs/images/rooms.png)

Click a room to play there; click again to stop. With stereo pairs, click one speaker to play only that one. The `[x]` buttons under the view do the same. **Set up rooms** is where you import your own blueprint (below), match Sonos rooms to rooms on the plan, and say which paired speaker is which.

### Sound

![Sound](docs/images/sound.png)

Pick a **profile** for everything that is playing, then fine-tune each room: volume, bass and treble (they fill from zero, so +8 reads as boosted; double-click to reset), Loudness and Trueplay.

### Visual

![Visual](docs/images/visual.png)

Your rooms with the music moving through them. Each playing speaker sends out what you hear: colour is the part of the music, the character is how loud it is (`. , :` quiet, `; - = ~` building, `/ \ | -` strokes along a wave's crest), and the further from the speaker, the further back in time. Highs fade within a few feet; bass reaches the far wall, as in a real room.

## Your home: blueprints

Out of the box, Play Room draws a starter layout: one room per Sonos room. To draw your real home, write a small JSON blueprint (feet, x to the right, y down) and import it under **Rooms › Set up rooms**:

```json
{
  "name": "Loft",
  "rooms":    [{"name": "Living Room", "rect": [0, 0, 16, 20]},
               {"name": "Bedroom", "rect": [16, 4, 12, 16]}],
  "speakers": [{"room": "living-room", "at": [8, 1.2], "height": 2.2, "stand": true},
               {"room": "bedroom", "at": [18, 7.6], "label": "left"},
               {"room": "bedroom", "at": [26, 7.6], "label": "right"}],
  "boxes":    [{"at": [19, 9], "size": [6, 7], "height": 1.6, "tone": "bed"}]
}
```

Walls are drawn along the rooms unless you list them (with windows and counters if you like), and the camera angle can be set with `"view"`. Name rooms like your Sonos rooms and they match up on their own. The full format is in [Blueprints](docs/wiki/Blueprints.md); a complete example is [examples/blueprints/loft.json](examples/blueprints/loft.json). **Export as template** saves the current plan to start from.

Your blueprint stays on your Mac (`~/Library/Application Support/Play Room/home.json`).

## Fork it

Everything is small, readable files. A good first hour:

```sh
python3 -m unittest discover -v        # tests use pretend speakers; nothing plays
python3 scripts/demo_server.py         # the whole interface with pretend speakers
open http://127.0.0.1:8790/?tab=visual
```

Edit `web/` and reload the browser: no build step. Change the Python in the repo root and restart the demo. `./build.sh` makes the app; `./install.sh` installs it. Regenerate these screenshots with `./scripts/screenshots.sh` while the demo runs.

Read [the wiki](docs/wiki/Home.md) next: how the pieces fit, the local API, the visualizer, blueprints, and the rules that keep it small.

## Good to know

- An audio helper keeps music playing after you quit the app. It serves prepared audio on port 8775 to your network, so use a trusted network.
- Away from your Sonos the room is called **This Mac**: play, seek, volume, bookmarks and the visualizer work the same; bass, treble and profiles are Sonos only. The sound stops when you quit the app, and Play Room looks for Sonos again whenever the Mac is not playing.
- Settings, caches and your blueprint live in `~/Library/Application Support/Play Room`.
- Stop the helper: `launchctl bootout gui/$(id -u)/io.github.daanveerh.playroom.media`. Keep it from starting at login: remove `~/Library/LaunchAgents/io.github.daanveerh.playroom.media.plist`.
- The first play of a long set takes a moment to prepare; 4K or AV1 video gets a one-time smooth 1080p copy.

MIT licensed.

# Plan: Spotify in Play Room

Goal: pick a Spotify song, album or playlist in Play Room, then click a room on the home map to play it there. This works the same way local files do today.

## Which open-source client to build on

| Project | What it is | Licence | Use it for |
|---|---|---|---|
| librespot | Rust library that acts as a Spotify Connect speaker | MIT | Phase 3 only: the Mac receives Spotify audio itself |
| spotify-player | Terminal client built on librespot and the Web API | MIT | Reference for search, library and auth flows |
| ncspot | Terminal client built on librespot | BSD-2 | Reference only |
| spotifyd | Headless Connect daemon built on librespot | GPL-3 | Avoid linking: licence |

Recommendation: don't fork a whole client. Play Room stays a small Sonos controller. Take the **Spotify Web API** for browsing and control. Use **librespot** only if we later need audio on the Mac.

## Why this order

Your Sonos speakers are already Spotify Connect devices. The lightest working path is for Play Room to tell Spotify "play this on the Living Room Sonos." The audio then goes from Spotify's servers straight to the speaker. The Mac does no audio work, and rooms, grouping and volume keep working through the code we have now.

## Phase 1: control (about 2 days)

1. **Sign in:** use Spotify's PKCE login. No client secret is stored, and the redirect goes to `http://127.0.0.1:8776/spotify/callback`. The refresh token lives in `~/Library/Application Support/Play Room/spotify.json`, with mode 600, never in the repo.
   - Needs a free developer app ID from developer.spotify.com, plus a Premium account.
2. **New module `spotify.py`,** standard library only (`urllib`, `json`). It covers search, your playlists, playback state, play / pause / seek / volume, and the device list.
3. **Match devices to rooms:** Spotify device names equal Sonos room names ("Living Room", "Bedroom"), so `layout()` already knows where each one is on the map.
4. **Play there:** `PUT /me/player/play?device_id=<room>`. When you click another room on the map, Sonos grouping moves the music (`group()` in server.py), so Spotify never has to re-transfer.
5. **UI:**
   - A "Spotify" source switch on the Your music tab, with the same search box and rows.
   - Now Playing shows Spotify cover art, and the transport buttons call Spotify instead of AVTransport while Spotify is the source.

## Phase 2: one queue (about 1 day)

- Mix the local library and Spotify results in one search, ranked by the existing fuzzy matcher.
- Saved moments (bookmarks) and seek work for Spotify tracks too, using the Web API position.

## Phase 3, optional: audio through the Mac (about 1 week, decide later)

Only worth it for things Sonos's own Spotify can't do: showing synced video with a Spotify track, or crossfading between Spotify and local files.

- Run `librespot` as a second helper, like the media helper. It shows up in Spotify as a "Play Room" speaker.
- Pipe its PCM output through FFmpeg into the existing `media.py` server, then play that stream on Sonos with the current `play_file` path.
- Costs: about 1–2 s of delay, more CPU, a Rust binary to build and update, and it relies on an unofficial protocol. Spotify can break it.

## Decisions needed before starting

1. Spotify needs an account and a cloud service, which goes against Play Room's "no accounts, no cloud" rule in `AGENTS.md`. Proposal: allow it as an **opt-in** source, off until you sign in.
2. Are Phases 1–2 enough, or do you want Phase 3's synced video for Spotify?

## Checks

- Unit tests mock the Web API, as the Sonos tests mock speakers. Never call Spotify in tests.
- Manual test: pick a song → Living Room → add Bedroom window speaker → remove Living Room. The music should not restart.

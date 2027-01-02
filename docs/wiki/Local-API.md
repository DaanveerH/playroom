# Local API

The interface talks to `server.py` on `http://127.0.0.1:8776`. Every request except the page files needs `X-Playroom-Token` (from `runtime.json`, handed to the page by the app). Requests with another `Host` or `Origin` are refused.

## Reading

| Request | Returns |
|---|---|
| `GET /api/state` | Connection, rooms (volume, bass, treble, loudness, stereo `side`), `layout` (blueprint room and pair side per Sonos room), what is playing, position, `queue` (up next), preparation and download progress, `source` (`local`, `spotify`, `other`), `artist`, `album`, `spotify`, and for setup: `setup` (`new` or `done`), `discovery` (`searching`, `found`, `none`, `blocked`, `offline`), `scanning`, `tools` |
| `GET /api/home` | The checked blueprint, or the starter layout (`automatic: true`). `error` explains a blueprint that could not be used |
| `GET /api/library?q=` | Up to 100 matches from your music, each with `resume` (seconds, for long sets left halfway), `recent` (last played, without a search), and `musicBox`: the built-in carols |
| `GET /api/mix` | Up to 5,000 local items (ID, title and folder name), optional cues, demo items and numeric tempo statistics. See [Mix](Mix.md). |
| `GET /api/spectrum` | The playing track's frequency map: bytes, `rate` slices a second × `bands` (low to high), described in the `X-Spectrum` header. `202` while it is being made |
| `GET /api/spotify/search?q=` | Songs, albums and playlists; without `q`, Liked Songs and your playlists |
| `GET /api/link?url=` | What a link is: title, length, cover, rough sizes, or the songs of a playlist (`whole=1` for the playlist a video is in). Takes a few seconds |
| `GET /api/cover` | The cover of what is playing now, as an image |
| `GET /api/video` | What the native player should show |

## Doing: `POST /api/action` with `{"action": …}`

| Action | Fields | Does |
|---|---|---|
| `group` | `ids` | Play in exactly these rooms; the music moves without restarting |
| `side` | `id`, `side` (`left`/`right`/`both`) | One speaker of a stereo pair, or both |
| `play` `pause` `next` `previous` | | Transport |
| `seek` | `seconds` | |
| `volume` | `value`, optional `id` | Group volume, or one room |
| `mute` | `value` | |
| `tune` | `id`, `field` (`bass`, `treble`, `loudness`, `trueplay`), `value` | Per-room sound |
| `preset` | `preset` (`balanced`, `warm`, `bass`, `voice`) | A profile for every playing room |
| `playFile` | `id`, `video`, `resume` | Prepare and play from your library |
| `scan`, `folder`, `folderRemove` | `path` | Refresh music, add a folder, or stop looking in one (its files are not touched) |
| `mixPrepare` | `id`, optional `start` (whole seconds), `full` | Prepare a registered recording. Returns a local cache key, source timing, trim, beat grid, waveform and spectral summaries. Only the native player can open the cached PCM. |
| `mixPlaylist` | `uri` | Read the titles, artist names and links available for one Spotify playlist or Liked Songs. `cached`, `length` and `ready` describe loading progress. |
| `clearCopies` | | Delete prepared audio and video that is not in use. `GET /api/storage` says how much there is |
| `videoOffset` | `value` | Seconds the picture runs ahead |
| `download` | `url`, `title`, `kind`, `fmt`, `quality`, `size`; `items` (numbers in a playlist), or `start` and `end` | Save from a link with yt-dlp, after any that are waiting |
| `cancelDownload`, `dismissDownload` | optional `all` | Stop the one being saved, or the whole line; clear the finished message |
| `getHelper` | `name` (`yt-dlp`, `ffmpeg`, `go-librespot`) | Install or update it with Homebrew |
| `queueAdd` | `id`, optional `next` | Add to up next, at the end or the front |
| `queuePlay`, `queueRemove` | `key` | Play or drop one entry (`queue` in the state lists `key`, `id`, `title`) |
| `queueClear` | | Empty it |
| `blueprint` | `text`, optional `keep` | Check and save a blueprint; `keep` leaves room matches and stereo sides alone |
| `blueprintReset` | | Back to the starter layout |
| `drawHome` | `rooms`: list of `name`, `type`, `size`, `shape`, `speakers`, optional `sonos` id | Draw and save a map from rough answers |
| `editRoom` | `op` (`resize`, `add`, `remove`), `id`; `axis` and `value`; or `type`, `size`, `name` | Change one room |
| `setup` | `value` (`done`, `new`) | Whether setup opens by itself |
| `spotifyLogin`, `spotifyDisconnect` | | Start signing in (the link appears in the state), or forget the sign-in |
| `spotifyPlay` | `uri` | A song, album, playlist, or `spotify:collection:tracks` |
| `place` | `id`, `place` and/or `first` | Match a Sonos room to a blueprint room; which side the first paired speaker plays |
| `bookmark` | optional `id`, `seconds`, `recording` | Save the current moment, or the selected second in the current local file with the recording details |
| `removeBookmark` | `time` | Forget a saved moment |
| `trackId` | current `id`, integer `seconds`, `provider` | Use `shazam` for a fingerprint, `audd` with explicit `shareAudio: true` for one short upload, or `clip` for local export only. A Shazam hit can return `verifySpeed`. Pass it back with the same selection for a nearby check. |
| `reconnect` | | Look for speakers again |
| `localAudio` | `load`, `seek`, `position`, `duration`, `playing`, `ended` | From the app's own player when this Mac is the speaker: reports where it is, returns what it should be doing |

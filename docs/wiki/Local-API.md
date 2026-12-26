# Local API

The interface talks to `server.py` on `http://127.0.0.1:8776`. Every request except the page files needs `X-Playroom-Token` (from `runtime.json`, handed to the page by the app). Requests with another `Host` or `Origin` are refused.

## Reading

| Request | Returns |
|---|---|
| `GET /api/state` | Connection, rooms (volume, bass, treble, loudness, stereo `side`), `layout` (blueprint room and pair side per Sonos room), what is playing, position, `queue` (up next), preparation and download progress |
| `GET /api/home` | The checked blueprint, or the starter layout (`automatic: true`). `error` explains a blueprint that could not be used |
| `GET /api/library?q=` | Up to 100 matches from your music, and `musicBox`: the built-in carols |
| `GET /api/spectrum` | The playing track's frequency map: bytes, `rate` slices a second × `bands` (low to high), described in the `X-Spectrum` header. `202` while it is being made |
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
| `playFile` | `id`, `video` | Prepare and play from your library |
| `scan`, `folder` | `path` | Refresh music, add a folder |
| `download` | `url`, `kind`, `fmt`, `quality`, `size`, `playlist` | Save from a link with yt-dlp |
| `cancelDownload` | | |
| `queueAdd` | `id`, optional `next` | Add to up next, at the end or the front |
| `queuePlay`, `queueRemove` | `key` | Play or drop one entry (`queue` in the state lists `key`, `id`, `title`) |
| `queueClear` | | Empty it |
| `blueprint` | `text`, optional `keep` | Check and save a blueprint; `keep` leaves room matches and stereo sides alone |
| `blueprintReset` | | Back to the starter layout |
| `place` | `id`, `place` and/or `first` | Match a Sonos room to a blueprint room; which side the first paired speaker plays |
| `bookmark`, `removeBookmark` | `time` | Saved moments |
| `reconnect` | | Look for speakers again |
| `localAudio` | `load`, `seek`, `position`, `duration`, `playing`, `ended` | From the app's own player when this Mac is the speaker: reports where it is, returns what it should be doing |

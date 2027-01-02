# Track ID

Play a local audio or video file, including a set saved from a link. Open **Listen → Track ID** or press **I**. The selection starts at the current playback time. Drag the strip, move ten seconds at a time, or type a time like `1:04:30`. Only **Use now** follows the player back to its current position. The selection never seeks the speakers.

## Set up recognition

For Shazam, install [uv](https://docs.astral.sh/uv/) and make sure Python 3.12 is already installed, then run this in the project folder. The installer will not download a Python interpreter.

```sh
./scripts/install-track-id.sh
```

This opt-in script installs [ShazamIO](https://github.com/shazamio/ShazamIO) in its own environment under Application Support. ShazamIO and its transitive dependencies are third-party packages from PyPI, never bundled in the app; the controller itself stays on system Python and the standard library. Only `shazamio==0.9.0` is pinned. The installer installs binary wheels only and checks the helper's imports, but its transitive dependencies are not hash-locked and resolve to the newest compatible releases at install time.

To remove the helper, delete the `Track ID/shazamio` folder in Application Support. Do not use `./uninstall.sh --data` just to remove the helper: it also uninstalls the app and moves all Play Room app data (settings, map, caches and the helper) to the Trash. `./uninstall.sh` without `--data` keeps your data. An existing [SongRec](https://github.com/marin-m/SongRec) installation on the controller's path also works when that helper is absent. Both clients are unofficial and use the same Shazam catalog. Neither is bundled in the app. **Settings → Music** shows which one is available.

**Find track** checks a 12-second window. The client sends a fingerprint to Shazam. On a miss, the app measures how far the prominent tones sit from standard tuning and tries up to two speed adjustments when the estimate is clear. A match appears immediately. Each lookup uses at most three fingerprints. If there's room for another sample, the app checks whether the same recording advances by the expected amount. The BPM estimate describes the set and can differ from the released recording.

**AudD** is a separate service. Tick the box before pressing **Find track** to send one mono WAV of up to 12 seconds, with no original filename or set metadata. The box resets for every search. The [public test token](https://docs.audd.io/) has a daily limit. The controller can also read an explicitly configured `AUDD_API_TOKEN` from its environment. The local export works without either client.

## Keep or investigate a result

- **Save moment** puts the selection in **Moments & exact time**. Press the time to jump back, or **ID** to reopen the saved recording without a new lookup.
- **Copy ID** copies the artist, title and recording code (ISRC) when available. **Search Beatport** uses the artist and full mix title. **Open…** offers catalog links or clearly labeled searches. An ISRC search may be empty if MusicBrainz has no entry.
- **Copy prompt** writes up to 24 seconds of mono audio in the app's private `Track ID/Clips` folder. The clipboard includes the file path, the set title, the selected time in the set and clip, and the checks already tried. **Show clip** reveals it in Finder. Nothing is posted. The path works on this Mac. Exported clips older than seven days are removed on launch or the next export. Optional text in `Track ID/brief.txt` is appended locally.

If two different IDs appear, try either side of the blend. Different catalogue IDs are treated as different recordings, even when titles and artists match; a second sample that disagrees shows both results instead of merging them. A moment can keep one saved ID. An ID can identify a sample or source recording inside a live edit. One result alone cannot establish which edit the DJ used. Spotify streams and audio playing outside the local library have no prepared file to check.

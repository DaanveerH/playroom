# Spotify

Optional, and off until you connect. Install the client once, then press **Connect Spotify** on the Music tab or in setup and approve it in your browser:

```sh
brew install go-librespot
```

You need Spotify Premium. For Sonos rooms, Spotify must also be added in the Sonos app (Settings › Services).

## Before you connect

[go-librespot](https://github.com/devgianlu/go-librespot) is an open source client that Spotify does not make or approve. Spotify's terms do not allow unofficial clients: it can stop working at any time, and Spotify could limit an account that uses it.

## How it works

| Part | Who does it |
|---|---|
| Sign-in | go-librespot's device sign-in: a `spotify.com/pair` page in your browser. No developer app, and no password in Play Room |
| Search, playlists, Liked Songs, covers | go-librespot, on a loopback port that changes each start. Only `spotify.py` talks to it |
| Playing on Sonos | The speaker streams it itself, through the Spotify account linked in the Sonos app. Rooms, grouping, volume, seek and skip work as for any music |
| If Sonos refuses | Spotify Connect, when Spotify can see the room |
| Playing on this Mac | go-librespot makes the sound. Spotify refuses this for some accounts; Play Room says so |

Songs are added after what is already in the Sonos queue and played from there, so your queue is never cleared. Liked Songs plays the first 100.

The sign-in is kept in `~/Library/Application Support/Play Room/spotify/` (mode 700). **Disconnect Spotify** deletes it. To revoke it on Spotify's side too, remove the device under your account's apps.

go-librespot is GPL-3. Play Room runs the copy you installed as a separate program and does not ship it.

## Limits

- The live bars and room waves need the audio itself, so they run for your own files, not for Spotify.
- Search uses a Spotify service that changes without notice. If only search fails, run `brew upgrade go-librespot`.
- Up next holds your own files. Spotify music uses the Sonos queue.

## Checks

Tests use a stand-in for go-librespot and never reach Spotify.

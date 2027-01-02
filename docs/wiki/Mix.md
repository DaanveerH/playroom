# Mix

**Mix** in the header opens a two-deck player on this Mac. The back arrow stops it and returns to the room controls. It leaves the Sonos queue, volume and position alone. Pause anything playing locally in Listen before starting a mix.

## Play a set

1. Pick Keinemusik, Adam Port, &ME or Rampa. The button beside the names opens details on tempo, blend length, bass handoff and the evidence behind the preset.
2. Open the queue at the top right. In **Library**, select 2–12 recordings. For a long set, enter a cue in whole seconds next to its title. Clear the current queue first if you want to start over.
3. In **Queue**, check the order and correct any beat estimate that sounds off. Highlight mode prepares up to 54 seconds per recording and schedules a shorter passage on whole bars. Without an explicit cue, very long sets start a quarter of the way in. **Full songs** starts at the beginning and allows up to ten minutes per file. Complete bars are used in either mode.
4. **Load mix** respects the queue. **Tune & play** compares the recordings and chooses an order for the selected style. Switching style during playback keeps that order and carries the current transition forward at the same relative progress. Run Tune & play again to reorder for the new style.

The tuner estimates relative energy and pitch-class content in the opening and closing sections. It accounts for pitch changes at the chosen playback speed. A search over subsets finds the order with the lowest combined cost for differences in pitch content, tempo, level, bass and brightness, plus a preset energy curve. The search is exact for this cost function. The estimates are approximate, especially on vocal intros, live drums and long sets.

### Spotify playlists

Connect via [Music](Spotify.md) if desired. The existing connection uses an unofficial client. Choose a saved playlist or paste a playlist link in Mix. Play Room compares names with files in your library, with an option to choose the file manually. Review matches, especially remixes and tracks sharing a title. The picker displays up to 500 entries, and **Use local matches** takes the first twelve matching recordings in order. Pasting plain titles works without a Spotify connection.

No playlist is modified. Spotify audio never enters the mixer. The scheduler and training script accept local audio only. Use recordings you have permission to process. See [Spotify's developer policy](https://developer.spotify.com/policy) and [design guidelines](https://developer.spotify.com/documentation/design). No Spotify logo is bundled; the playlist picker links to Spotify with a plain text button.

## Decks and cameras

- Drag the case to orbit, Shift-drag to pan, pinch or scroll to zoom, and double-click to reset. With the canvas focused, use the arrow keys and `+` or `-`.
- The equipment menu switches between the [DDJ-1000-OW](https://www.pioneerdj.com/en/news/2021/ddj-1000-ow-collaborative-dj-controller-with-off-white/) and the [transparent CDJ and DJM setup](https://www.pioneerdj.com/en/news/2019/new-collaboration-with-virgil-abloh/). These are visual reconstructions. Two inner players are active in the four-player view.
- Turn an active jog wheel to scrub through the planned mix. Tap its screen to zoom. Deck Play toggles an active deck or starts at the selected deck's entry. Cue parks at its entry. DDJ pads jump to eight positions on the bar grid.
- Drag the crossfader to scrub the current or next transition. The mix pauses under your finger, then resumes if it was playing. Other faders and EQ indicators follow the automation. The display does not emulate every physical control.
- **Follow** moves between the departing deck, the mixer and the arriving deck. **iPhone Duo** shows the same session at [both display proportions](https://support.apple.com/en-us/148588). Fold and unfold change the layout without resetting audio.
- Use the transport under the decks for play, previous blend, next blend and seeking. The shaded ranges mark overlaps. Outside text fields, use `1`–`4` for styles, `F` to expand, `M` to mute and Space for playback when a button has no focus.

## Automix view and deck controls

The **Automix** panel sits between the stage and the transport. Its lanes show the planned gain curve and bass cut for every recording, the transition windows, the playhead from the audio clock and the crossfader position. The line above the lanes names the control that is moving right now: crossfader, channel faders or the bass handoff. While you drag the crossfader, a jog wheel, a pad or the position slider, the panel says **Manual** and automation pauses with the sound.

The controls under the panel are real: **Play** and **Cue** for each deck, a jog range, eight bar-grid pads and the crossfader. They send the same moves as the 3D surface, so keyboard, touch, VoiceOver and pointer all reach the same transport. Each deck also has **Gain**, **Bass**, **Mid**, **High** and **Tempo** ranges. Moving one takes that control over from the automation: the engine applies the manual value at once (channel gain 0–1; three complementary bands — low 180 Hz, mid 180 Hz–2.5 kHz, high above 2.5 kHz — each cutting its band by up to 24 dB; or a tempo trim of ±8% that changes real playback speed and pitch). The same channel fader, three EQ knobs and tempo fader can be dragged directly on the 3D controller, with a visible hint and clear hit targets; a cancelled gesture (pointer cancel or a second finger starting a pinch) restores the value from before the gesture. The panel marks the value `manual`, the 3D fader or knob follows the same value, and the override stays latched until **Resume automix** hands the deck back to the plan. Takeover and resume ease in the engine and on screen. Tempo shifts the deck's real position continuously across render callbacks; seeking or restarting resets the tempo offset while keeping the manual overrides, and changing the queue or loading a new mix clears the overrides too. With no mix loaded or while recordings are being prepared, every control is disabled. Pads stay 32 px, and on narrow or intermediate widths they take their own row inside each deck column so nothing is clipped.

**Automix** is also a view in the visualizer selector beside Studio, Top and Follow. It shows the same lanes at full stage size. The 3D view is illustrative: lighting, shadows, Follow camera moves and beat-synced pad flashes never change the sound. The **Sources** list in the panel names what is live (audio clock and transport), planned (the curves above), estimated (meters from each source envelope times planned gain, not measured output) and illustrative. With **Reduce Motion** on, drawing stops tweening and follows state changes at a slower pace; the camera stays still and the glow is a steady outline rather than a ramp.

Run `./scripts/test.sh` to execute the full Python, JavaScript and native Swift `MixVoice` audio engine test suites together.

## Audio and data

The control service accepts an indexed ID, validates its cue and prepares stereo 44.1 kHz, 16-bit PCM under `mix-audio/` in Application Support. Manual deck changes reach the native engine as `mixControl` messages; the audio thread reads the latest snapshot without waiting and smooths each change. Low, mid and high EQ are three complementary one-pole bands with bounded, smoothed cut values; the running source position persists across audio render callbacks so tempo trims do not snap at chunk boundaries. Prepared copies can be removed with the existing cache controls. Source media stays untouched. Only the native audio engine opens these files. Keys are 32 hexadecimal characters. The renderer receives a peak envelope and numeric estimates, never a path to the source.

The beat detector estimates one steady tempo and beat phase. A beat phase alone does not identify the first beat of a musical phrase. The scheduler uses four beats per bar and shortens overlaps when necessary to prevent a third simultaneous voice. The audio engine interpolates playback speed, applies equal-power gain envelopes and attenuates the low band around 180 Hz. Matching speed also changes pitch. An audio frame counter drives the transport, projected meters, waveforms and camera. Meters are estimates from the source envelope and planned gain.

An optional `Mix/` directory under Application Support holds private settings. The app also works with an empty directory.

| File | Use |
| --- | --- |
| `cues.json` | Array of objects with a library `id` and an integer `start` in seconds |
| `labels.json` | Local training labels keyed by `km`, `adam`, `me` and `rampa` |
| `profiles.json` | Numeric tempo fits and holdout errors |
| `Originals/` | Optional local demonstration WAVs named `umber.wav`, `salt-air.wav` and `night-ferry.wav` |

## Fit local tempo profiles

Only label performances you may analyze. Assign a whole recording to one group, or use disjoint solo slots from a documented running order. Exclude duplicates, back-to-back sets and guests unless a distinct label genuinely covers the performance. Solo profiles need separate solo evidence.

```sh
python3 scripts/fit-mix.py --list
python3 scripts/fit-mix.py --labels "$HOME/Library/Application Support/Play Room/Mix/labels.json"
```

Each key in the input JSON maps to an array of library IDs or slots such as `{"id":"library-id","start":180,"end":4320}`. Times are seconds from the start of the file. Allow a margin for changeovers. Slots must be at least ten minutes, fit the source and never overlap. A single recording contributes at most once to each group, so its samples cannot appear on both sides of a holdout. Keep the file private. A successful run replaces the entire set of fitted profiles, so include all desired labels. Reopen Mix to read the changes.

Twelve 32-second windows per performance are sampled at equally spaced positions. A show needs at least four windows after rejecting uncertain estimates and tempo outliers. A profile needs at least three shows. Each show gets equal weight when fitting the central tempo and linear time trend. The script holds out each show in turn and reports the mean absolute BPM error for a constant prediction and a varying prediction. The player uses the central tempo. Length, fader shape, bass swap and energy curve remain hand-tuned. The names are independent study presets with no artist endorsement.

Run `./scripts/test.sh` for the Python tests. `node scripts/test-mix.js` optionally checks the scheduling and ordering logic. Node is unnecessary for building or using the app.


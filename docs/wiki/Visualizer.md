# Visualizer

Both visualizers read the same data, so they agree with each other and with what you hear.

## The data

When a track is prepared, `spectrum.py` asks FFmpeg for a spectrogram of the whole file (`showspectrumpic`, log frequency) as raw grey bytes: 32 bands from low to high, 10 slices a second. A 2.5-hour set takes about 8 seconds and 3 MB. It is cached in `spectrum/`.

The page downloads it once per track. Each band gets its own floor and ceiling (the 40th and 99.7th percentile across the track), so quiet highs move as much as loud bass. The playing position comes from the speaker and is extrapolated between polls, so the picture follows the room, not the Mac.

## Listen: the spectrum

48 bars on a canvas, drawn as a dot matrix. The motion borrows two ideas from [cava](https://github.com/karlstav/cava) (MIT):

- **Gravity:** bars jump up at once and fall back with increasing speed.
- **Monstercat smoothing:** each bar spreads into its neighbours, divided by 2.2 per step, so peaks look like shapes, not spikes.

Colour is pitch, low to high: magenta, orange, amber, green, cyan, violet. Peaks get a white cap; a faint reflection sits under the line.

## Visual: waves through the room

The floor of every room is a grid of cells about 3 inches apart. `home.js` lays them out once; the shaders in `web/stage.js` decide what each one says, every frame. The last five seconds of sound are kept as a small strip of bass, mids and highs that every shader can read.

- **Distance is time.** A cell `d` feet from its nearest playing speaker shows what played `d / 7` seconds ago. Each kick leaves the speaker as a ring you can follow, and lifts the floor a little as it passes.
- **Air takes the highs.** Bass fades slowly with distance, mids faster, highs within a few feet, as in a real room.
- **Colour is the part of the music** that carries the cell. Strong highs add small `* +` flecks near the speaker.
- **The character is the loudness:** `. , :` quiet, `; - = ~` building, and on a crest a stroke along the ring (`- \ | /`, picked from the ring's direction on screen).
- **Light.** The same wave lights the walls and furniture it reaches, strongest near the floor. The TV shows a tiny spectrum.

Walls between you and a room fold down as you turn. Sound stays in the room it plays in.

Drawing costs little: it stops when the tab or window is hidden or nothing moves, rests after a minute of pause, and large windows are drawn at a capped resolution. With Reduce Motion on, nothing drifts, falls or lifts.

## Christmas

`season.js` only places things; their light comes from the same strip of sound. The tree's string runs from now (bottom) to 2.2 seconds ago (top). Wall lights brighten as a wave reaches them. Presents hop on the kick. Snow swirls when you spin the view, and settles on the bars in Listen until a beat throws it off.

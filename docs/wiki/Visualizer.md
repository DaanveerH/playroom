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

The floor of every playing room is a grid of cells about 3 inches apart, drawn on a canvas under the room so furniture still stands in front.

- **Distance is time.** A cell `d` feet from its nearest playing speaker shows what played `d / 7` seconds ago. Each kick leaves the speaker as a ring you can follow.
- **Air takes the highs.** Bass fades slowly with distance, mids faster, highs within a few feet, as in a real room.
- **Colour is the part of the music** that carries the cell: magenta bass, amber mids, cyan highs. Strong highs add small `' * +` flecks near the speaker.
- **The character is the loudness:** `. , :` quiet, `; - = ~` building, and on a crest a stroke along the ring (`- \ | /`, picked from the ring's direction on screen).
- Each speaker glows softly with the bass it is sending out now.

Tuning lives at the top of the waves code in `web/home.js` (`SPEED`, the fade factors, the character sets).

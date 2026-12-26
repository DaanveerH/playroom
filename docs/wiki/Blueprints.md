# Blueprints

A blueprint tells Play Room what your home looks like, so it can draw the Rooms and Visual tabs. It is one JSON file. Import it under **Settings › Home map › Import**. Without one, Play Room draws a starter layout: a furnished room per Sonos room, side by side. **Arrange** on the Rooms tab changes furniture and speakers without touching the file by hand.

**Units are feet**, unless the file says `"units": "m"`: then every length is metres, heights included. `x` grows to the right (east), `y` grows down the page (south), the way a floor plan is drawn. Heights are feet above the floor.

## The smallest blueprint

```json
{"rooms": [{"name": "Living Room", "rect": [0, 0, 14, 18]}]}
```

A blank file to start from: [examples/blueprints/blank.json](../../examples/blueprints/blank.json).

## Everything

```json
{
  "name": "Two-room loft",
  "wall": 3.2,
  "view": {"turn": 18, "tilt": 44},
  "rooms": [
    {"id": "living-room", "name": "Living Room", "rect": [0, 0, 16, 20], "label": [8, 9]},
    {"name": "Bedroom", "poly": [[16, 4], [28, 4], [28, 20], [16, 20]]}
  ],
  "walls": [
    {"a": [0, 0], "b": [3, 0]},
    {"a": [3, 0], "b": [13, 0], "kind": "window"},
    {"a": [6, 20], "b": [10, 20], "kind": "counter", "depth": 1.1, "height": 3.4}
  ],
  "boxes": [
    {"at": [1, 6], "size": [3, 8], "height": 1.3, "tone": "soft"},
    {"at": [13.6, 8], "size": [0.2, 4], "z": [1.7, 3.6], "tone": "dark"}
  ],
  "furniture": [
    {"kind": "sofa", "at": [3, 10], "turn": 270},
    {"kind": "round-table", "at": [12, 15], "size": [4, 4]}
  ],
  "flats": [{"poly": [[5, 6], [11, 6], [11, 13], [5, 13]]}],
  "speakers": [
    {"room": "living-room", "at": [8, 1.2], "height": 2.2, "size": [1.2, 0.55, 0.7], "stand": true},
    {"room": "bedroom", "at": [18, 7.6], "height": 3.0, "label": "left"},
    {"room": "bedroom", "at": [26, 7.6], "height": 3.0, "label": "right"}
  ]
}
```

| Key | Meaning |
|---|---|
| `units` | `ft` (default) or `m`. Exported plans are always in feet. |
| `name` | Shown in Settings › Home map. |
| `wall` | How tall walls are drawn (default 3.2). Low walls let you see into the rooms. |
| `view` | The camera: `turn` is degrees around the home (0 looks from the bottom of the plan toward the top), `tilt` is degrees down (15–80). |
| `rooms` | Required. Each has a `name`, and either `rect: [x, y, width, depth]` or `poly: [[x, y], …]` (3–64 points). `id` defaults to the name in lower case with dashes (`Living Room` → `living-room`). `label: [x, y]` moves the name. |
| `walls` | Optional. Leave it out and walls are drawn along every room edge (shared edges once). If you list walls, only those are drawn (unless `autoWalls` is true, which an exported plan has when its walls follow the rooms). `kind` is `wall`, `window` (glass above a sill) or `counter` (a block with `depth` and `height`). |
| `boxes` | Furniture: `at: [x, y]` is the back-left corner, `size: [width, depth]`, and `height` or `z: [bottom, top]`. `tone`: `wood`, `soft`, `bed`, `stone`, `white`, `metal`, `dark`, `wall`. |
| `furniture` | Ready-made pieces. `at: [x, y]` is the **centre**, `turn` is degrees clockwise seen from above (0 faces the bottom of the plan), `size: [width, depth]` is optional. `kind`: `sofa`, `armchair`, `chair`, `office-chair`, `stool`, `coffee-table`, `table`, `round-table`, `tv`, `bed`, `nightstand`, `desk`, `shelf`, `dresser`, `lamp`, `plant`, `rug`, `fireplace`, `poster`, `tree` (the Christmas tree, shown in season). |
| `flats` | Rugs: a `poly` drawn on the floor. |
| `speakers` | `room` (a room id), `at: [x, y]` or `[x, y, height]` (or `height`), optional `size: [w, d, h]`, `stand: true` draws a stand, `label` names it in the view. `model` is a note for yourself. |

## Matching your Sonos rooms

A Sonos room matches the blueprint room with the same name, ignoring case and spaces (`Living Room` matches `living-room`). If a name differs, pick the room in **Settings › Speakers**.

## Stereo pairs

List both speakers of a pair under the same room. The **first** one listed plays the left channel and the second the right, unless you swap them in Settings › Speakers. `label` is only what the view shows; `"window"` and `"door"` are as good as `"left"` and `"right"`.

## Tips

- Trace a floor plan: pick a scale (the example plans used 20 px = 1 ft), read off corners, divide.
- Every room is drawn. The Visual tab frames the rooms that are playing. Boxes with `tone: "wall"` make columns and thick walls.
- Start from **Export as template**, edit, and import again. Invalid files are refused with a reason, and your previous blueprint stays in place.
- **Use starter layout** goes back to the automatic plan and keeps your file as `home.json.bak`.

Limits: 40 rooms, 600 walls, 600 boxes, 64 speakers, 1 MB. Coordinates must be within ±2000 ft.

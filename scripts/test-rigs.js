'use strict';
// Offline geometry, hit-target and analog VU ballistics tests for the modular hardware rigs.
const assert = require('node:assert/strict');
const RigTechnics = require('../web/rigtechnics.js');
const RigTE = require('../web/rigte.js');
const MixRig = require('../web/mixrig.js');

function fakeCanvas(w, h) {
  const noop = () => {};
  return {
    width: w, height: h,
    getContext: () => ({
      scale: noop, fillRect: noop, fillText: noop, beginPath: noop, roundRect: noop,
      fill: noop, stroke: noop, moveTo: noop, lineTo: noop, arc: noop, clearRect: noop,
      createRadialGradient: () => ({ addColorStop: noop })
    })
  };
}
function fakeMesh() {
  const parts = new Set();
  return {
    parts,
    boxes: 0, lathes: 0, faces: 0,
    box(x, y, z, w, h, d, r, col, mat, part) { this.boxes++; if (part) parts.add(part); },
    turn(x, y, prof, col, mat, part) { this.lathes++; if (part) parts.add(part); },
    face(x, y, z, w, h, mat, uv, tilt, part) { this.faces++; if (part) parts.add(part); }
  };
}
const planeAt = (x, y) => z => [x, y, z];

// ---- Technics SL-1200MK2 x 2 + Varia RDM20
{
  const mesh = fakeMesh();
  const rig = RigTechnics.build(mesh, fakeCanvas, 4096);
  assert.equal(rig.rigId, 'technics');
  assert.equal(rig.width, 1242);
  assert.equal(rig.depth, 360);
  assert.ok(mesh.boxes > 200 && mesh.lathes > 20, 'should emit full turntable + rotary mixer geometry');
  // Verify spinning platters (40/41), kinematic tonearms (50/51), rotary levels (52/53), 3-band EQ (6/7, 15..18)
  for (const p of [4, 5, 6, 7, 15, 16, 17, 18, 40, 41, 42, 43, 50, 51, 52, 53]) {
    assert.ok(mesh.parts.has(p), `missing Technics/Varia part ${p}`);
  }
  assert.ok(!mesh.parts.has(14), 'must not collide with inactive meter part 14');
  // Interactive hit checks
  const lowA = MixRig.hit(planeAt(453 + 18 + 64, 64 + 164), rig);
  assert.deepEqual([lowA.kind, lowA.control, lowA.i], ['jog', 'cut', 0]);
  const levelB = MixRig.hit(planeAt(453 + 18 + 300 - 64, 64 + 206), rig);
  assert.deepEqual([levelB.kind, levelB.control, levelB.i], ['jog', 'gain', 1]);
  const playA = MixRig.hit(planeAt(46, 316), rig);
  assert.deepEqual([playA.kind, playA.i], ['play', 0]);
  // IEC VU needle ballistics: rises smoothly and decays smoothly without overshoot
  const rise = RigTechnics.stepVU(1, 0, 0.12);
  assert.ok(rise > 0.5 && rise < 0.75, `unexpected VU rise ${rise}`);
  const fall = RigTechnics.stepVU(0, 1, 0.12);
  assert.ok(fall > 0.5 && fall < 0.75, `unexpected VU decay ${fall}`);
}

// ---- Teenage Engineering TP-7 + TX-6
{
  const mesh = fakeMesh();
  const rig = RigTE.build(mesh, fakeCanvas, 4096);
  assert.equal(rig.rigId, 'te');
  assert.ok(rig.width > 500 && rig.width < 540);
  assert.ok(mesh.boxes > 60 && mesh.lathes > 30);
  for (const p of [2, 3, 6, 7, 10, 11, 15, 16, 17, 18, 36, 37, 40, 42]) {
    assert.ok(mesh.parts.has(p), `missing TP-7/TX-6 part ${p}`);
  }
  const playKey = MixRig.hit(planeAt(34, 82), rig);
  assert.deepEqual([playKey.kind, playKey.i], ['play', 0]);
  const fader1 = MixRig.hit(planeAt(96 * 2.6 + 34 + 24 + 2, (rig.depth - 62 * 2.6) / 2 + 112), rig);
  assert.deepEqual([fader1.kind, fader1.control, fader1.i], ['fader', 'gain', 0]);
}

console.log('modular rigs: Technics SL-1200MK2 + Varia RDM20 and TP-7 + TX-6 geometry, hits and VU ballistics passed');

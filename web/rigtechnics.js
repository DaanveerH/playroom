'use strict';
// Two silver Technics SL-1200MK2 turntables (453 x 360 mm) flanking a Varia Instruments RDM20
// Swiss rotary mixer (300 x 235 x 152 mm) on a hand-rubbed walnut plinth surface.
// Independent procedural visual study; no manufacturer affiliation or endorsement.
const RigTechnics = (() => {
  const tau = Math.PI * 2;
  const vuState = { left: 0, right: 0, last: 0 };

  function stepVU(target, current, dt) {
    // 300 ms IEC analog VU ballistics: smooth spring-damped attack and release.
    const tauSec = target > current ? 0.12 : 0.24;
    const k = 1 - Math.exp(-Math.min(0.2, Math.max(0.001, dt)) / tauSec);
    return current + (target - current) * k;
  }

  function build(m, canvas, maxSize) {
    const ttW = 453, ttD = 360, gap = 18, mixW = 300, mixD = 235;
    const width = ttW * 2 + mixW + gap * 2;   // 1242 mm
    const depth = ttD;                        // 360 mm
    const density = Math.min(3.2, maxSize / width);
    const panel = canvas(Math.floor(width * density), Math.floor(depth * density));
    const print = panel.getContext('2d');
    print.scale(panel.width / width, panel.height / depth);
    print.textAlign = 'center';
    print.textBaseline = 'middle';
    const front = canvas(64, 64);

    const box = m.box.bind(m), lathe = m.turn.bind(m), face = m.face.bind(m);
    const hits = [];

    function label(s, x, y, size = 3.2, color = '#242528', bold = 600) {
      print.fillStyle = color;
      print.font = `${bold} ${size}px -apple-system, Helvetica Neue, Arial, sans-serif`;
      print.fillText(s, x, y);
    }
    function rect(x, y, w, h, color, r = 0) {
      print.fillStyle = color;
      if (r) { print.beginPath(); print.roundRect(x - w / 2, y - h / 2, w, h, r); print.fill(); }
      else print.fillRect(x - w / 2, y - h / 2, w, h);
    }
    function line(x, y, u, v, color = '#3c3e42', w = 0.35) {
      print.beginPath(); print.strokeStyle = color; print.lineWidth = w;
      print.moveTo(x, y); print.lineTo(u, v); print.stroke();
    }

    // Warm hand-rubbed walnut bench under the entire setup.
    box(width / 2, depth / 2, -52, width + 54, depth + 44, 14, 5, '#463022', 0, 0, 1.4);
    face(width / 2, depth / 2, -54, width + 360, depth + 360, 9);

    function skirtedKnob(x, y, z, r = 10.5, part = 0, tall = 17.5) {
      // Varia machined knurled aluminum skirted rotary pot.
      lathe(x, y, [r * 1.18, z, r * 1.18, z + 2.8, r * 0.94, z + 3.6, r * 0.88, z + tall - 1.2, r * 0.78, z + tall, 0, z + tall], '#232428', 3, 0, 44);
      lathe(x, y, [r * 0.82, z + tall - 1.4, r * 0.82, z + tall + 0.2, 0, z + tall + 0.2], '#d6d9de', 2, 0, 40);
      // Machined knurl ribs
      for (let k = 0; k < 12; k++) {
        const a = k * tau / 12;
        box(x + Math.cos(a) * r * 0.9, y + Math.sin(a) * r * 0.9, z + 4, 0.9, 0.9, tall - 6, 0.2, '#17181b', 0, 0, 0.15);
      }
      // Precision black engraved pointer line on the brushed aluminum cap.
      box(x, y - r * 0.42, z + tall + 0.26, 1.4, r * 0.76, 0.3, 0.2, '#111216', 5, part, 0.08, [x, y]);
    }

    function turntable(ox, index) {
      const cx = ox + 194, cy = 180;
      const spinPart = 40 + index;
      const armPart = 50 + index;

      // Rubber isolation base + 4 damped feet + brushed silver die-cast aluminum plinth.
      for (const [fx, fy] of [[ox + 44, 42], [ox + ttW - 44, 42], [ox + 44, ttD - 42], [ox + ttW - 44, ttD - 42]]) {
        lathe(fx, fy, [22, -38, 20, -26, 0, -26], '#151618', 0, 0, 28);
      }
      box(ox + ttW / 2, ttD / 2, -26, ttW - 6, ttD - 6, 15, 4, '#1b1c20', 0, 0, 1.2);
      box(ox + ttW / 2, ttD / 2, -11, ttW, ttD, 11, 5, '#cfd3d8', 2, 0, 1.8);
      rect(ox + ttW / 2, ttD / 2, ttW - 4, ttD - 4, '#cfd3d8', 4);
      face(ox + ttW / 2, ttD / 2, 0.12, ttW - 6, ttD - 6, 1, [ox / width, 0, ttW / width, 1]);

      // Platter well recess + 332 mm die-cast aluminum platter with 4-row strobe dots.
      lathe(cx, cy, [171, 0.1, 171, 1.8, 167, 2.2, 0, 2.2], '#23252a', 0, 0, 140);
      lathe(cx, cy, [166, 2, 166, 7, 159, 17, 154, 18.5, 0, 18.5], '#d9dde2', 2, 0, 168);

      // 4 rows of stroboscopic dots (+6%, +3.3%, larger 0% reference row, -3.3%) rotating with the platter!
      const rows = [
        { r: 164.3, z: 6.2, count: 48, size: 1.5 },
        { r: 162.8, z: 9.2, count: 52, size: 1.55 },
        { r: 161.1, z: 12.2, count: 40, size: 2.35 },   // 0% reference row: larger dots
        { r: 159.4, z: 15.1, count: 56, size: 1.45 }
      ];
      for (const row of rows) {
        for (let k = 0; k < row.count; k++) {
          const a = k * tau / row.count;
          const dx = cx + Math.cos(a) * row.r;
          const dy = cy + Math.sin(a) * row.r;
          box(dx, dy, row.z, row.size, row.size, 1.3, row.size * 0.45, '#f2f5fa', 5, spinPart, 0.15, [cx, cy]);
        }
      }

      // Black matte slipmat + 12" vinyl LP + label with spinning orientation mark + stainless spindle.
      lathe(cx, cy, [151, 18.5, 151, 20.6, 0, 20.6], '#131417', 8, 0, 144);
      lathe(cx, cy, [52, 20.65, 52, 21.05, 0, 21.05], index ? '#ff5218' : '#f0ece1', 3, 0, 72);
      lathe(cx, cy, [49, 21.08, 49, 21.25, 0, 21.25], index ? '#d93e0c' : '#ded8c8', 0, 0, 72);
      // Spinning cue stripe on the vinyl label so platter rotation is unmistakable.
      box(cx, cy - 26, 21.3, 4.5, 34, 0.3, 1.2, '#111216', 5, spinPart, 0.1, [cx, cy]);
      lathe(cx, cy, [3.6, 21.2, 3.6, 29.5, 2.2, 31.5, 0, 31.5], '#eceff2', 2, 0, 28);

      // Front-left START·STOP aluminum key + power rotary + iconic red strobe illuminator tower.
      const sx = ox + 46, sy = 316;
      box(sx, sy, 0.2, 46, 34, 4.6, 2.2, '#c8ccd2', 2, 0, 0.7);
      box(sx, sy, 4.8, 38, 26, 1.1, 1.2, '#dfe2e6', 2, 0, 0.4);
      label('START · STOP', sx, sy, 3.2, '#1a1b1e', 700);
      // Status lamp right beside START·STOP (honest PLAY lamp part 42/43)
      box(ox + 80, sy + 9, 0.6, 9, 4.5, 1.6, 0.9, '#39f0a8', 5, 42 + index, 0.2);
      // Red stroboscope tower behind START·STOP aimed at platter dots
      lathe(ox + 44, 262, [16, 0.2, 14, 15, 10, 17, 0, 17], '#1a1c20', 3, 0, 36);
      box(ox + 56, 255, 8, 7, 9, 6, 1.5, '#ff2d1a', 5, 42 + index, 0.4);
      // 33 / 45 RPM speed keys
      box(ox + 87, 326, 0.4, 16, 11, 2.4, 1.2, '#b6bac0', 2, 0, 0.4);
      box(ox + 107, 326, 0.4, 16, 11, 2.4, 1.2, '#b6bac0', 2, 0, 0.4);
      label('33', ox + 87, 314, 3.0); label('45', ox + 107, 314, 3.0);

      // Pitch fader on the right side of the plinth (part 4/5).
      const px = ox + 414, py = 236;
      rect(px, py, 24, 124, '#24262b', 2.4);
      for (let t = -8; t <= 8; t += 2) {
        const ty = py + (t / 8) * 48;
        line(px - 10, ty, px + 10, ty, t === 0 ? '#ff5218' : '#7e838c', t === 0 ? 0.9 : 0.4);
      }
      label('PITCH', px, py - 68, 3.0, '#2a2c30', 700);
      box(px, py, 0.2, 2.4, 106, 0.6, 0.3, '#101114', 0, 0, 0.15);
      box(px, py, 1.2, 16, 20, 7.2, 1.2, '#cfd3d8', 2, 4 + index, 0.5);
      box(px, py, 8.4, 16, 2.2, 0.6, 0.2, '#141518', 5, 4 + index, 0.1);

      // Kinematic S-shaped 230 mm Tonearm (gimbal at back-right, part 50/51).
      const gx = ox + 372, gy = 98;
      // Arm base ring + height-lock collar + gimbal housing (stationary)
      lathe(gx, gy, [42, 0.2, 42, 4.5, 36, 7.2, 0, 7.2], '#222429', 3, 0, 48);
      lathe(gx, gy, [20, 7.2, 18, 22, 14, 26, 0, 26], '#cfd3d8', 2, 0, 36);
      // Moving S-arm assembly (pivots cleanly around [gx, gy] via part 50/51!)
      // Knurled counterweight cylinder behind gimbal
      box(gx + 5, gy - 26, 21.5, 16, 22, 16, 7.5, '#24262b', 3, armPart, 1.2, [gx, gy]);
      box(gx + 5, gy - 17, 22.5, 16.4, 3.6, 14, 1.8, '#cfd3d8', 2, armPart, 0.4, [gx, gy]);
      // Smooth continuous brushed-chrome S-shaped 230 mm tonearm tube along a cubic Bezier curve
      const p0 = [gx, gy], p1 = [gx + 10, gy + 74], p2 = [gx - 42, gy + 124], p3 = [gx - 72, gy + 194];
      const steps = 40;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps, u = 1 - t;
        const px = u*u*u*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t*t*t*p3[0];
        const py = u*u*u*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t*t*t*p3[1];
        const pz = 24.4 - t * 2.2;
        box(px, py, pz, 4.8, 4.8, 4.8, 2.4, '#e2e5ea', 2, armPart, 1.4, [gx, gy]);
      }
      // Angled black die-cast headshell + cartridge + chrome finger lift at the tip
      const hStart = [p3[0] - 2, p3[1] + 2], hDir = [-0.54, 0.84];
      for (let s = 0; s <= 7; s++) {
        const d = s * 3.8;
        box(hStart[0] + hDir[0] * d, hStart[1] + hDir[1] * d, 21.4, 10.5, 10.5, 6.2, 3.2, '#17181c', 3, armPart, 0.8, [gx, gy]);
      }
      box(hStart[0] + hDir[0] * 14 + 7.5, hStart[1] + hDir[1] * 14 + 4.5, 24.8, 9, 2.4, 1.8, 0.8, '#dde1e6', 2, armPart, 0.3, [gx, gy]);
      // Stationary arm rest clip
      box(ox + 362, 234, 4, 10, 14, 16, 2, '#1f2024', 0, 0, 0.4);

      const deck = index ? 'B' : 'A';
      hits.push(
        { kind: 'play', i: index, x: sx, y: sy, rx: 24, ry: 18, hint: `Deck ${deck} · Start / Stop` },
        { kind: 'fader', control: 'tempo', i: index, cx: px, cy: py, rx: 14, ry: 54, travel: 106, hint: `Deck ${deck} · Pitch ±8%` },
        { kind: 'jog', i: index, cx, cy, r: 150, z: 21, hint: `Deck ${deck} · Vinyl nudge / scrub` }
      );
    }

    function variaRDM20(ox) {
      const y0 = 64;   // vertically centered beside the 360 mm turntables
      const cx = ox + mixW / 2;
      // Black textured steel body + brushed silver faceplates (tilted lower deck + upper meter bridge).
      box(cx, y0 + mixD / 2, -26, mixW, mixD, 36, 4, '#1b1c20', 0, 0, 1.4);
      // Lower brushed aluminum faceplate
      box(cx, y0 + 148, 10.5, mixW - 14, 152, 2.2, 2.5, '#d5d8dc', 2, 0, 0.6);
      // Upper tilted meter & isolator bridge
      box(cx, y0 + 38, 16, mixW - 14, 68, 24, 3, '#1e2024', 3, 0, 1.0);
      box(cx, y0 + 38, 40.2, mixW - 20, 62, 1.8, 2, '#d5d8dc', 2, 0, 0.5);

      // Twin 35 mm warm-peach analog VU meters on the upper bridge (rendered via LCD texture!).
      for (let k = 0; k < 2; k++) {
        const vx = cx + (k ? 44 : -44), vy = y0 + 34;
        box(vx, vy, 41.5, 62, 40, 3.2, 2.2, '#141518', 3, 0, 0.5);
        face(vx, vy, 44.9, 54, 33, 4, [k ? 0.5 : 0, 0, 0.5, 1]);
      }

      // 3-Band Master Isolator pots on the upper bridge flanks (LOW, MID, HIGH).
      skirtedKnob(ox + 34, y0 + 36, 42, 12.5, 0, 18);
      skirtedKnob(ox + mixW - 34, y0 + 36, 42, 12.5, 0, 18);

      // Two channels (Left = Ch 1 / Room 1 / Deck A, Right = Ch 2 / Room 2 / Deck B)
      // Each channel: HI, MID, LOW rotary EQ pots + big weighted Channel Level rotary pot!
      const chXs = [ox + 64, ox + mixW - 64];
      const eqParts = [
        { high: 16, mid: 15, cut: 6, level: 52 },
        { high: 18, mid: 17, cut: 7, level: 53 }
      ];
      for (let i = 0; i < 2; i++) {
        const x = chXs[i], deck = i ? 'B' : 'A', p = eqParts[i];
        skirtedKnob(x, y0 + 96, 12.5, 9.5, p.high, 16);
        skirtedKnob(x, y0 + 130, 12.5, 9.5, p.mid, 16);
        skirtedKnob(x, y0 + 164, 12.5, 9.5, p.cut, 16);
        // Oversized weighted rotary channel level pot
        skirtedKnob(x, y0 + 206, 12.5, 15.5, p.level, 20);
        // Cue toggle switch beside channel
        lathe(x + (i ? -32 : 32), y0 + 206, [5, 12.5, 3, 21, 0, 21], '#e2e5ea', 2, 0, 20);
        hits.push(
          { kind: 'jog', control: 'high', i, cx: x, cy: y0 + 96, r: 12, z: 28, hint: `Channel ${deck} · High EQ` },
          { kind: 'jog', control: 'mid', i, cx: x, cy: y0 + 130, r: 12, z: 28, hint: `Channel ${deck} · Mid EQ` },
          { kind: 'jog', control: 'cut', i, cx: x, cy: y0 + 164, r: 12, z: 28, hint: `Channel ${deck} · Low EQ` },
          { kind: 'jog', control: 'gain', i, cx: x, cy: y0 + 206, r: 18, z: 32, hint: `Channel ${deck} · Rotary Level` },
          { kind: 'cue', i, x: x + (i ? -32 : 32), y: y0 + 206, rx: 10, ry: 10, hint: `Channel ${deck} · Toggle / Cue` }
        );
      }

      // Center column: HOUSE (main room), BOOTH (second room), CUE MIX, CUE LEVEL + 3rd toggle
      skirtedKnob(cx, y0 + 98, 12.5, 11.5, 0, 17);   // HOUSE
      skirtedKnob(cx, y0 + 138, 12.5, 11.5, 0, 17);  // BOOTH
      skirtedKnob(cx, y0 + 178, 12.5, 9.0, 0, 15);   // CUE MIX
      lathe(cx, y0 + 212, [5, 12.5, 3, 21, 0, 21], '#e2e5ea', 2, 0, 20);
    }

    turntable(0, 0);
    variaRDM20(ttW + gap);
    turntable(ttW + gap + mixW + gap, 1);

    return { panel, front, width, depth, cross: 0, travel: 106, clear: false, rigId: 'technics', hits };
  }

  function displays(c, data, now = performance.now()) {
    const dt = vuState.last ? (now - vuState.last) / 1000 : 0.03;
    vuState.last = now;
    const rawL = data.playing ? Math.min(1, (data.left?.meter || data.master || 0) * 1.15) : 0;
    const rawR = data.playing ? Math.min(1, (data.right?.meter || data.master || 0) * 1.15) : 0;
    vuState.left = stepVU(rawL, vuState.left, dt);
    vuState.right = stepVU(rawR, vuState.right, dt);

    c.clearRect(0, 0, 1024, 512);
    const values = [vuState.left, vuState.right];
    const labels = ['L · HOUSE', 'R · BOOTH'];

    for (let i = 0; i < 2; i++) {
      const x0 = i * 512;
      // Warm tungsten-lit peach VU face
      const grad = c.createRadialGradient(x0 + 256, 460, 40, x0 + 256, 260, 340);
      grad.addColorStop(0, '#ffe8c2');
      grad.addColorStop(0.65, '#f6cfa0');
      grad.addColorStop(1, '#d9a46d');
      c.fillStyle = grad;
      c.fillRect(x0 + 8, 8, 496, 496);

      // Scale arc (-20 dB to +3 dB)
      const cx = x0 + 256, cy = 448, rad = 315;
      const startA = -Math.PI * 0.78, endA = -Math.PI * 0.22, zeroA = startA + (endA - startA) * 0.74;
      c.lineWidth = 6;
      c.strokeStyle = '#1f1b16';
      c.beginPath(); c.arc(cx, cy, rad, startA, zeroA); c.stroke();
      c.strokeStyle = '#c82814';
      c.lineWidth = 9;
      c.beginPath(); c.arc(cx, cy, rad, zeroA, endA); c.stroke();

      // Tick marks & numbers
      const ticks = [
        [0.0, '-20'], [0.18, '-10'], [0.34, '-7'], [0.48, '-5'],
        [0.62, '-3'], [0.74, '0'], [0.87, '+1'], [1.0, '+3']
      ];
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = '700 26px ui-monospace, Menlo, monospace';
      for (const [u, txt] of ticks) {
        const a = startA + (endA - startA) * u;
        const red = u >= 0.74;
        c.strokeStyle = red ? '#c82814' : '#1f1b16';
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(cx + Math.cos(a) * (rad - 18), cy + Math.sin(a) * (rad - 18));
        c.lineTo(cx + Math.cos(a) * (rad + 10), cy + Math.sin(a) * (rad + 10));
        c.stroke();
        c.fillStyle = red ? '#c82814' : '#26201a';
        c.fillText(txt, cx + Math.cos(a) * (rad - 54), cy + Math.sin(a) * (rad - 54));
      }

      c.fillStyle = '#33281d';
      c.font = '700 44px Helvetica Neue, Arial, sans-serif';
      c.fillText('VU', cx, 290);
      c.font = '600 19px ui-monospace, Menlo, monospace';
      c.fillStyle = '#4e3c2b';
      c.fillText(labels[i], cx, 344);

      // Spring-damped needle
      const v = Math.min(1, Math.max(0, values[i]));
      const angle = startA + (endA - startA) * (0.04 + v * 0.88);
      c.strokeStyle = 'rgba(20,16,12,0.22)';
      c.lineWidth = 9;
      c.beginPath();
      c.moveTo(cx + 5, cy + 5);
      c.lineTo(cx + 5 + Math.cos(angle) * (rad + 6), cy + 5 + Math.sin(angle) * (rad + 6));
      c.stroke();

      c.strokeStyle = '#151210';
      c.lineWidth = 6;
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(cx + Math.cos(angle) * (rad + 6), cy + Math.sin(angle) * (rad + 6));
      c.stroke();

      c.fillStyle = '#1a1715';
      c.beginPath(); c.arc(cx, cy, 26, 0, tau); c.fill();
    }
  }

  return { build, displays, stepVU };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = RigTechnics;

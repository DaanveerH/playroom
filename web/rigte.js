'use strict';
// Teenage Engineering TP-7 (96 x 68 x 16 mm) + TX-6 (90 x 62 x 23 mm) minimalist aluminum desk rig.
// Scaled 2.6x into studio millimetres for crisp visual detail and compact 440pt window fit.
// Six mixer columns map directly to up to six Play Room rooms (or Decks A & B in Mix).
// Independent procedural visual study; no manufacturer affiliation or endorsement.
const RigTE = (() => {
  const tau = Math.PI * 2;

  function build(m, canvas, maxSize) {
    const S = 2.6;
    const tpW = 96 * S, tpD = 68 * S;    // 249.6 x 176.8
    const txW = 90 * S, txD = 62 * S;    // 234.0 x 161.2
    const gap = 34;
    const width = tpW + gap + txW;       // 517.6 mm
    const depth = Math.max(tpD, txD);    // 176.8 mm
    const density = Math.min(4.5, maxSize / width);
    const panel = canvas(Math.floor(width * density), Math.floor(depth * density));
    const print = panel.getContext('2d');
    print.scale(panel.width / width, panel.height / depth);
    print.textAlign = 'center';
    print.textBaseline = 'middle';
    const front = canvas(64, 64);

    const box = m.box.bind(m), lathe = m.turn.bind(m), face = m.face.bind(m);
    const hits = [];

    // Honed black slate desk surface beneath both anodized aluminum units.
    box(width / 2, depth / 2, -28, width + 52, depth + 44, 10, 4, '#18191d', 0, 0, 1.2);
    face(width / 2, depth / 2, -30, width + 320, depth + 320, 9);

    // ---- Left unit: TP-7 motorized tape field recorder
    {
      const cx = tpW / 2, cy = depth / 2;
      // CNC anodized bead-blasted silver aluminum slab
      box(cx, cy, -16, tpW, tpD, 22, 7, '#cfd2d6', 2, 0, 1.4);
      box(cx, cy, 5.5, tpW - 4, tpD - 4, 1.5, 6, '#dcdfe3', 2, 0, 0.5);

      // Motorized 63 mm (163.8 scaled) brushed aluminum tape reel (spins via part 40!)
      const rx = cx + 12, ry = cy + 6, rr = 68;
      lathe(rx, ry, [rr + 4, 6.5, rr + 4, 8.2, rr + 1, 8.6, 0, 8.6], '#9ea2a8', 0, 0, 128);
      lathe(rx, ry, [rr, 8.6, rr, 13.4, rr - 1.4, 14.5, 0, 14.5], '#e3e6ea', 8, 0, 144);
      // Concentric machined groove rings
      for (const gr of [52, 34]) {
        lathe(rx, ry, [gr + 0.8, 14.5, gr, 14.9, gr - 0.8, 14.5], '#b2b6bc', 2, 0, 96);
      }
      // Signature crisp dark hairline across the spinning reel + polished 3-pin center hub
      box(rx, ry, 14.7, rr * 1.88, 2.2, 0.45, 0.2, '#17191d', 5, 40, 0.08, [rx, ry]);
      lathe(rx, ry, [15, 14.6, 14, 17.8, 0, 17.8], '#f3f5f8', 2, 0, 48);
      for (let k = 0; k < 3; k++) {
        const a = k * tau / 3;
        lathe(rx + Math.cos(a) * 8.2, ry + Math.sin(a) * 8.2, [2.3, 17.8, 2.3, 19.6, 0, 19.6], '#26282e', 3, 0, 16);
      }

      // Upper-left crisp 64x32 OLED display (LCD texture left half)
      box(50, 34, 6.5, 68, 36, 2.2, 2.5, '#121316', 3, 0, 0.4);
      face(50, 34, 8.9, 62, 30, 4, [0, 0, 0.5, 1]);

      // Three large tactile square transport keys with the signature single safety-orange dot!
      const keys = [
        { y: 82, dot: '#ff4a0a', part: 42, kind: 'play', hint: 'TP-7 · Play / Pause' },
        { y: 114, dot: '#232529', part: 0, kind: 'cue', hint: 'TP-7 · Cue / Return' },
        { y: 146, dot: '#232529', part: 0, kind: 'cue', hint: 'TP-7 · Stop / Cue' }
      ];
      for (const k of keys) {
        box(34, k.y, 6.8, 36, 26, 4.6, 3.2, '#e6e8ec', 2, 0, 0.7);
        lathe(34, k.y, [4.6, 11.4, 4.6, 12.1, 0, 12.1], k.dot, k.part ? 5 : 3, k.part, 24);
        hits.push({ kind: k.kind, i: 0, x: 34, y: k.y, rx: 19, ry: 14, hint: k.hint });
      }
      hits.push({ kind: 'jog', i: 0, cx: rx, cy: ry, r: rr, z: 15, hint: 'TP-7 · Motorized reel scrub' });
    }

    // ---- Right unit: TX-6 six-channel ultra-compact mixer
    {
      const ox = tpW + gap, oy = (depth - txD) / 2;
      const cx = ox + txW / 2, cy = oy + txD / 2;
      // Milled anodized aluminum body
      box(cx, cy, -16, txW, txD, 25, 6, '#c4c7cd', 2, 0, 1.3);
      box(cx, cy, 8.8, txW - 4, txD - 4, 1.4, 5, '#d2d5da', 2, 0, 0.5);

      // Upper-right mini OLED status screen + right-margin machined silver master rotary knob (zero column overlap)
      const oledX = ox + txW - 30;
      box(oledX, oy + 26, 9.8, 44, 28, 2.2, 2.0, '#121316', 3, 0, 0.4);
      face(oledX, oy + 26, 12.2, 38, 22, 4, [0.5, 0, 0.5, 1]);
      // Machined silver master output level dial + cue/shift tactile keys on right margin
      lathe(oledX, oy + 76, [13.5, 10.2, 13.5, 16.5, 12.2, 19.2, 0, 19.2], '#dfe2e7', 2, 0, 40);
      lathe(oledX, oy + 76, [9.2, 19.2, 9.2, 20.1, 0, 20.1], '#24262c', 3, 0, 32);
      for (let b = 0; b < 2; b++) {
        box(oledX, oy + 118 + b * 24, 10.2, 18, 12, 3.2, 2.0, '#e3e6eb', 2, 0, 0.4);
      }

      // 6 channel strips cleanly spanning the left 72% of the chassis:
      // 3 color-coded mini encoders (Black HI, Orange MID, White LOW) + dot meter + fader + room key
      const colStart = ox + 17, colStep = 28;
      const encoderColors = ['#18191d', '#ff4a0a', '#f5f4ee'];
      const eqKeys = ['high', 'mid', 'cut'];
      const eqParts = [
        [16, 15, 6],
        [18, 17, 7]
      ];
      const faderTravel = 44;

      for (let col = 0; col < 6; col++) {
        const x = colStart + col * colStep;
        const active = col < 2;
        // Three stacked color-coded mini rotary encoders
        for (let row = 0; row < 3; row++) {
          const y = oy + 22 + row * 23;
          const part = active ? eqParts[col][row] : 0;
          lathe(x, y, [7.2, 10.2, 7.2, 14.5, 6.4, 17.5, 0, 17.5], '#b8bcc3', 2, 0, 28);
          lathe(x, y, [5.3, 17.5, 5.3, 19.6, 0, 19.6], encoderColors[row], 3, 0, 24);
          // Subtle pointer notch
          box(x, y - 2.4, 19.75, 1.1, 4.2, 0.3, 0.15, row === 2 ? '#16171a' : '#f4f4f0', 5, part, 0.08, [x, y]);
          if (active) {
            hits.push({
              kind: 'jog', control: eqKeys[row], i: col, cx: x, cy: y, r: 9.0, z: 20,
              hint: `CH ${col + 1} · ${row === 0 ? 'High' : row === 1 ? 'Mid' : 'Low'} encoder`
            });
          }
        }

        // Miniature vertical dot-matrix LED meter beside the fader
        const meterPart = active ? 10 + col : 14;
        for (let seg = 0; seg < 6; seg++) {
          const sy = oy + 128 - seg * 7.2;
          box(x - 8.5, sy, 10.4, 2.2, 3.8, 0.5, 0.4, seg >= 4 ? '#ff4a0a' : '#f2f2ec', 5, meterPart, 0.1, null, (seg + 0.5) / 6);
        }

        // Precision miniature aluminum fader (channels 1–2 active in Mix; parked cleanly when unused)
        const fy = oy + 112;
        const fPart = active ? 2 + col : 0;
        const capY = fPart ? fy : fy + faderTravel * 0.5;
        box(x + 2, fy, 10.2, 2.2, faderTravel + 4, 0.6, 0.3, '#18191d', 0, 0, 0.1);
        box(x + 2, capY, 11, 10.5, 12.5, 6.2, 1.2, '#e4e7ec', 2, fPart, 0.4);
        box(x + 2, capY, 17.3, 10.5, 1.6, 0.4, 0.15, '#141518', 5, fPart, 0.1);

        // Miniature bottom channel on/off key
        const ky = oy + 148;
        lathe(x, ky, [5.2, 10.2, 5.2, 12.6, 0, 12.6], active ? '#ff4a0a' : '#35373d', active ? 5 : 3, active ? 36 + col : 38, 20);
        if (active) {
          hits.push(
            { kind: 'fader', control: 'gain', i: col, cx: x + 2, cy: fy, rx: 10, ry: faderTravel / 2 + 8, travel: faderTravel, hint: `CH ${col + 1} · Volume fader` },
            { kind: 'cue', i: col, x, y: ky, rx: 8, ry: 8, hint: `CH ${col + 1} · Channel on/off` }
          );
        }
      }
    }

    return { panel, front, width, depth, cross: 0, travel: 44, clear: false, rigId: 'te', hits };
  }

  function displays(c, data) {
    c.fillStyle = '#07080a';
    c.fillRect(0, 0, 1024, 512);
    c.textBaseline = 'middle';

    // Left half: TP-7 crisp monochrome + orange OLED
    const sec = data.left?.sec || 0;
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(Math.floor(sec % 60)).padStart(2, '0');
    const frac = String(Math.floor((sec % 1) * 10));
    c.fillStyle = data.playing ? '#ff4a0a' : '#5e6066';
    c.beginPath(); c.arc(54, 72, 18, 0, tau); c.fill();
    c.fillStyle = '#f4f4f0';
    c.textAlign = 'left';
    c.font = '700 32px ui-monospace, Menlo, monospace';
    c.fillText(data.playing ? 'PLAY' : 'IDLE', 88, 74);
    c.font = '700 112px ui-monospace, Menlo, monospace';
    c.fillText(`${mm}:${ss}.${frac}`, 36, 236);
    c.fillStyle = '#9b9da4';
    c.font = '500 34px -apple-system, Helvetica Neue, sans-serif';
    c.fillText((data.left?.track?.title || 'Play Room').slice(0, 22), 36, 360);
    // Crisp horizontal level bar
    const lvl = Math.min(1, Math.max(0, data.master || 0));
    c.fillStyle = '#22242a';
    c.fillRect(36, 424, 440, 26);
    c.fillStyle = '#f5f4ee';
    c.fillRect(36, 424, 440 * lvl, 26);

    // Right half: TX-6 crisp mini OLED
    const x0 = 512;
    c.fillStyle = '#9b9da4';
    c.font = '600 30px ui-monospace, Menlo, monospace';
    c.fillText('TX-6 · MASTER', x0 + 36, 74);
    c.fillStyle = '#f4f4f0';
    c.font = '700 88px ui-monospace, Menlo, monospace';
    c.fillText(`${(data.bpm || 120).toFixed(0)} BPM`, x0 + 36, 210);
    // 6-channel miniature live level bars
    const rooms = data.rooms || [];
    for (let i = 0; i < 6; i++) {
      const rx = x0 + 44 + i * 74;
      const mVal = rooms[i] ? rooms[i].meter : (i === 0 ? data.left?.meter || 0 : i === 1 ? data.right?.meter || 0 : 0);
      c.fillStyle = '#1e2026';
      c.fillRect(rx, 310, 46, 152);
      const h = Math.max(8, 152 * Math.min(1, mVal));
      c.fillStyle = i % 2 ? '#ff4a0a' : '#f4f4f0';
      c.fillRect(rx, 462 - h, 46, h);
    }
  }

  return { build, displays };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = RigTE;

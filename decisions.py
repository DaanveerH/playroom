"""Deterministic measured-event analyzer for Play Room's live Visual stage.

Reads the cached 32-band, 10 Hz spectrogram from spectrum.py and derives real,
measured acoustic transitions (bass drop, bass return, energy build, breakdown).
No generative model, no guessed DJ knob history: every event is reproducible
directly from the audio spectrogram and carries explicit data provenance.
"""
from __future__ import annotations

PROVENANCE_ANALYZED = 'analyzed_track'
PROVENANCE_METADATA = 'metadata_only'


def _clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else hi if v > hi else v


def _window_mean(values: list[float], start: int, end: int) -> float:
    s = max(0, start)
    e = min(len(values), end)
    if e <= s:
        return 0.0
    return sum(values[s:e]) / (e - s)


def summarize(meta: dict | None, raw: bytes | bytearray | None) -> dict:
    """Extract coarse 1 Hz measured acoustic states and discrete transition events.

    Returns a JSON-serializable payload:
      {
        "provenance": "analyzed_track" | "metadata_only",
        "rate": 1,
        "duration": float,
        "events": [{"t": float, "kind": str, "strength": float}],
        "timeline": [{"t": int, "section": str, "bass": float, "energy": float}]
      }
    """
    if not meta or not raw:
        return {
            'provenance': PROVENANCE_METADATA,
            'rate': 0,
            'duration': 0.0,
            'events': [],
            'timeline': [],
        }

    bands = int(meta.get('bands') or 0)
    rate = float(meta.get('rate') or 10)
    cols = int(meta.get('columns') or 0)
    if bands < 6 or rate <= 0 or cols < 2 or len(raw) < cols * bands:
        return {
            'provenance': PROVENANCE_METADATA,
            'rate': 0,
            'duration': float(meta.get('duration') or 0.0),
            'events': [],
            'timeline': [],
        }

    bass_end = max(2, bands // 3)
    mid_end = max(bass_end + 1, (bands * 2) // 3)

    # Downsample to 1 Hz buckets for compact, deterministic phrase-scale detection.
    step = max(1, int(round(rate)))
    n_sec = max(1, cols // step)
    bass_s: list[float] = []
    energy_s: list[float] = []

    for sec in range(n_sec):
        c0 = sec * step
        c1 = min(cols, c0 + step)
        b_acc = 0.0
        e_acc = 0.0
        count = max(1, c1 - c0)
        for c in range(c0, c1):
            base = c * bands
            b_val = sum(raw[base:base + bass_end]) / (bass_end * 255.0)
            m_val = sum(raw[base + bass_end:base + mid_end]) / (max(1, mid_end - bass_end) * 255.0)
            h_val = sum(raw[base + mid_end:base + bands]) / (max(1, bands - mid_end) * 255.0)
            b_acc += b_val
            e_acc += 0.48 * b_val + 0.34 * m_val + 0.18 * h_val
        bass_s.append(b_acc / count)
        energy_s.append(e_acc / count)

    # Robust per-track normalization (20th to 95th percentile).
    def norm(arr: list[float]) -> list[float]:
        s = sorted(arr)
        lo = s[int(len(s) * 0.2)]
        hi = s[min(len(s) - 1, int(len(s) * 0.95))]
        span = max(0.06, hi - lo)
        return [_clamp((v - lo) / span) for v in arr]

    nb = norm(bass_s)
    ne = norm(energy_s)

    timeline: list[dict] = []
    events: list[dict] = []
    in_drop = False
    last_event_t = -8

    for t in range(n_sec):
        prev_b = _window_mean(nb, t - 4, t)
        curr_b = _window_mean(nb, t, t + 2)
        prev_e = _window_mean(ne, t - 4, t)
        curr_e = _window_mean(ne, t, t + 2)

        if curr_e < 0.26 and curr_b < 0.28:
            section = 'breakdown'
        elif curr_e - prev_e > 0.18 and curr_e > 0.45:
            section = 'build'
        elif curr_b > 0.65 and curr_e > 0.6:
            section = 'peak'
        else:
            section = 'groove'

        timeline.append({
            't': t,
            'section': section,
            'bass': round(nb[t], 3),
            'energy': round(ne[t], 3),
        })

        if t < 3 or t - last_event_t < 4:
            continue

        if not in_drop and prev_b >= 0.48 and curr_b <= prev_b * 0.52 and (prev_b - curr_b) >= 0.24:
            in_drop = True
            last_event_t = t
            events.append({'t': float(t), 'kind': 'bass_drop', 'strength': round(_clamp(prev_b - curr_b), 3)})
        elif in_drop and curr_b >= 0.52 and (curr_b - prev_b) >= 0.22:
            in_drop = False
            last_event_t = t
            events.append({'t': float(t), 'kind': 'bass_return', 'strength': round(_clamp(curr_b - prev_b), 3)})
        elif (curr_e - prev_e) >= 0.28 and curr_e >= 0.55:
            last_event_t = t
            events.append({'t': float(t), 'kind': 'energy_rise', 'strength': round(_clamp(curr_e - prev_e), 3)})

    return {
        'provenance': PROVENANCE_ANALYZED,
        'rate': 1,
        'duration': round(float(meta.get('duration') or (cols / rate)), 2),
        'events': events,
        'timeline': timeline,
    }

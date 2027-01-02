"""Lightweight beat-grid and coarse-structure analysis for Play Room.

Pure Python 3.9+ standard library only.  The input is a mono signed 16-bit
PCM sequence (typically ``array('h')``) sampled at ``rate`` Hz.

``analyze(samples, rate=11025, bins=256)`` returns a dict with:

    bpm         Estimated tempo in BPM (100..136 house range; 0.0 if no
                usable beat periodicity was found).
    offset      Beat-grid phase in seconds, 0 <= offset < one beat.  This is
                the time of the first grid beat at or after the start of the
                clip (equivalently, an early confident kick reduced modulo
                the beat period).
    confidence  Reliability in 0..1.  Low for silence, noise, weak beats and
                irregular onset patterns.
    wave        ``bins`` normalised RMS values of the full-band waveform.
    bass        ``bins`` normalised RMS values of the low-passed waveform.
    sections    Coarse internal section boundaries, as a list of
                ``{"time": seconds, "strength": 0..1}``.
    section_curve  Per-bin normalised section-change score (length ``bins``).

The beat detector uses an energy-novelty onset function at ~2.9 ms resolution,
autocorrelation for the initial tempo, then a comb-filter refinement for BPM
and phase.  Low-band onset strength anchors the kick phase when it is clear;
full-band onset strength is used as a fallback.
"""

from __future__ import annotations

import math

BPM_MIN = 100.0
BPM_MAX = 136.0

# At 11025 Hz this is 32 samples, i.e. about 2.9 ms per envelope frame.
_TARGET_HOP_SECONDS = 32.0 / 11025.0
# Onset novelty compares a block with the loudest block in this look-back.
_ONSET_LOOKBACK_SECONDS = 8.0 * _TARGET_HOP_SECONDS  # about 23 ms
_LOW_BAND_HZ = 150.0

# Tempo/phase search parameters.
_ACF_MIN_PEAK = 0.10
_REFINE_SPAN_1 = 2.0
_REFINE_STEP_1 = 0.04
_REFINE_SPAN_2 = 0.06
_REFINE_STEP_2 = 0.005
_REFINE_SPAN_3 = 0.006
_REFINE_STEP_3 = 0.001


def _clamp(value, lo, hi):
    if value < lo:
        return lo
    if value > hi:
        return hi
    return value


def _lowpass_coeffs(fc, rate):
    """Second-order Butterworth low-pass (RBJ biquad), normalised."""
    w0 = 2.0 * math.pi * fc / rate
    cw = math.cos(w0)
    sw = math.sin(w0)
    alpha = sw / (2.0 * (1.0 / math.sqrt(2.0)))
    b0 = (1.0 - cw) * 0.5
    b1 = 1.0 - cw
    b2 = b0
    a0 = 1.0 + alpha
    a1 = -2.0 * cw
    a2 = 1.0 - alpha
    return b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0


def _empty_result(bins):
    return {
        "bpm": 0.0,
        "offset": 0.0,
        "confidence": 0.0,
        "wave": [0.0] * bins,
        "bass": [0.0] * bins,
        "sections": [],
        "section_curve": [0.0] * bins,
    }


def _energy_novelty(block_energy, lookback):
    """Positive energy jump versus the loudest recent block.

    For a decaying kick this gives one sharp onset frame instead of a plateau,
    which keeps the phase estimate aligned with the attack.
    """
    count = len(block_energy)
    out = [0.0] * count
    for k in range(count):
        lo = k - lookback
        if lo < 0:
            lo = 0
        recent_max = 0.0
        for j in range(lo, k):
            value = block_energy[j]
            if value > recent_max:
                recent_max = value
        delta = block_energy[k] - recent_max
        if delta > 0.0:
            out[k] = delta
    return out


def _acf_peak(odf, hop, rate):
    """Normalised autocorrelation peak in the house-tempo lag range.

    Returns ``(lag_frames, r, peak_lag_int)`` or ``(None, 0.0, None)``.
    ``lag_frames`` is parabolically interpolated around the best integer lag.
    """
    count = len(odf)
    p_min = 60.0 * rate / (BPM_MAX * hop)
    p_max = 60.0 * rate / (BPM_MIN * hop)
    l_min = max(1, int(math.floor(p_min)) - 1)
    l_max = min(count - 2, int(math.ceil(p_max)) + 1)
    if l_max < l_min:
        return None, 0.0, None

    mean = sum(odf) / count
    z = [value - mean for value in odf]

    prefix_sum = [0.0] * (count + 1)
    prefix_sq = [0.0] * (count + 1)
    for i, value in enumerate(z):
        prefix_sum[i + 1] = prefix_sum[i] + value
        prefix_sq[i + 1] = prefix_sq[i] + value * value

    corr = {}
    for lag in range(l_min, l_max + 1):
        n = count - lag
        if n <= 1:
            continue
        sx = prefix_sum[n]
        sy = prefix_sum[count] - prefix_sum[lag]
        sxx = prefix_sq[n]
        syy = prefix_sq[count] - prefix_sq[lag]
        sxy = 0.0
        for i in range(n):
            sxy += z[i] * z[i + lag]
        cov = sxy - sx * sy / n
        vx = sxx - sx * sx / n
        vy = syy - sy * sy / n
        denom = math.sqrt(vx * vy)
        corr[lag] = cov / denom if denom > 1e-12 else 0.0

    if not corr:
        return None, 0.0, None

    best_lag = None
    best_r = -2.0
    for lag in range(l_min, l_max + 1):
        if lag not in corr or lag - 1 not in corr or lag + 1 not in corr:
            continue
        if not (p_min - 0.5 <= lag <= p_max + 0.5):
            continue
        r = corr[lag]
        if r >= corr[lag - 1] and r >= corr[lag + 1] and r > best_r:
            best_lag = lag
            best_r = r

    if best_lag is None:
        # Boundary or monotone case: fall back to the best in-range lag.
        candidates = [lag for lag in corr if p_min - 0.5 <= lag <= p_max + 0.5]
        if not candidates:
            return None, 0.0, None
        best_lag = max(candidates, key=lambda lag: corr[lag])
        return float(best_lag), corr[best_lag], best_lag

    y0 = corr[best_lag - 1]
    y1 = corr[best_lag]
    y2 = corr[best_lag + 1]
    denom = y0 - 2.0 * y1 + y2
    delta = 0.0
    if denom < -1e-15:
        delta = _clamp(0.5 * (y0 - y2) / denom, -0.5, 0.5)
    return best_lag + delta, y1, best_lag


def _comb_score(odf, period, phase):
    """Mean interpolated onset strength on a beat comb."""
    count = len(odf)
    total = 0.0
    beats = 0
    t = phase
    while t < count - 1:
        i = int(t)
        frac = t - i
        total += odf[i] * (1.0 - frac) + odf[i + 1] * frac
        beats += 1
        t += period
    return total / beats if beats else 0.0


def _phase_profile(odf, period, step):
    """Comb score for every phase in [0, period) at ``step`` frame spacing."""
    steps = max(1, int(math.ceil(period / step)))
    return [_comb_score(odf, period, s * step) for s in range(steps)]


def _profile_stats(values):
    """Return (best_index, best, median, second_best_outside_main_peak)."""
    if not values:
        return 0, 0.0, 0.0, 0.0
    best_index = max(range(len(values)), key=lambda i: values[i])
    best = values[best_index]
    ordered = sorted(values)
    median = ordered[len(ordered) // 2]
    exclusion = max(1, len(values) // 7)
    second = -1.0
    for i, value in enumerate(values):
        distance = abs(i - best_index)
        distance = min(distance, len(values) - distance)
        if distance > exclusion and value > second:
            second = value
    if second < 0.0:
        second = 0.0
    return best_index, best, median, second


def _best_phase(odf, period, step=1.0, center=None, half_span=None):
    """Best comb phase, optionally restricted around ``center``."""
    if center is None:
        steps = max(1, int(math.ceil(period / step)))
        best_score = -1.0
        best_phase = 0.0
        for s in range(steps):
            phase = s * step
            score = _comb_score(odf, period, phase)
            if score > best_score:
                best_score = score
                best_phase = phase
        return best_phase, best_score

    n = max(1, int(math.ceil(half_span / step)))
    best_score = -1.0
    best_phase = center
    for j in range(-n, n + 1):
        phase = center + j * step
        score = _comb_score(odf, period, phase)
        if score > best_score:
            best_score = score
            best_phase = phase
    return best_phase, best_score


def _refine_tempo(odf, bpm_start, hop, rate):
    """Coarse-to-fine comb search around the autocorrelation estimate."""
    best_score = -1.0
    best_bpm = _clamp(bpm_start, BPM_MIN, BPM_MAX)
    best_phase = 0.0

    # Stage 1: cover possible autocorrelation bias, integer-frame phase scan.
    n1 = int(round(2.0 * _REFINE_SPAN_1 / _REFINE_STEP_1))
    seen = set()
    for k in range(n1 + 1):
        bpm = bpm_start - _REFINE_SPAN_1 + k * _REFINE_STEP_1
        bpm = round(_clamp(bpm, BPM_MIN, BPM_MAX), 6)
        if bpm in seen:
            continue
        seen.add(bpm)
        period = 60.0 * rate / (bpm * hop)
        if period < 2.0:
            continue
        phase, score = _best_phase(odf, period, 1.0)
        if score > best_score:
            best_score = score
            best_bpm = bpm
            best_phase = phase

    # Stage 2: finer BPM grid and half-frame phase scan around the winner.
    stage2_bpm = best_bpm
    best_score = -1.0
    n2 = int(round(2.0 * _REFINE_SPAN_2 / _REFINE_STEP_2))
    seen = set()
    for k in range(n2 + 1):
        bpm = stage2_bpm - _REFINE_SPAN_2 + k * _REFINE_STEP_2
        bpm = round(_clamp(bpm, BPM_MIN, BPM_MAX), 6)
        if bpm in seen:
            continue
        seen.add(bpm)
        period = 60.0 * rate / (bpm * hop)
        phase, score = _best_phase(odf, period, 0.5)
        if score > best_score:
            best_score = score
            best_bpm = bpm
            best_phase = phase

    # Stage 3: very small BPM steps with a local phase polish.
    stage3_bpm = best_bpm
    stage3_phase = best_phase
    best_score = -1.0
    n3 = int(round(2.0 * _REFINE_SPAN_3 / _REFINE_STEP_3))
    for k in range(n3 + 1):
        bpm = stage3_bpm - _REFINE_SPAN_3 + k * _REFINE_STEP_3
        bpm = round(_clamp(bpm, BPM_MIN, BPM_MAX), 6)
        period = 60.0 * rate / (bpm * hop)
        phase, score = _best_phase(
            odf, period, 0.05, center=stage3_phase, half_span=0.6
        )
        if score > best_score:
            best_score = score
            best_bpm = bpm
            best_phase = phase

    return best_bpm, best_phase


def _smooth_bins(values, window):
    """Centred moving average of a per-bin envelope (window in bins)."""
    count = len(values)
    if window <= 1:
        return list(values)
    prefix = [0.0] * (count + 1)
    for i, value in enumerate(values):
        prefix[i + 1] = prefix[i] + value
    half = window // 2
    out = [0.0] * count
    for i in range(count):
        lo = i - half
        if lo < 0:
            lo = 0
        hi = i + half + 1
        if hi > count:
            hi = count
        out[i] = (prefix[hi] - prefix[lo]) / (hi - lo)
    return out


def _sections(wave, bass, duration, bins):
    """Fallback coarse energy-change novelty from wave/bass bins.

    Used when no beat grid is available (the main path uses beat-aligned
    energy in ``_beat_sections``).  Both envelopes are smoothed over roughly
    2 s before comparison, and a boundary is only emitted when the change is
    meaningful in absolute log-energy terms.
    """
    if bins < 6 or duration <= 0.0:
        return [], [0.0] * bins

    smooth_bins = max(1, int(round(bins * 2.0 / duration)))
    smooth_bins = min(smooth_bins, max(1, bins // 6))
    smooth_wave = _smooth_bins(wave, smooth_bins)
    smooth_bass = _smooth_bins(bass, smooth_bins)

    # About 2.5 s on either side of a candidate boundary, clamped for short
    # clips and very small bin counts.
    win = max(1, int(round(bins * 2.5 / duration)))
    max_win = max(1, (bins - 1) // 4)
    if win > max_win:
        win = max_win
    if 2 * win + 1 > bins:
        win = 1

    eps = 0.03
    log_wave = [math.log(eps + value) for value in smooth_wave]
    log_bass = [math.log(eps + value) for value in smooth_bass]
    prefix_w = [0.0] * (bins + 1)
    prefix_b = [0.0] * (bins + 1)
    for i in range(bins):
        prefix_w[i + 1] = prefix_w[i] + log_wave[i]
        prefix_b[i + 1] = prefix_b[i] + log_bass[i]

    novelty = [0.0] * bins
    for i in range(win, bins - win + 1):
        before_w = (prefix_w[i] - prefix_w[i - win]) / win
        after_w = (prefix_w[i + win] - prefix_w[i]) / win
        before_b = (prefix_b[i] - prefix_b[i - win]) / win
        after_b = (prefix_b[i + win] - prefix_b[i]) / win
        novelty[i] = abs(after_w - before_w) + 0.7 * abs(after_b - before_b)

    peak = max(novelty)
    # Normalise against a floor so tiny ripples on a steady clip stay small.
    curve = [min(1.0, value / max(peak, 0.5)) for value in novelty]
    if peak < 0.25:
        return [], curve

    min_sep = max(1, int(round(bins * 4.0 / duration)))
    candidates = sorted(
        range(win, bins - win), key=lambda i: curve[i], reverse=True
    )
    picked = []
    for i in candidates:
        if curve[i] < 0.5 or novelty[i] < 0.3:
            break
        if all(abs(i - j) >= min_sep for j in picked):
            picked.append(i)
    picked.sort()

    boundaries = [
        {
            "time": round(i * duration / bins, 3),
            "strength": round(curve[i], 3),
        }
        for i in picked
    ]
    return boundaries, curve


def _beat_sections(block_full, block_low, hop, rate, phase, period, bins, duration):
    """Coarse section boundaries from beat-aligned full/low band energy.

    Aggregating over whole beat slots removes the beat-rate ripple that would
    otherwise look like a section change on a perfectly steady pulse train.
    """
    frame_count = len(block_full)
    prefix_full = [0.0] * (frame_count + 1)
    prefix_low = [0.0] * (frame_count + 1)
    for i in range(frame_count):
        prefix_full[i + 1] = prefix_full[i] + block_full[i]
        prefix_low[i + 1] = prefix_low[i] + block_low[i]

    beat_full = []
    beat_low = []
    beat_times = []
    t = phase
    while t < frame_count - 1:
        # Floor-based, contiguous slots so a very short click lying just before
        # a rounded slot boundary is not dropped between beat slots.
        start = int(math.floor(t + 1e-9))
        end = int(math.floor(t + period + 1e-9))
        if start < 0:
            start = 0
        if end > frame_count:
            end = frame_count
        if end - start >= max(1, int(0.5 * period)):
            count = end - start
            beat_full.append((prefix_full[end] - prefix_full[start]) / count)
            beat_low.append((prefix_low[end] - prefix_low[start]) / count)
            beat_times.append(t)
        t += period

    beat_count = len(beat_full)
    if beat_count < 6:
        return [], [0.0] * bins

    max_full = max(beat_full)
    max_low = max(beat_low)
    if max_full <= 0.0 and max_low <= 0.0:
        return [], [0.0] * bins

    eps = 0.03
    log_full = [
        math.log(eps + (math.sqrt(value / max_full) if max_full > 0.0 else 0.0))
        for value in beat_full
    ]
    log_low = [
        math.log(eps + (math.sqrt(value / max_low) if max_low > 0.0 else 0.0))
        for value in beat_low
    ]

    half = min(8, max(2, beat_count // 6))
    if 2 * half + 1 > beat_count:
        half = max(1, (beat_count - 1) // 2)
    smooth = min(4, max(1, beat_count // 8))
    smooth_full = _smooth_bins(log_full, smooth)
    smooth_low = _smooth_bins(log_low, smooth)

    prefix_w = [0.0] * (beat_count + 1)
    prefix_b = [0.0] * (beat_count + 1)
    for i in range(beat_count):
        prefix_w[i + 1] = prefix_w[i] + smooth_full[i]
        prefix_b[i + 1] = prefix_b[i] + smooth_low[i]

    novelty = [0.0] * beat_count
    for i in range(half, beat_count - half + 1):
        before_w = (prefix_w[i] - prefix_w[i - half]) / half
        after_w = (prefix_w[i + half] - prefix_w[i]) / half
        before_b = (prefix_b[i] - prefix_b[i - half]) / half
        after_b = (prefix_b[i + half] - prefix_b[i]) / half
        novelty[i] = abs(after_w - before_w) + 0.7 * abs(after_b - before_b)

    peak = max(novelty)
    beat_curve = [min(1.0, value / max(peak, 0.5)) for value in novelty]

    # Map the beat-rate novelty onto the requested output bins.
    phase_seconds = phase * hop / rate
    beat_seconds = period * hop / rate
    curve = [0.0] * bins
    for b in range(bins):
        bin_time = (b + 0.5) * duration / bins
        idx = int(math.floor((bin_time - phase_seconds) / beat_seconds))
        if 0 <= idx < beat_count:
            curve[b] = beat_curve[idx]

    if peak < 0.25:
        return [], curve

    min_sep = max(4, min(10, beat_count // 5))
    candidates = sorted(
        range(half, beat_count - half), key=lambda i: beat_curve[i], reverse=True
    )
    picked = []
    for i in candidates:
        if beat_curve[i] < 0.5 or novelty[i] < 0.3:
            break
        if all(abs(i - j) >= min_sep for j in picked):
            picked.append(i)
    picked.sort()

    boundaries = [
        {
            "time": round(beat_times[i] * hop / rate, 3),
            "strength": round(beat_curve[i], 3),
        }
        for i in picked
    ]
    return boundaries, curve


def analyze(samples, rate=11025, bins=256):
    """Analyse mono PCM samples and return beat grid, bands and sections.

    Parameters
    ----------
    samples : sequence of numbers
        Mono signed PCM samples, normally ``array('h')``.  Values are treated
        as 16-bit full scale for the confidence level gate.
    rate : int or float
        Sample rate in Hz (default 11025).
    bins : int
        Number of waveform/bass/section bins (default 256).
    """
    rate = float(rate)
    bins = int(bins)
    if rate <= 0.0:
        raise ValueError("rate must be positive")
    if bins <= 0:
        raise ValueError("bins must be positive")

    total_samples = len(samples)
    if total_samples == 0:
        return _empty_result(bins)

    hop = max(1, int(round(rate * _TARGET_HOP_SECONDS)))
    lookback = max(2, int(round(_ONSET_LOOKBACK_SECONDS * rate / hop)))
    low_hz = min(_LOW_BAND_HZ, rate * 0.45)
    b0, b1, b2, a1, a2 = _lowpass_coeffs(low_hz, rate)

    wave_energy = [0.0] * bins
    bass_energy = [0.0] * bins
    block_count = (total_samples + hop - 1) // hop
    block_full = [0.0] * block_count
    block_low = [0.0] * block_count

    # Single pass: low-pass filter, block energies and per-bin band energies.
    s1 = 0.0
    s2 = 0.0
    blk = 0
    in_block = 0
    peak_abs = 0.0
    for i in range(total_samples):
        x = samples[i]
        ax = -x if x < 0 else x
        if ax > peak_abs:
            peak_abs = ax
        y = b0 * x + s1
        s1 = b1 * x - a1 * y + s2
        s2 = b2 * x - a2 * y
        xx = x * x
        yy = y * y
        b = (i * bins) // total_samples
        wave_energy[b] += xx
        bass_energy[b] += yy
        block_full[blk] += xx
        block_low[blk] += yy
        in_block += 1
        if in_block == hop:
            in_block = 0
            blk += 1

    # Normalised RMS envelopes (0..1 within each list).
    wave = [0.0] * bins
    bass = [0.0] * bins
    for b in range(bins):
        start = (b * total_samples) // bins
        end = ((b + 1) * total_samples) // bins
        count = end - start
        if count > 0:
            wave[b] = math.sqrt(wave_energy[b] / count)
            bass[b] = math.sqrt(bass_energy[b] / count)
    max_wave = max(wave)
    max_bass = max(bass)
    if max_wave > 0.0:
        inv = 1.0 / max_wave
        wave = [value * inv for value in wave]
    if max_bass > 0.0:
        inv = 1.0 / max_bass
        bass = [value * inv for value in bass]

    duration = total_samples / rate
    # Fallback time-based sections are replaced by beat-aligned sections once
    # a tempo/phase grid is available below.
    sections, section_curve = _sections(wave, bass, duration, bins)

    # Onset functions: sharp positive energy jumps in full band and low band.
    odf_full = _energy_novelty(block_full, lookback)
    odf_low = _energy_novelty(block_low, lookback)
    frame_count = len(odf_full)
    mean_full = sum(odf_full) / frame_count
    mean_low = sum(odf_low) / frame_count

    if mean_full <= 1e-12 and mean_low <= 1e-12:
        result = _empty_result(bins)
        result["wave"] = wave
        result["bass"] = bass
        result["sections"] = sections
        result["section_curve"] = section_curve
        return result

    # Normalise each band's onset function before combining, with a floor so a
    # nearly absent band cannot amplify numerical noise.
    scale_full = max(mean_full, 0.03 * mean_low, 1e-12)
    scale_low = max(mean_low, 0.03 * mean_full, 1e-12)
    odf_mix = [
        0.65 * (low / scale_low) + 0.35 * (full / scale_full)
        for low, full in zip(odf_low, odf_full)
    ]

    lag, r_peak, _ = _acf_peak(odf_mix, hop, rate)
    if lag is None or r_peak < _ACF_MIN_PEAK:
        result = _empty_result(bins)
        result["wave"] = wave
        result["bass"] = bass
        result["sections"] = sections
        result["section_curve"] = section_curve
        return result

    bpm_acf = 60.0 * rate / (lag * hop)
    bpm, phase = _refine_tempo(odf_mix, bpm_acf, hop, rate)
    bpm = _clamp(bpm, BPM_MIN, BPM_MAX)
    period = 60.0 * rate / (bpm * hop)

    # Decide which band anchors the kick phase.
    profile_low = _phase_profile(odf_low, period, 0.5)
    profile_mix = _phase_profile(odf_mix, period, 0.5)
    low_index, low_best, low_median, low_second = _profile_stats(profile_low)
    mix_index, mix_best, mix_median, mix_second = _profile_stats(profile_mix)

    low_second_ratio = (low_second / low_best) if low_best > 0.0 else 1.0
    mix_second_ratio = (mix_second / mix_best) if mix_best > 0.0 else 1.0
    if low_best > 0.0 and low_second_ratio < 0.65:
        anchor = odf_low
        coarse_phase = low_index * 0.5
        second_ratio = low_second_ratio
    else:
        anchor = odf_mix
        coarse_phase = mix_index * 0.5
        second_ratio = mix_second_ratio

    phase, _ = _best_phase(anchor, period, 0.05, center=coarse_phase, half_span=0.6)
    phase = phase % period
    offset = phase * hop / rate
    beat_seconds = 60.0 / bpm
    if offset >= beat_seconds - 1e-9:
        offset = 0.0

    sections, section_curve = _beat_sections(
        block_full, block_low, hop, rate, phase, period, bins, duration
    )

    # Beat coverage from low-band onset strength at the final grid.
    beat_strengths = []
    t = phase
    while t < frame_count - 1:
        i = int(t)
        frac = t - i
        beat_strengths.append(odf_low[i] * (1.0 - frac) + odf_low[i + 1] * frac)
        t += period
    beats_available = len(beat_strengths)
    if beats_available and max(beat_strengths) > 0.0:
        threshold = 0.15 * max(beat_strengths)
        coverage = sum(1 for v in beat_strengths if v > threshold) / beats_available
    else:
        coverage = 0.0

    # Reliability: ACF periodicity, phase clarity, beat coverage, enough beats
    # and a soft absolute-level gate so very weak beats/silence score low.
    periodicity = _clamp((r_peak - 0.12) / 0.72, 0.0, 1.0)
    clarity = _clamp(1.0 - 0.7 * second_ratio, 0.0, 1.0)
    coverage_factor = 0.6 + 0.4 * coverage
    beats_factor = _clamp((beats_available - 1.5) / 2.5, 0.0, 1.0)
    energy_factor = (
        min(1.0, (peak_abs / 4000.0) ** 0.8) if peak_abs > 0.0 else 0.0
    )
    confidence = (
        periodicity * clarity * coverage_factor * beats_factor * energy_factor
    )
    confidence = _clamp(confidence, 0.0, 1.0)

    bpm_out = round(float(bpm), 3)
    beat_out = 60.0 / bpm_out
    offset_out = round(float(offset), 4)
    # Rounding must never push a near-end offset onto or past the beat.
    if offset_out < 0.0 or offset_out >= beat_out - 1e-9:
        offset_out = 0.0

    return {
        "bpm": bpm_out,
        "offset": offset_out,
        "confidence": round(float(confidence), 3),
        "wave": wave,
        "bass": bass,
        "sections": sections,
        "section_curve": section_curve,
    }



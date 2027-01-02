"""Tests for beatgrid.py using only generated, non-musical test signals.

Run with:  python3 test_beatgrid.py
"""

import array
import math
import os
import random
import sys
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import beatgrid


def _pcm(values):
    return array.array(
        "h", [max(-32768, min(32767, int(round(v)))) for v in values]
    )


def _add_kick(buf, start, rate, amp, freq=58.0, decay=0.045, click=0.35):
    n = len(buf)
    length = int(0.18 * rate)
    for j in range(length):
        idx = start + j
        if idx >= n:
            break
        t = j / rate
        buf[idx] += amp * (
            math.exp(-t / decay) * math.sin(2.0 * math.pi * freq * t)
            + click * math.exp(-t / 0.003) * math.sin(2.0 * math.pi * 1800.0 * t)
        )


def _add_hat(buf, start, rate, amp, freq=7000.0, decay=0.012):
    n = len(buf)
    length = int(0.04 * rate)
    for j in range(length):
        idx = start + j
        if idx >= n:
            break
        t = j / rate
        buf[idx] += amp * math.exp(-t / decay) * math.sin(2.0 * math.pi * freq * t)


def _add_bass(buf, start, rate, amp, freq=82.0, decay=0.12):
    n = len(buf)
    length = int(0.24 * rate)
    for j in range(length):
        idx = start + j
        if idx >= n:
            break
        t = j / rate
        env = min(1.0, t / 0.005) * math.exp(-t / decay)
        buf[idx] += amp * env * math.sin(2.0 * math.pi * freq * t)


def _add_snare(buf, start, rate, amp, rng):
    n = len(buf)
    length = int(0.12 * rate)
    for j in range(length):
        idx = start + j
        if idx >= n:
            break
        t = j / rate
        buf[idx] += amp * (
            math.exp(-t / 0.04) * rng.gauss(0.0, 1.0)
            + 0.55 * math.exp(-t / 0.03) * math.sin(2.0 * math.pi * 190.0 * t)
        )


def kick_track(
    bpm,
    offset,
    duration,
    rate=11025,
    kick_amp=18000.0,
    hat_amp=0.0,
    bass_off_amp=0.0,
    snare_amp=0.0,
    noise=0.0,
    amp_jitter=0.0,
    lead_silence=0.0,
    seed=1,
):
    """Kick every beat, optional offbeat hats/bass, backbeat snare and noise."""
    rng = random.Random(seed)
    n = int(round(duration * rate))
    buf = [0.0] * n
    period = 60.0 / bpm
    t = lead_silence + offset
    beat_index = 0
    while t < duration:
        start = int(round(t * rate))
        amp = kick_amp * (1.0 - amp_jitter * rng.random())
        _add_kick(buf, start, rate, amp)
        if hat_amp:
            _add_hat(buf, int(round((t + period / 2.0) * rate)), rate, hat_amp)
        if bass_off_amp:
            _add_bass(
                buf, int(round((t + period / 2.0) * rate)), rate, bass_off_amp
            )
        if snare_amp and beat_index % 2 == 1:
            _add_snare(buf, start, rate, snare_amp, rng)
        t += period
        beat_index += 1
    if noise:
        for i in range(n):
            buf[i] += rng.gauss(0.0, noise)
    return _pcm(buf)


def pulse_track(bpm, offset, duration, kind="impulse", rate=11025, amp=20000.0):
    """Simple non-kick pulse trains: impulse, broadband burst or HF pip."""
    rng = random.Random(7)
    n = int(round(duration * rate))
    buf = [0.0] * n
    period = 60.0 / bpm
    t = offset
    while t < duration:
        start = int(round(t * rate))
        if kind == "impulse":
            for j in range(3):
                idx = start + j
                if idx < n:
                    buf[idx] += amp * (1.0 - 0.3 * j)
        elif kind == "noiseburst":
            length = int(0.03 * rate)
            for j in range(length):
                idx = start + j
                if idx < n:
                    buf[idx] += amp * 0.75 * math.exp(-j / (0.01 * rate)) * rng.gauss(0.0, 1.0)
        elif kind == "hfpip":
            length = int(0.04 * rate)
            for j in range(length):
                idx = start + j
                if idx < n:
                    tt = j / rate
                    buf[idx] += amp * 0.8 * math.exp(-tt / 0.01) * math.sin(2.0 * math.pi * 3000.0 * tt)
        else:
            raise ValueError(kind)
        t += period
    return _pcm(buf)


def section_track(duration=30.0, boundary=12.0, bpm=120.0, offset=0.2, rate=11025):
    """Quiet kick-only intro followed by a louder, fuller section."""
    rng = random.Random(11)
    n = int(round(duration * rate))
    buf = [0.0] * n
    period = 60.0 / bpm
    t = offset
    while t < duration:
        start = int(round(t * rate))
        if t < boundary:
            _add_kick(buf, start, rate, 6500.0)
        else:
            _add_kick(buf, start, rate, 20000.0)
            _add_hat(buf, int(round((t + period / 2.0) * rate)), rate, 17000.0)
            _add_bass(buf, int(round((t + period / 2.0) * rate)), rate, 14000.0)
            _add_snare(buf, start, rate, 5000.0, rng)
        t += period
    return _pcm(buf)


def circular_offset_error(estimated, actual, period):
    diff = (estimated - actual) % period
    if diff > period / 2.0:
        diff -= period
    return abs(diff)


class TestBeatGrid(unittest.TestCase):
    def assert_valid_envelopes(self, result, bins):
        for key in ("wave", "bass"):
            values = result[key]
            self.assertEqual(len(values), bins, key)
            self.assertTrue(all(isinstance(v, float) for v in values), key)
            self.assertGreaterEqual(min(values), 0.0, key)
            self.assertLessEqual(max(values), 1.0 + 1e-12, key)
        self.assertGreater(max(result["wave"]), 0.99)
        self.assertGreater(max(result["bass"]), 0.99)
        self.assertEqual(len(result["section_curve"]), bins)

    def test_empty_and_silence(self):
        for samples in (array.array("h"), array.array("h", [0] * 11025 * 3)):
            result = beatgrid.analyze(samples)
            self.assertEqual(result["bpm"], 0.0)
            self.assertEqual(result["offset"], 0.0)
            self.assertEqual(result["confidence"], 0.0)
            self.assertEqual(len(result["wave"]), 256)
            self.assertEqual(len(result["bass"]), 256)
            self.assertEqual(result["sections"], [])
            self.assertTrue(all(v == 0.0 for v in result["wave"]))
            self.assertTrue(all(v == 0.0 for v in result["bass"]))

    def test_bins_and_list_input(self):
        samples = kick_track(120.0, 0.1, 4.0, kick_amp=16000.0)
        result = beatgrid.analyze(list(samples), bins=64)
        self.assertEqual(len(result["wave"]), 64)
        self.assertEqual(len(result["bass"]), 64)
        self.assertEqual(len(result["section_curve"]), 64)
        self.assertAlmostEqual(result["bpm"], 120.0, delta=0.2)
        self.assertGreater(result["confidence"], 0.7)
        with self.assertRaises(ValueError):
            beatgrid.analyze(samples, bins=0)
        with self.assertRaises(ValueError):
            beatgrid.analyze(samples, rate=0)

    def test_tempo_and_offset_range(self):
        cases = [
            (100.0, 0.0),
            (100.0, 0.27),
            (110.0, 0.11),
            (120.0, 0.0),
            (120.0, 0.2),
            (120.0, 0.47),
            (123.5, 0.137),
            (123.5, 0.4),
            (128.0, 0.08),
            (136.0, 0.05),
            (136.0, 0.31),
        ]
        for bpm, offset in cases:
            with self.subTest(bpm=bpm, offset=offset):
                samples = kick_track(bpm, offset, 10.0)
                result = beatgrid.analyze(samples)
                self.assertAlmostEqual(result["bpm"], bpm, delta=0.3)
                beat = 60.0 / bpm
                self.assertGreaterEqual(result["offset"], 0.0)
                self.assertLess(result["offset"], beat)
                self.assertLess(
                    circular_offset_error(result["offset"], offset, beat),
                    0.02,
                    (result["offset"], offset),
                )
                self.assertGreater(result["confidence"], 0.75)
                self.assertLessEqual(result["confidence"], 1.0)
                self.assert_valid_envelopes(result, 256)

    def test_specific_house_tempos(self):
        for bpm in (120.0, 123.5):
            with self.subTest(bpm=bpm):
                samples = kick_track(bpm, 0.173, 20.0, hat_amp=12000.0)
                result = beatgrid.analyze(samples)
                self.assertAlmostEqual(result["bpm"], bpm, delta=0.15)
                self.assertLess(
                    circular_offset_error(
                        result["offset"], 0.173, 60.0 / bpm
                    ),
                    0.02,
                )
                self.assertGreater(result["confidence"], 0.75)

    def test_long_clip_60s(self):
        for bpm, offset in ((120.0, 0.25), (123.5, 0.137)):
            with self.subTest(bpm=bpm):
                samples = kick_track(bpm, offset, 60.0)
                started = time.time()
                result = beatgrid.analyze(samples)
                elapsed = time.time() - started
                self.assertAlmostEqual(result["bpm"], bpm, delta=0.1)
                self.assertLess(
                    circular_offset_error(
                        result["offset"], offset, 60.0 / bpm
                    ),
                    0.015,
                )
                self.assertGreater(result["confidence"], 0.85)
                self.assertLess(elapsed, 4.0, "analysis should stay lightweight")

    def test_leading_silence(self):
        samples = kick_track(120.0, 0.2, 14.0, lead_silence=2.5)
        result = beatgrid.analyze(samples)
        self.assertAlmostEqual(result["bpm"], 120.0, delta=0.25)
        self.assertLess(
            circular_offset_error(result["offset"], 0.2, 0.5), 0.02
        )
        self.assertGreater(result["confidence"], 0.7)

    def test_offbeat_hats_and_backbeat_snare_keep_kick_phase(self):
        samples = kick_track(
            120.0,
            0.23,
            12.0,
            kick_amp=15000.0,
            hat_amp=26000.0,
            bass_off_amp=9000.0,
            snare_amp=9000.0,
        )
        result = beatgrid.analyze(samples)
        self.assertAlmostEqual(result["bpm"], 120.0, delta=0.25)
        # Must follow the kick, not the louder offbeat hat.
        self.assertLess(
            circular_offset_error(result["offset"], 0.23, 0.5), 0.025
        )
        self.assertGreater(result["confidence"], 0.65)

    def test_varying_kick_strengths(self):
        samples = kick_track(123.5, 0.31, 12.0, amp_jitter=0.65)
        result = beatgrid.analyze(samples)
        self.assertAlmostEqual(result["bpm"], 123.5, delta=0.3)
        self.assertLess(
            circular_offset_error(result["offset"], 0.31, 60.0 / 123.5),
            0.025,
        )
        self.assertGreater(result["confidence"], 0.6)

    def test_other_nonmusical_pulse_timbres(self):
        for kind, minimum in (
            ("impulse", 0.55),
            ("noiseburst", 0.45),
            ("hfpip", 0.55),
        ):
            with self.subTest(kind=kind):
                samples = pulse_track(120.0, 0.2, 10.0, kind=kind)
                result = beatgrid.analyze(samples)
                self.assertAlmostEqual(result["bpm"], 120.0, delta=0.35)
                self.assertLess(
                    circular_offset_error(result["offset"], 0.2, 0.5), 0.03
                )
                self.assertGreater(result["confidence"], minimum)

    def test_weak_beats_have_low_confidence(self):
        for amp in (60.0, 150.0, 300.0):
            with self.subTest(amp=amp):
                samples = kick_track(120.0, 0.2, 10.0, kick_amp=amp)
                result = beatgrid.analyze(samples)
                self.assertLess(result["confidence"], 0.3)
                self.assertAlmostEqual(result["bpm"], 120.0, delta=0.4)

        buried = kick_track(120.0, 0.2, 10.0, kick_amp=700.0, noise=2200.0, seed=5)
        result = beatgrid.analyze(buried)
        self.assertLess(result["confidence"], 0.35)

    def test_noise_and_nonperiodic_signals_have_low_confidence(self):
        rate = 11025
        rng = random.Random(3)
        n = rate * 8

        noise = _pcm([rng.gauss(0.0, 4000.0) for _ in range(n)])
        sine = _pcm(
            [12000.0 * math.sin(2.0 * math.pi * 440.0 * i / rate) for i in range(n)]
        )
        poisson_buf = [0.0] * n
        for _ in range(60):
            start = rng.randrange(0, n - 300)
            freq = rng.uniform(40.0, 3000.0)
            amp = rng.uniform(5000.0, 20000.0)
            for j in range(220):
                t = j / rate
                poisson_buf[start + j] += (
                    amp * math.exp(-t / 0.02) * math.sin(2.0 * math.pi * freq * t)
                )
        poisson = _pcm(poisson_buf)

        grid_buf = [0.0] * n
        for q in range(int(8.0 * 8)):
            if rng.random() < 0.5:
                start = int(round((0.2 + q * 0.25) * rate))
                _add_kick(grid_buf, start, rate, rng.uniform(8000.0, 20000.0))
        random_grid = _pcm(grid_buf)

        for name, samples, limit in (
            ("noise", noise, 0.15),
            ("sine", sine, 0.1),
            ("poisson", poisson, 0.2),
            ("random_grid", random_grid, 0.25),
        ):
            with self.subTest(name=name):
                result = beatgrid.analyze(samples)
                self.assertLess(result["confidence"], limit)
                if result["bpm"] != 0.0:
                    self.assertGreaterEqual(result["bpm"], 100.0)
                    self.assertLessEqual(result["bpm"], 136.0)
                    self.assertLess(
                        result["offset"], 60.0 / result["bpm"] + 1e-9
                    )

    def test_coarse_section_boundary(self):
        samples = section_track(duration=30.0, boundary=12.0)
        result = beatgrid.analyze(samples)
        self.assertAlmostEqual(result["bpm"], 120.0, delta=0.3)
        self.assertGreater(result["confidence"], 0.6)
        self.assertTrue(result["sections"], "expected a section boundary")
        times = [item["time"] for item in result["sections"]]
        nearest = min(times, key=lambda t: abs(t - 12.0))
        self.assertLess(abs(nearest - 12.0), 2.0, times)
        for item in result["sections"]:
            self.assertGreaterEqual(item["strength"], 0.35)
            self.assertLessEqual(item["strength"], 1.0)
        self.assertAlmostEqual(max(result["section_curve"]), 1.0, places=6)

        # A stationary kick-only clip should not produce strong boundaries.
        steady = kick_track(120.0, 0.2, 20.0)
        steady_result = beatgrid.analyze(steady)
        strong = [s for s in steady_result["sections"] if s["strength"] > 0.6]
        self.assertEqual(strong, [])

    def test_other_sample_rate(self):
        samples = kick_track(120.0, 0.15, 8.0, rate=8000, kick_amp=16000.0)
        result = beatgrid.analyze(samples, rate=8000)
        self.assertAlmostEqual(result["bpm"], 120.0, delta=0.3)
        self.assertLess(
            circular_offset_error(result["offset"], 0.15, 0.5), 0.025
        )
        self.assertGreater(result["confidence"], 0.7)


if __name__ == "__main__":
    unittest.main(verbosity=2)

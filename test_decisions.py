"""Tests for deterministic measured-event analysis (decisions.py)."""
import unittest
import decisions


def make_spectrogram(sections, rate=10, bands=32):
    """Build synthetic column-major grey bytes from (seconds, bass, mid, high) tuples."""
    cols = bytearray()
    total_cols = 0
    b_end = bands // 3
    m_end = (bands * 2) // 3
    for secs, bass, mid, high in sections:
        n = int(secs * rate)
        total_cols += n
        row = bytes(
            [int(bass * 255)] * b_end
            + [int(mid * 255)] * (m_end - b_end)
            + [int(high * 255)] * (bands - m_end)
        )
        cols.extend(row * n)
    meta = {'rate': rate, 'bands': bands, 'columns': total_cols, 'duration': total_cols / rate}
    return meta, bytes(cols)


class DecisionsTest(unittest.TestCase):
    def test_metadata_only_when_no_spectrum(self):
        out = decisions.summarize(None, None)
        self.assertEqual(out['provenance'], decisions.PROVENANCE_METADATA)
        self.assertEqual(out['events'], [])
        self.assertEqual(out['timeline'], [])

    def test_detects_bass_drop_and_return_deterministically(self):
        meta, raw = make_spectrogram([
            (8, 0.85, 0.55, 0.45),   # full groove
            (8, 0.10, 0.48, 0.52),   # bass drop
            (8, 0.90, 0.62, 0.55),   # bass return
        ])
        first = decisions.summarize(meta, raw)
        second = decisions.summarize(meta, raw)
        self.assertEqual(first, second)
        self.assertEqual(first['provenance'], decisions.PROVENANCE_ANALYZED)
        kinds = [e['kind'] for e in first['events']]
        self.assertIn('bass_drop', kinds)
        self.assertIn('bass_return', kinds)
        drop_t = next(e['t'] for e in first['events'] if e['kind'] == 'bass_drop')
        ret_t = next(e['t'] for e in first['events'] if e['kind'] == 'bass_return')
        self.assertTrue(6 <= drop_t <= 10, f'unexpected drop_t {drop_t}')
        self.assertTrue(14 <= ret_t <= 18, f'unexpected ret_t {ret_t}')

    def test_detects_breakdown_and_energy_rise(self):
        meta, raw = make_spectrogram([
            (6, 0.12, 0.12, 0.12),   # quiet breakdown
            (6, 0.85, 0.82, 0.78),   # sudden energy rise
        ])
        out = decisions.summarize(meta, raw)
        self.assertEqual(out['timeline'][2]['section'], 'breakdown')
        kinds = [e['kind'] for e in out['events']]
        self.assertIn('energy_rise', kinds)


if __name__ == '__main__':
    unittest.main()

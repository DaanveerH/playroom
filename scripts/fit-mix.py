#!/usr/bin/env python3
"""Fit a small tempo model from explicitly labelled, local Play Room sets.

A label maps to a list of library IDs, e.g. {"km":["…"], "me":["…"]}.
The model sees only the time of a sample within a set and a style tag.
Keep labels and output outside the checkout. Use --list to see library IDs.
"""
import argparse
import array
import concurrent.futures
import json
import math
from pathlib import Path
import statistics
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import library
from media import STORE

STYLES = ('km', 'adam', 'me', 'rampa')
WINDOWS = 12
SECONDS = 32


def resolve_labels(labels, by_id):
    """Accept whole sets and disjoint credited slots in a shared broadcast."""
    if not isinstance(labels, dict) or not labels or set(labels)-set(STYLES) or any(
            not isinstance(group, list) for group in labels.values()):
        raise ValueError('Use a map of km, adam, me or rampa to lists of library IDs or timed slots.')
    seen, result = {}, {}
    for name, group in labels.items():
        result[name] = []
        for item in group:
            key, start, end = item, 0, None
            if isinstance(item, dict):
                if set(item) != {'id', 'start', 'end'}:
                    raise ValueError('Each slot needs an id, start and end in seconds.')
                key, start, end = (item[field] for field in ('id', 'start', 'end'))
                if (any(type(v) not in (int, float) or not 0 <= v < math.inf
                        for v in (start, end)) or end-start < 600):
                    raise ValueError('Label a slot of at least ten minutes with finite times.')
            if not isinstance(key, str) or key not in by_id:
                raise ValueError('Check for missing or invalid library IDs.')
            # Only one slot per recording may enter a given holdout group.
            stop = end if end is not None else math.inf
            for other, low, high in seen.setdefault(key, []):
                if name == other or (low < stop and high > start):
                    raise ValueError('Duplicate recording or overlapping performance labels.')
            seen[key].append((name, start, stop))
            result[name].append((by_id[key], start, end))
    if not seen:
        raise ValueError('Label at least one performance.')
    return result


def measure(row, start=0, end=None):
    import beatgrid
    path = row['path']
    duration = float(subprocess.check_output([
        library.FFPROBE, '-v', 'error', '-protocol_whitelist', 'file', '-show_entries', 'format=duration',
        '-of', 'csv=p=0', path], timeout=15))
    if duration < 600 or not math.isfinite(duration):
        raise ValueError('Label full sets of at least ten minutes.')
    if end is not None:
        if end > duration or start < 0 or end-start < 600:
            raise ValueError('The labelled slot falls outside the source or is too short.')
        duration = end-start
    result = []
    for i in range(WINDOWS):
        x = (i + .5) / WINDOWS
        samples = array.array('h', subprocess.check_output([
            library.FFMPEG, '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file', '-ss', str(start+duration*x-SECONDS/2),
            '-i', path, '-t', str(SECONDS), '-map', '0:a:0', '-vn', '-ar', '11025',
            '-ac', '1', '-f', 's16le', '-'], timeout=30))
        if sys.byteorder != 'little':
            samples.byteswap()
        if len(samples) >= 11025 * (SECONDS-1):
            a = beatgrid.analyze(samples)
            if a['confidence'] >= .14 and 102 < a['bpm'] < 135:
                result.append((x, a['bpm']))
    if len(result) < 4:
        return []
    # One-off half/double-subdivision detections should have little influence.
    center = statistics.median(y for _, y in result)
    return [(x, y) for x, y in result if abs(y-center) <= 8]


def regress(sets):
    # A small ridge regression with equal weight per show. Regress around
    # mid-set, shrinking the slope toward zero when few shows survive.
    values = [(x-.5, y, 1/len(show)) for show in sets for x, y in show]
    sx = sum(x*w for x, y, w in values)
    sy = sum(y*w for x, y, w in values)
    xx = sum(x*x*w for x, y, w in values) + .14
    xy = sum(x*y*w for x, y, w in values)
    slope = (xy - sx*sy/len(sets)) / (xx - sx*sx/len(sets))
    return (sy-slope*sx)/len(sets), slope


def fit(sets):
    sets = [s for s in sets if len(s) >= 4]
    if len(sets) < 3:
        return None
    center, slope = regress(sets)
    errors, flat = [], []
    for i, held in enumerate(sets):
        avg, rate = regress(sets[:i]+sets[i+1:])
        errors.append(statistics.mean(abs(y-avg-rate*(x-.5)) for x, y in held))
        flat.append(statistics.mean(abs(y-avg) for _, y in held))
    return dict(sets=len(sets), windows=sum(map(len, sets)), bpm=round(center, 2),
                slope=round(slope, 2), mae=round(statistics.mean(errors), 2),
                flatMae=round(statistics.mean(flat), 2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--list', action='store_true')
    parser.add_argument('--labels', type=Path)
    parser.add_argument('--output', type=Path, default=STORE/'Mix'/'profiles.json')
    args = parser.parse_args()
    rows = library.scan(json.loads((STORE/'settings.json').read_text())['roots'])
    by_id = {r['id']:r for r in rows}
    if args.list:
        for r in rows:
            print(r['id'], r['title'])
        return
    if not args.labels:
        parser.error('Supply --labels with a private JSON file or use --list.')
    labels = json.loads(args.labels.read_text())
    try:
        groups = resolve_labels(labels, by_id)
    except ValueError as error:
        parser.error(str(error))
    library.need_ffmpeg()
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        jobs = {name: [pool.submit(measure, *slot) for slot in group]
                for name, group in groups.items()}
        profiles = {}
        for name, group in jobs.items():
            try:
                profile = fit([job.result() for job in group])
            except ValueError as error:
                parser.error(str(error))
            print(name, profile or 'Not enough reliable shows. Using the preset.', flush=True)
            if profile:
                profiles[name] = profile
    if not profiles:
        parser.error('No profiles have three usable sets. Existing profiles left alone.')
    args.output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = args.output.with_suffix('.tmp')
    tmp.write_text(json.dumps(profiles, indent=2) + '\n')
    tmp.chmod(0o600)
    tmp.replace(args.output)


if __name__ == '__main__':
    main()

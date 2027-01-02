"""Local sources for the Mix view. The browser names library IDs, never files.

The native engine opens only the hashed PCM copies in this private directory.
The existing Sonos server is not involved. Playlist metadata never enters the
analysis path, which accepts only indexed local recordings or the demo reels.
"""
import array
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import wave

import beatgrid
import library
from media import STORE
import spotify

MIX = STORE / 'Mix'
CACHE = STORE / 'mix-audio'
DEMO = {'umber': 'Umber', 'salt-air': 'Salt Air', 'night-ferry': 'Night Ferry'}
LOCK = threading.Lock()
RATE = 44100
SAMPLE = 54
MAX_TRACK = 600


def read(path, fallback):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return fallback


def demo():
    return [{'id':'demo-'+key, 'title':name, 'folder':'Originals',
             'path':str(MIX/'Originals'/(key+'.wav'))}
            for key, name in DEMO.items() if (MIX/'Originals'/(key+'.wav')).is_file()]


def catalogue(rows):
    def item(row):
        return {k:row.get(k,'') for k in ('id','title','folder')}
    by_id = {r['id']:r for r in rows}
    cue_list = []
    saved = read(MIX/'cues.json', [])
    for cue in saved if isinstance(saved, list) else []:
        if (not isinstance(cue,dict) or not isinstance(cue.get('id'), str)
                or cue['id'] not in by_id):
            continue
        start = cue.get('start')
        if type(start) is int and 0 <= start < 86400:
            cue_list.append({**item(by_id[cue['id']]), 'start':start})
    # Return only the public training statistics, never labels or filenames.
    trained = read(MIX/'profiles.json', {})
    profiles = {}
    for name in ('km', 'adam', 'me', 'rampa'):
        p = trained.get(name) if isinstance(trained, dict) else None
        fields = ('bpm', 'sets', 'windows', 'flatMae')
        if isinstance(p, dict) and all(type(p.get(k)) in (int,float) and
                                      math.isfinite(p[k]) for k in fields):
            profiles[name] = {k:p[k] for k in fields}
    return {'tracks':[item(r) for r in rows[:5000]], 'demo':[item(r) for r in demo()],
            'cues':cue_list[:12], 'profiles':profiles}


def playlist(client, uri):
    """Ordered names to look up manually or match against local filenames."""
    if uri != spotify.LIKED and spotify.parse_uri(uri)[0] != 'playlist':
        raise ValueError('Choose a Spotify playlist.')
    info = client.ask('/context/tracks', {'uri':uri})
    items = []
    for entry in (info.get('tracks') or [])[:500]:
        song = entry.get('track') or {}
        if not song.get('name'):
            continue
        items.append({'title':song['name'], 'artists':song.get('artist_names') or [],
                      'uri':entry.get('uri') or ''})
    return {'items':items, 'ready':bool(info.get('ready')), 'length':info.get('length',len(items)),
            'cached':info.get('cached',len(items))}


def run(cmd, seconds=30):
    try:
        return subprocess.check_output(cmd, timeout=seconds, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        raise ValueError('Could not read this local recording. Try a different file.') from None


def duration(path):
    value = run([library.FFPROBE,'-v','error','-protocol_whitelist','file','-show_entries','format=duration',
                 '-of','csv=p=0',str(path)],15)
    try:
        length = float(value)
    except ValueError:
        length = 0
    if not math.isfinite(length) or length < 12:
        raise ValueError('Choose a recording at least 12 seconds long.')
    return length


def envelope(path, bins=1800):
    """Peaks and RMS in chronological bins, bounded even on full-length songs."""
    out = []
    with wave.open(str(path),'rb') as stream:
        frames = stream.getnframes()
        jump = max(1, round(frames/bins))
        while True:
            s = array.array('h',stream.readframes(jump))
            if not s:
                break
            if sys.byteorder != 'little':
                s.byteswap()
            # Decimate only for metering. Never modify the audio sent to the decks.
            window = s[::max(2, (len(s)//180//2)*2)]
            power = math.sqrt(sum(v*v for v in window)/len(window))
            out.append(.6*power + .4*max(abs(v) for v in window))
    scale = max(1, sorted(out)[int(len(out)*.99)]) if out else 1
    return [min(1, round(v/scale,3)) for v in out], frames/RATE


def colours(path):
    """Summarize the opening and closing bars. Never send PCM through the API.

    Compare relative pitch-class energy across three octaves. Brief Hann
    windows and downsampling bound the work even for a ten-minute recording.
    The standalone player uses the same windows in mixaudio.js.
    """
    n = 4096
    window = [.5 - .5*math.cos(2*math.pi*i/(n-1)) for i in range(n)]
    alpha = 1 - math.exp(-2*math.pi*155/11025)
    coefs = [2*math.cos(2*math.pi*(110*2**(i/12))/11025) for i in range(36)]
    with wave.open(str(path),'rb') as src:
        def side(reverse):
            notes = [0.] * 12
            power = bass = high = 0.
            for seconds in (1.85, 5.45, 8.75, 12.3):
                at = min(int(seconds*RATE), src.getnframes()-n*4)
                if reverse:
                    at = src.getnframes() - at - n*4
                src.setpos(at)
                raw = array.array('h', src.readframes(n*4))
                if sys.byteorder != 'little':
                    raw.byteswap()
                last = low = 0.
                frame = []
                for i, weight in enumerate(window):
                    v = sum(raw[i*8:i*8+8])/(8*32768)
                    low += alpha*(v-low)
                    power += v*v
                    bass += low*low
                    high += (v-last)**2
                    last = v
                    frame.append(weight*v)
                for j, coef in enumerate(coefs):
                    a = b = 0.
                    for value in frame:
                        a,b = value+coef*a-b,a
                    notes[j%12] += math.sqrt(max(0, a*a+b*b-coef*a*b))
            floor = sum(notes)/16
            notes = [max(0,x-floor) for x in notes]
            norm = math.hypot(*notes) or 1
            return {'tones':[round(x/norm,4) for x in notes],
                    'bass':round(math.sqrt(bass/(power or 1)),4),
                    'bright':round(math.sqrt(high/(power or 1)),4),
                    'level':round(10*math.log10(max(1e-8, power/(4*n))),2)}
        return [side(False),side(True)]


def prepare(rows, args):
    identifier = args.get('id')
    row = next((r for r in rows+demo() if r['id']==identifier),None)
    if not row or not row.get('path'):
        raise ValueError('Recording unavailable. Refresh the Play Room library.')
    path = Path(row['path'])
    if not path.is_absolute() or not path.is_file() or path.is_symlink():
        raise ValueError('Choose a local recording in a music folder.')
    start = args.get('start')
    if start is not None and (type(start) is not int or not 0 <= start < 86400):
        raise ValueError('Choose a whole number of seconds inside the recording.')
    full = args.get('full') is True
    if full:
        start = None
    info = path.stat()
    key = hashlib.sha256(f'v4:{identifier}:{info.st_size}:{info.st_mtime_ns}:{start}:{full}'.encode()).hexdigest()[:32]
    out = CACHE/(key+'.wav')
    meta = out.with_suffix('.json')
    with LOCK:
        cached = read(meta, None)
        if (out.is_file() and not out.is_symlink() and isinstance(cached,dict)
                and cached.get('key') == key and cached.get('id') == identifier
                and out.stat().st_size > RATE * 4 * 11):
            return cached
        library.need_ffmpeg()
        length = duration(path)
        if full and length > MAX_TRACK+.05:
            raise ValueError('Full songs can be up to 10 minutes. Use highlights for long sets.')
        if start is None:
            start = 0 if length <= MAX_TRACK else int(length*.25)
        if start > length-12:
            raise ValueError('Leave at least 12 seconds after the cue point.')
        end = min(length-start, MAX_TRACK if full else SAMPLE)
        CACHE.mkdir(mode=0o700,parents=True,exist_ok=True)
        # Only registered local files. Never let a playlist inside a container
        # cause a network fetch, or let an action supply command-line switches.
        source = [library.FFMPEG, '-nostdin', '-loglevel','error','-protocol_whitelist','file',
                  '-ss',str(start),'-i',str(path),'-t',str(end),'-map','0:a:0','-vn']
        with tempfile.TemporaryDirectory(dir=CACHE) as work:
            tmp = Path(work)/'track.wav'
            run(source+['-ar',str(RATE),'-ac','2','-c:a','pcm_s16le',str(tmp)],90)
            waveform, seconds = envelope(tmp)
            if seconds < 11.95:
                raise ValueError('This section is too short for a transition.')
            sample = array.array('h',run([library.FFMPEG,'-v','error','-nostdin','-i',str(tmp),
                                '-t','55','-ac','1','-ar','11025','-f','s16le','-']))
            if sys.byteorder != 'little':
                sample.byteswap()
            grid = beatgrid.analyze(sample)
            if identifier in ['demo-'+k for k in DEMO]:
                # Verified transient onsets in the three optional private reels.
                # On the third track a heavy offbeat bass can displace the comb.
                grid.update(bpm=120., offset=.471, confidence=1.)
            if not grid.get('bpm') or max(waveform,default=0)<.01:
                raise ValueError('No steady beat found. Try a different recording or cue.')
            # Reduce louder records to a common RMS without boosting peaks.
            rms = math.sqrt(sum(v*v for v in sample)/max(1,len(sample))) / 32768
            trim = min(1, .20/max(.001, rms))
            result = {**{k:row.get(k,'') for k in ('id','title','folder')}, 'key':key, 'start':start,
                      'duration':seconds, 'wave':waveform, 'trim':round(trim,4), 'colours':colours(tmp),
                      **{k:grid[k] for k in ('bpm','offset','confidence')}}
            tmp.replace(out)
            journal = Path(work)/'track.json'
            journal.write_text(json.dumps(result))
            journal.replace(meta)
            return result

"""Identify an excerpt of the prepared audio. No microphone or player controls."""
import array
import cmath
import io
import json
import math
import os
import re
import secrets
import subprocess
import tempfile
import threading
import time
import urllib.request
import wave
from pathlib import Path

import library
from media import STORE

ROOT = STORE / 'Track ID'
RATE = 16000
WINDOW = 12
LOCKS = {name: threading.Lock() for name in ('shazam', 'audd', 'clip')}
next_fingerprint = 0.0


def client():
    helper = ROOT / 'shazamio'
    if os.access(helper / 'bin/python', os.X_OK) and (helper / 'recognize.py').is_file():
        return 'ShazamIO'
    if library.find_tool('songrec'):
        return 'SongRec'
    return ''


def start_at(seconds, duration, length=WINDOW):
    return max(0, min(seconds - length // 2, duration - length))


def ffmpeg(args, data=None):
    try:
        return subprocess.run([library.FFMPEG, '-nostdin', '-v', 'error', *args, '-'],
                              input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              check=True, timeout=12).stdout
    except (OSError, subprocess.SubprocessError):
        raise ValueError('Could not read this moment. Try playing the file again.') from None


def sample(path, start, length):
    pcm = ffmpeg(['-ss', str(start), '-i', str(path), '-map', '0:a:0', '-vn', '-t', str(length),
                  '-ar', str(RATE), '-ac', '1', '-f', 's16le'])
    if len(pcm) < RATE * 2:
        raise ValueError('This moment is too short. Pick an earlier time.')
    return pcm[:length * RATE * 2]


def wav(pcm, speed=1):
    if speed != 1:
        pcm = ffmpeg(['-f', 's16le', '-ar', str(round(RATE * speed)), '-ac', '1',
                      '-i', '-', '-ar', str(RATE), '-f', 's16le'], pcm)
    data = io.BytesIO()
    with wave.open(data, 'wb') as f:
        f.setparams((1, 2, RATE, 0, 'NONE', ''))
        f.writeframes(pcm)
    return data.getvalue()


def tempo(pcm):
    """Coarse pulse in a DJ set, used only to order two possible tunings."""
    if len(pcm) < RATE * 2 * 6:
        return None
    x = array.array('h', pcm)
    # Changes in high-frequency energy, sampled every 5 ms.
    envelope = [math.log1p(sum(abs(x[j]-x[j-2]) for j in range(i, i+78, 4)))
                for i in range(80, len(x)-79, 80)]
    onset = [max(0, b-a) for a,b in zip(envelope, envelope[3:])]
    avg = sum(onset)/len(onset)
    onset = [o-avg for o in onset]
    power = sum(o*o for o in onset)
    if power < .01:
        return None

    def correlation(k):
        return sum(a*b for a,b in zip(onset,onset[k:])) / power

    # Look for both a beat and a repeating four-beat bar (85–153 BPM).
    beats = {k: correlation(k) for k in range(78,144)}
    bars = {k: correlation(k) for k in range(313,565)}
    k = max(bars, key=lambda k: bars[k]+.6*beats[round(k/4)])
    if bars[k] < .20 or beats[round(k/4)] < .10:
        return None
    return round(4*60*200/k, 1)


def tuning(pcm):
    """Estimate detuning from spectral peaks, modulo a semitone.

    At 8192 Hz, 4096 linear-frequency rows give one bin per Hz. Vote on the
    fractional semitone, not on a key. Both adjacent tunings are plausible.
    """
    raw = ffmpeg(['-f', 's16le', '-ar', str(RATE), '-ac', '1', '-i', '-',
                  '-filter_complex', 'aresample=8192,showspectrumpic=s=12x4096:'
                  'color=intensity:scale=log:legend=0:drange=90,format=gray', '-f', 'rawvideo'], pcm)
    if len(raw) != 12 * 4096:
        return []
    vote, total = 0j, 0
    for column in range(12):
        bins = raw[column::12][::-1]
        peaks = [k for k in range(450, 3050) if bins[k] > bins[k-1] and bins[k] >= bins[k+1]]
        peaks = sorted(peaks, key=bins.__getitem__, reverse=True)[:8]
        for k in peaks:
            # Parabolic interpolation between the peak and its neighbours.
            hz = k + 0.5 * (bins[k+1] - bins[k-1]) / (2*bins[k] - bins[k-1] - bins[k+1])
            weight = 10 ** ((bins[k] - bins[peaks[0]]) / 35)
            vote += weight * cmath.exp(2j * math.pi * 12 * math.log2(hz / 440))
            total += weight
    if not total or abs(vote) / total < 0.20:
        return []
    phase = cmath.phase(vote) / (2 * math.pi)
    if abs(phase) < .055:
        return []
    return [round(2 ** ((step - phase) / 12), 4) for step in (0, 1 if phase > 0 else -1)]


def field(value, size=200):
    return ' '.join(value.split())[:size] if isinstance(value, str) else ''


def identifier(value, pattern):
    text = str(value).strip()
    return text if re.fullmatch(pattern, text) else ''


def recording(title, artist, isrc=None, apple=None, spotify=None, offset=None):
    if not field(title) or not field(artist):
        raise ValueError('The service returned incomplete track details.')
    return dict(title=field(title), artist=field(artist),
                isrc=identifier(field(isrc).upper(), r'[A-Z]{2}[A-Z0-9]{3}\d{7}'),
                apple=identifier(apple, r'[0-9]{5,16}'),
                spotify=identifier(spotify, r'[A-Za-z0-9]{22}'),
                offset=round(offset, 2) if type(offset) in (float, int) and 0 <= offset < 86400 else None)


def shazam_match(reply):
    if not isinstance(reply, dict) or not isinstance(reply.get('matches'), list):
        raise ValueError('Shazam did not return a usable response.')
    if not reply['matches']:
        return None
    first = reply['matches'][0]
    track = reply.get('track')
    if track is None:
        track = {}
    if not isinstance(first, dict) or not isinstance(track, dict):
        raise ValueError('Shazam did not return a usable response.')
    hub = track.get('hub')
    actions = hub.get('actions') if isinstance(hub, dict) else None
    actions = [a for a in actions if isinstance(a, dict)] if isinstance(actions, list) else []
    apple = next((a.get('id') for a in actions if a.get('type') == 'applemusicplay'), None)
    return recording(track.get('title'), track.get('subtitle'), track.get('isrc'),
                     apple, offset=first.get('offset'))


def shazam(audio):
    global next_fingerprint
    helper = client()
    if not helper:
        raise ValueError('Install the Track ID helper or choose AudD.')
    # Calls are serialized under LOCKS['shazam']. Space out queries and honour
    # throttling instead of making the client repeatedly submit the same sample.
    delay = next_fingerprint - time.monotonic()
    limited = 'Shazam has reached its request limit. Try again in a minute.'
    if delay > 2.5:
        raise ValueError(limited)
    if delay > 0:
        time.sleep(delay)
    next_fingerprint = time.monotonic() + 2.5
    try:
        with tempfile.TemporaryDirectory() as temp:
            if helper == 'ShazamIO':
                root = ROOT / 'shazamio'
                args = [str(root / 'bin/python'), '-I', str(root / 'recognize.py')]
            else:
                path = Path(temp) / 'sample.wav'
                path.write_bytes(audio)
                args = [library.find_tool('songrec'), 'audio-file-to-recognized-song', str(path)]
            result = subprocess.run(args, input=audio if helper == 'ShazamIO' else None,
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=16, check=True)
        reply = json.loads(result.stdout)
        if isinstance(reply, dict) and reply.get('limited'):
            next_fingerprint = time.monotonic() + 60
            raise ValueError(limited)
        return shazam_match(reply)
    except (OSError, subprocess.SubprocessError, UnicodeError, json.JSONDecodeError, TypeError, AttributeError, KeyError):
        raise ValueError('Shazam did not respond. Try again later or copy the prompt.') from None


def audd_match(reply):
    if not isinstance(reply, dict):
        raise ValueError('AudD did not return a usable response.')
    if reply.get('status') != 'success':
        error = reply.get('error')
        code = error.get('error_code') if isinstance(error, dict) else None
        if str(code) in ('900', '901', '902'):
            raise ValueError('AudD is out of requests or the token is unavailable.')
        raise ValueError('AudD could not check this excerpt.')
    if 'result' not in reply:
        raise ValueError('AudD did not return a usable response.')
    track = reply['result']
    if track is None:
        return None
    if not isinstance(track, dict):
        raise ValueError('AudD did not return a usable response.')
    spotify = track.get('spotify') if isinstance(track.get('spotify'), dict) else {}
    apple = track.get('apple_music') if isinstance(track.get('apple_music'), dict) else {}
    ids = spotify.get('external_ids') if isinstance(spotify.get('external_ids'), dict) else {}
    code = ids.get('isrc') or apple.get('isrc') or track.get('isrc')
    tc = field(track.get('timecode'))
    offset = sum(int(n)*60**i for i, n in enumerate(reversed(tc.split(':')))) if re.fullmatch(r'\d{1,3}(:[0-5]\d){1,2}', tc) else None
    return recording(track.get('title'), track.get('artist'), code, apple.get('id'), spotify.get('id'), offset)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def audd(audio):
    # One explicit opt-in sends one WAV. Never forward a library path or a source URL.
    token = (os.environ.get('AUDD_API_TOKEN') or '').strip() or 'test'
    if not re.fullmatch(r'[A-Za-z0-9._-]{1,128}', token):
        raise ValueError('The AudD token in the environment is not valid.')
    boundary = secrets.token_hex(18)
    fields = {'api_token': token, 'return': 'apple_music,spotify'}
    body = b''.join(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
                    for k, v in fields.items())
    body += (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="sample.wav"\r\n'
             'Content-Type: audio/wav\r\n\r\n').encode() + audio + f'\r\n--{boundary}--\r\n'.encode()
    request = urllib.request.Request('https://api.audd.io/', data=body,
                                     headers={'Content-Type': 'multipart/form-data; boundary=' + boundary})
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=14) as reply:
            data = json.loads(reply.read(512 * 1024))
    except (OSError, ValueError):
        raise ValueError('Could not reach AudD. You can still use Shazam or copy the prompt.') from None
    try:
        return audd_match(data)
    except (AttributeError, KeyError, TypeError):
        raise ValueError('AudD did not return a usable response.') from None


def identify(path, seconds, duration, provider, verify=None):
    """Return the first result before spending time on the adjacent window."""
    start = start_at(seconds, duration)
    before, after = max(0, start-10), min(max(0,duration-WINDOW), start+10)
    other = after if after-start >= start-before else before
    can_check = abs(other-start) >= 4
    attempts = []
    result = {'provider': provider, 'attempts': attempts}

    def check(at, audio, speed):
        sound = wav(audio, speed)
        hit = audd(sound) if provider == 'audd' else shazam(sound)
        attempts.append({'start': at, 'speed': speed, 'match': hit})
        return hit

    if verify is not None:
        if provider != 'shazam' or not can_check or type(verify) not in (float,int) or not .93 <= verify <= 1.07:
            raise ValueError('Invalid verification request.')
        check(other, sample(path, other, WINDOW), verify)
        return result

    pcm = sample(path, start, WINDOW)
    bpm = tempo(pcm)
    result['bpm'] = bpm
    hit = check(start, pcm, 1)
    if provider == 'audd':
        return result  # raw audio only once, even on a miss
    try:
        if not hit:
            speeds = tuning(pcm)
            if bpm:
                # A correction close to a whole BPM is worth testing first.
                # Neither the pitch nor this estimate establishes a release tempo.
                speeds.sort(key=lambda rate: abs(bpm*rate-round(bpm*rate)))
            for speed in speeds:
                hit = check(start, pcm, speed)
                if hit:
                    break
        if hit and can_check and len(attempts) < 3:  # at most three fingerprints per search
            result['verifySpeed'] = attempts[-1]['speed']
    except ValueError as error:
        result['warning'] = str(error)
    return result


def prune_clips():
    folder = ROOT / 'Clips'
    for f in folder.glob('moment-*.wav'):
        try:
            if re.fullmatch(r'moment-[a-f0-9]{16}\.wav', f.name) and f.stat().st_mtime < time.time()-7*86400:
                f.unlink()
        except OSError:
            pass


def clip(path, seconds, duration):
    """Export just enough local context to investigate a transition."""
    start = start_at(seconds, duration, 24)
    pcm = sample(path, start, 24)
    folder = ROOT / 'Clips'
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    prune_clips()
    out = folder / ('moment-' + secrets.token_hex(8) + '.wav')
    with open(out, 'xb', opener=lambda p, flags: os.open(p, flags, 0o600)) as f:
        f.write(wav(pcm))
    try:
        extra = (ROOT / 'brief.txt').read_text(encoding='utf-8')[:3000].strip()
    except (OSError, UnicodeError):
        extra = ''
    return {'path': str(out), 'start': start, 'length': round(len(pcm)/(2*RATE), 2), 'extra': extra}


def run(path, seconds, duration, provider, verify=None):
    if provider not in LOCKS:
        raise ValueError('Unknown recognition service.')
    if not LOCKS[provider].acquire(blocking=False):
        raise ValueError('A lookup is already in progress. Try again shortly.')
    try:
        if provider == 'clip':
            return clip(path, seconds, duration)
        return identify(path, seconds, duration, provider, verify)
    finally:
        LOCKS[provider].release()

#!/usr/bin/env python3
"""Test-only DOM regression for Track ID, offline on loopback with mock responses.

Serves the real web/ files from this checkout and scripted /api/ responses on
127.0.0.1, drives real Chrome over the DevTools protocol with the standard
library only, and exercises the actual page DOM: normal lookup with a second
sample, conflicting IDs, saved-ID labels, misses, rate limits and errors.

  python3 scripts/test-trackid-dom.py            # run the checks, exit 0/1
  python3 scripts/test-trackid-dom.py --serve 8781   # mock server for a browser

No service calls, installs, credentials or media are used. Every response is
mocked in this file. Chrome runs headless with a temporary profile and its
background networking disabled.
"""
import argparse
import base64
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / 'web'
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
         '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml'}


def rec(title='Tune (Extended Mix)', artist='Artist', isrc='XXABC2601234', apple='123456789',
        spotify='', offset=80.21):
    return {'title': title, 'artist': artist, 'isrc': isrc, 'apple': apple, 'spotify': spotify, 'offset': offset}


def hit(start, speed, match):
    return {'start': start, 'speed': speed, 'match': match}


LIMITED = {'__http__': 400, 'error': 'Shazam has reached its request limit. Try again in a minute.'}
NO_RESPONSE = {'__http__': 400, 'error': 'Shazam did not respond. Try again later or copy the prompt.'}

SCENARIOS = {
    'normal': {
        'replies': {
            'trackId:shazam:first': {'provider': 'shazam', 'bpm': 120.0, 'verifySpeed': 1,
                                     'attempts': [hit(24, 1, rec(offset=80.21))]},
            'trackId:shazam:verify': {'provider': 'shazam',
                                      'attempts': [hit(34, 1, rec(offset=90.21))]},
        },
    },
    'conflict': {
        # Same title and artist, different Apple IDs and no ISRC: two recordings.
        'replies': {
            'trackId:shazam:first': {'provider': 'shazam', 'attempts': [
                hit(24, 1, rec(title='Same Tune', isrc='', apple='111111111', offset=None))]},
            'trackId:audd:first': {'provider': 'audd', 'attempts': [
                hit(24, 1, rec(title='Same Tune', isrc='', apple='222222222', offset=None))]},
        },
    },
    'agree': {
        'replies': {
            'trackId:shazam:first': {'provider': 'shazam', 'attempts': [
                hit(24, 1, rec(title='Same Tune', isrc='', apple='111111111', offset=None))]},
            'trackId:audd:first': {'provider': 'audd', 'attempts': [
                hit(24, 1, rec(title='Same Tune', isrc='', apple='111111111', offset=None))]},
        },
    },
    'saved_diff': {
        'bookmarks': [{'time': 30, 'name': 'Saved Tune — Artist',
                       'recording': rec(title='Saved Tune', isrc='', apple='999999999', offset=None)}],
        'replies': {
            'trackId:shazam:first': {'provider': 'shazam', 'attempts': [
                hit(24, 1, rec(title='New Tune', isrc='', apple='888888888', offset=80))]},
        },
    },
    'saved_same': {
        'bookmarks': [{'time': 30, 'name': 'Saved Tune — Artist',
                       'recording': rec(title='Saved Tune', isrc='', apple='999999999', offset=None)}],
        'replies': {
            'trackId:shazam:first': {'provider': 'shazam', 'attempts': [
                hit(24, 1, rec(title='Saved Tune', isrc='', apple='999999999', offset=80))]},
        },
    },
    'rate_limit': {'replies': {'trackId:shazam:first': LIMITED}},
    'miss': {
        'replies': {
            'trackId:shazam:first': {'provider': 'shazam', 'bpm': 120.0, 'attempts': [
                hit(24, 1, None), hit(24, 0.977, None), hit(24, 1.035, None)]},
        },
    },
    'verify_fail': {
        'replies': {
            'trackId:shazam:first': {'provider': 'shazam', 'verifySpeed': 1,
                                     'attempts': [hit(24, 1, rec(offset=80.21))]},
            'trackId:shazam:verify': LIMITED,
        },
    },
    'error': {'replies': {'trackId:shazam:first': NO_RESPONSE}},
    'no_client': {
        'trackIdClient': '',
        'replies': {
            'trackId:audd:first': {'provider': 'audd', 'attempts': [
                hit(24, 1, rec(title='AudD Tune', isrc='', apple='', offset=80))]},
        },
    },
}


class Mock:
    def __init__(self):
        self.lock = threading.Lock()
        self.replies = {}
        self.calls = []
        self.state = {}
        self.apply('normal')

    def base_state(self, **extra):
        state = {
            'connected': True, 'error': None, 'source': 'local', 'artist': '', 'album': '', 'cover': '',
            'rooms': [{'id': 'room1', 'name': 'Living Room', 'online': True, 'coordinator': 'room1',
                       'volume': 50, 'muted': False, 'side': 'both', 'loudness': True, 'trueplay': False,
                       'calibrated': False, 'pair': False}],
            'layout': {'room1': {'place': 'living', 'first': 'left'}},
            'selected': ['room1'], 'leader': 'room1', 'title': 'Test Set', 'currentId': 'set1',
            'hasVideo': False, 'position': 30, 'duration': 300, 'playing': True, 'volume': 50,
            'muted': False, 'bookmarks': [], 'setup': 'done', 'discovery': 'found', 'scanning': False,
            'trackIdClient': 'ShazamIO', 'helper': {'ytdlp': False, 'ffmpeg': True},
            'tools': {'brew': True, 'ffmpeg': True, 'ytdlp': False}, 'libraryCount': 1,
            'spotify': {'connected': False, 'ready': False}, 'queue': [], 'download': {},
            # Future timestamp keeps the fake playback clock at position 30 and connected.
            'updated': time.time() + 3600,
        }
        state.update(extra)
        return state

    def apply(self, name):
        if name not in SCENARIOS:
            raise KeyError('Unknown scenario: ' + name)
        scenario = SCENARIOS[name]
        with self.lock:
            self.scenario = name
            self.state = self.base_state(**{k: v for k, v in scenario.items()
                                            if k not in ('replies', 'bookmarks')})
            self.state['bookmarks'] = json.loads(json.dumps(scenario.get('bookmarks', [])))
            self.replies = json.loads(json.dumps(scenario.get('replies', {})))
            self.calls = []

    def take(self, key, provider=None):
        with self.lock:
            value = self.replies.get(key)
            if isinstance(value, list):
                value = value.pop(0) if value else None
        if value is None:
            if key.startswith('trackId:'):
                return 200, {'provider': provider, 'attempts': []}
            return 200, {'ok': True}
        if isinstance(value, dict) and '__http__' in value:
            return value['__http__'], {k: v for k, v in value.items() if k != '__http__'}
        return 200, value


MOCK = Mock()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send_json(self, status, payload):
        raw = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def send_file(self, path):
        kind = TYPES.get(path.suffix)
        if not kind or path.parent != WEB or not path.is_file():
            return self.send_json(404, {'error': 'not found'})
        raw = path.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        route = urlparse(self.path).path
        with MOCK.lock:
            state = json.loads(json.dumps(MOCK.state))
            calls = list(MOCK.calls)
        if route == '/api/state':
            state['updated'] = time.time() + 3600
            return self.send_json(200, state)
        if route == '/api/home':
            return self.send_json(200, {'automatic': True, 'rooms': []})
        if route == '/api/spectrum':
            # 300 s at 10 slices/s, 32 bands, flat bytes.
            raw = bytes(3000 * 32)
            self.send_response(200)
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Spectrum', json.dumps({'rate': 10, 'bands': 32, 'columns': 3000}))
            self.send_header('Content-Length', str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        if route == '/api/storage':
            return self.send_json(200, {'copies': 0})
        if route == '/api/mix':
            return self.send_json(200, {'tracks': []})
        if route == '/__scenario':
            with MOCK.lock:
                name = MOCK.scenario
            return self.send_json(200, {'scenario': name})
        if route == '/__calls':
            return self.send_json(200, {'calls': calls})
        if route == '/':
            route = '/index.html'
        return self.send_file(WEB / route.lstrip('/'))

    def do_POST(self):
        route = urlparse(self.path).path
        length = int(self.headers.get('Content-Length') or 0)
        try:
            body = json.loads(self.rfile.read(length) or b'{}')
        except ValueError:
            return self.send_json(400, {'error': 'bad json'})
        if route == '/__scenario':
            name = body.get('name', 'normal')
            if name not in SCENARIOS:
                return self.send_json(404, {'error': 'unknown scenario'})
            MOCK.apply(name)
            return self.send_json(200, {'scenario': name, 'replies': sorted(MOCK.replies)})
        if route == '/__reset':
            MOCK.apply(body.get('name', MOCK.scenario))
            return self.send_json(200, {'ok': True})
        if route != '/api/action':
            return self.send_json(404, {'error': 'not found'})
        action = body.get('action')
        with MOCK.lock:
            MOCK.calls.append({'path': route, 'body': body})
        if action == 'trackId':
            provider = body.get('provider')
            key = 'trackId:%s:%s' % (provider, 'verify' if 'verifySpeed' in body else 'first')
            status, payload = MOCK.take(key, provider)
            return self.send_json(status, payload)
        if action == 'bookmark' and isinstance(body.get('seconds'), int) and isinstance(body.get('recording'), dict):
            with MOCK.lock:
                marks = MOCK.state['bookmarks']
                if any(m.get('time') == body['seconds'] for m in marks):
                    return self.send_json(400, {'error': 'A moment is already saved at this time.'})
                r = body['recording']
                marks.append({'time': body['seconds'],
                              'name': (str(r.get('artist', '')) + ' — ' + str(r.get('title', '')))[:120],
                              'recording': {k: r.get(k) for k in ('title', 'artist', 'isrc', 'apple', 'spotify')} | {'offset': None}})
        status, payload = MOCK.take(action)
        return self.send_json(status, payload)


class WS:
    def __init__(self, url):
        u = urlparse(url)
        self.sock = socket.create_connection((u.hostname, u.port), timeout=20)
        key = base64.b64encode(os.urandom(16)).decode()
        request = (f'GET {u.path or "/"} HTTP/1.1\r\nHost: {u.hostname}:{u.port}\r\n'
                   'Upgrade: websocket\r\nConnection: Upgrade\r\n'
                   f'Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n')
        self.sock.sendall(request.encode())
        buf = b''
        while b'\r\n\r\n' not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError('websocket handshake closed')
            buf += chunk
        head, rest = buf.split(b'\r\n\r\n', 1)
        if b' 101 ' not in head.split(b'\r\n')[0]:
            raise RuntimeError('websocket handshake failed: ' + head[:120].decode(errors='replace'))
        self.buf = rest

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise EOFError('websocket closed')
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _frame(self, opcode, payload):
        mask = os.urandom(4)
        header = bytearray([0x80 | opcode])
        n = len(payload)
        if n < 126:
            header.append(0x80 | n)
        elif n < 65536:
            header.append(0x80 | 126)
            header += struct.pack('>H', n)
        else:
            header.append(0x80 | 127)
            header += struct.pack('>Q', n)
        header += mask
        return bytes(header) + bytes(b ^ mask[i % 4] for i, b in enumerate(payload))

    def send(self, text):
        self.sock.sendall(self._frame(0x1, text.encode()))

    def recv(self):
        data = b''
        while True:
            b0, b1 = self._read(2)
            fin, opcode = b0 & 0x80, b0 & 0x0f
            masked, n = b1 & 0x80, b1 & 0x7f
            if n == 126:
                n = struct.unpack('>H', self._read(2))[0]
            elif n == 127:
                n = struct.unpack('>Q', self._read(8))[0]
            mask = self._read(4) if masked else None
            payload = self._read(n)
            if mask:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if opcode == 0x9:
                self.sock.sendall(self._frame(0xA, payload))
                continue
            if opcode == 0x8:
                raise EOFError('websocket closed')
            if opcode in (0x1, 0x2, 0x0):
                data += payload
                if fin:
                    return data.decode()
            # ignore pong (0xA)

    def close(self):
        try:
            self.sock.sendall(self._frame(0x8, b''))
        except OSError:
            pass
        self.sock.close()


class CDP:
    def __init__(self, url):
        self.ws = WS(url)
        self.next_id = 0
        self.events = []

    def call(self, method, **params):
        self.next_id += 1
        ident = self.next_id
        self.ws.send(json.dumps({'id': ident, 'method': method, 'params': params}))
        while True:
            message = json.loads(self.ws.recv())
            if message.get('id') == ident:
                if 'error' in message:
                    raise RuntimeError(f'{method}: {message["error"]}')
                return message.get('result', {})
            self.events.append(message)

    def evaluate(self, expression):
        result = self.call('Runtime.evaluate', expression=expression, awaitPromise=True,
                           returnByValue=True, userGesture=True)
        if 'exceptionDetails' in result:
            details = result['exceptionDetails']
            text = details.get('exception', {}).get('description') or details.get('text')
            raise AssertionError('page evaluate failed: ' + str(text))
        return result.get('result', {}).get('value')

    def wait(self, expression, timeout=8.0, label=None):
        deadline = time.time() + timeout
        last = None
        while time.time() < deadline:
            last = self.evaluate(expression)
            if last:
                return last
            time.sleep(0.05)
        raise AssertionError(f'timed out waiting for {label or expression} (last={last!r})')


def start_server(port=0):
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, server.server_address[1]


def chrome_path():
    if os.environ.get('CHROME'):
        return os.environ['CHROME']
    for candidate in ('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
                      shutil.which('google-chrome'), shutil.which('chromium'), shutil.which('chromium-browser')):
        if candidate and Path(candidate).is_file():
            return candidate
    raise RuntimeError('Chrome not found; set CHROME=/path/to/chrome')


def launch_chrome(url):
    profile = tempfile.mkdtemp(prefix='trackid-dom-')
    flags = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
             '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
             '--disable-component-update', '--disable-sync', '--disable-default-apps',
             '--disable-extensions', '--disable-client-side-phishing-detection',
             '--disable-domain-reliability', '--metrics-recording-only', '--mute-audio',
             '--disable-features=Translate,MediaRouter,OptimizationHints', '--window-size=1280,900',
             '--enable-unsafe-swiftshader', 'about:blank']
    proc = subprocess.Popen([chrome_path(), *flags], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    port_file = Path(profile) / 'DevToolsActivePort'
    deadline = time.time() + 15
    while time.time() < deadline:
        if port_file.is_file() and port_file.read_text().strip():
            break
        if proc.poll() is not None:
            raise RuntimeError('Chrome exited before opening its debugging port')
        time.sleep(0.05)
    else:
        proc.kill()
        shutil.rmtree(profile, ignore_errors=True)
        raise RuntimeError('Chrome did not open its debugging port')
    port = int(port_file.read_text().splitlines()[0])
    deadline = time.time() + 10
    while time.time() < deadline:
        try:
            targets = json.load(urllib.request.urlopen(f'http://127.0.0.1:{port}/json/list', timeout=2))
            page = next(t for t in targets if t.get('type') == 'page')
            return proc, profile, page['webSocketDebuggerUrl']
        except Exception:
            time.sleep(0.1)
    proc.kill()
    shutil.rmtree(profile, ignore_errors=True)
    raise RuntimeError('Chrome page target not found')


def open_scenario(cdp, base, name):
    MOCK.apply(name)
    cdp.events.clear()
    cdp.call('Page.navigate', url=f'{base}/index.html?case={name}&t={time.time_ns()}')
    cdp.wait("typeof TrackID!=='undefined' && typeof state==='object' && state.connected===true && "
             "!document.querySelector('#openTrackId').hidden", label='page ready for ' + name)
    cdp.wait("document.querySelector('#playing').classList.contains('active')", label='Listen tab')
    cdp.evaluate("document.querySelector('#openTrackId').click()")
    cdp.wait("!document.querySelector('#trackId').hidden", label='Track ID panel open')


def text(cdp, selector):
    return cdp.evaluate(f"(document.querySelector({json.dumps(selector)})?.textContent||'').replace(/\\s+/g,' ').trim()")


def card_info(cdp):
    return cdp.evaluate("""[...document.querySelectorAll('#idResults .id-match')].map(card=>({
        eyebrow:(card.querySelector('.eyebrow')?.textContent||''),
        title:(card.querySelector('h3')?.textContent||''),
        artist:(card.querySelector('div')?.textContent||''),
        isrc:(card.querySelector('code')?.textContent||''),
        buttons:[...card.querySelectorAll('button')].map(b=>({text:b.textContent,disabled:b.disabled})),
        links:[...card.querySelectorAll('a')].map(a=>a.getAttribute('href')||''),
        select:[...card.querySelectorAll('select')].map(s=>({options:[...s.options].map(o=>o.value),value:s.value}))
    }))""")


def captions(cdp):
    return cdp.evaluate("[...document.querySelectorAll('#idResults p.footnote')].map(p=>p.textContent)")


def wait_idle(cdp):
    cdp.wait("!document.querySelector('#idFind').textContent.includes('Checking') && "
             "document.querySelector('#idFind').textContent.trim()==='Find track' && "
             "document.querySelector('#idCopy').textContent.trim()==='Copy prompt' && "
             "!document.querySelector('#idResults').textContent.includes('Checking')", label='lookup idle')


def assert_no_page_errors(cdp, name):
    errors = cdp.evaluate("window.__testErrors || []")
    thrown = [e for e in cdp.events if e.get('method') == 'Runtime.exceptionThrown']
    cdp.events.clear()
    assert not errors, f'{name}: page errors: {errors}'
    assert not thrown, f'{name}: runtime exceptions: {thrown}'


def run_checks(cdp, base):
    results = []

    def check(name, fn):
        try:
            fn()
            results.append((name, None))
            print('ok   ' + name)
        except Exception as error:
            results.append((name, error))
            print('FAIL ' + name + ': ' + str(error))

    # ---- normal lookup, second sample, save moment
    def normal():
        open_scenario(cdp, base, 'normal')
        assert cdp.evaluate("document.querySelector('#idTime').value") == '0:30'
        assert cdp.evaluate("!document.querySelector('#idShazam').hidden && document.querySelector('#idInstall').hidden")
        assert cdp.evaluate("document.querySelector('#idFind').disabled") is False
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        cards = card_info(cdp)
        assert len(cards) == 1, cards
        card = cards[0]
        assert card['title'] == 'Tune (Extended Mix)' and card['artist'] == 'Artist', card
        assert 'matched twice' in card['eyebrow'] and 'Shazam' in card['eyebrow'], card
        assert 'ISRC XXABC2601234' == card['isrc'], card
        save = next(b for b in card['buttons'] if b['text'] in ('Save moment', 'Saved'))
        assert save == {'text': 'Save moment', 'disabled': False}, card['buttons']
        assert 'Set ≈120 BPM' == text(cdp, '#idTempo')
        assert cdp.evaluate("document.querySelector('#idAudd').checked") is False
        calls = [c['body'] for c in MOCK.calls if c['body'].get('action') == 'trackId']
        assert [c['provider'] for c in calls] == ['shazam', 'shazam'], calls
        assert 'verifySpeed' not in calls[0] and calls[1].get('verifySpeed') == 1, calls
        # Save moment updates the button and the server-side bookmark list.
        cdp.evaluate("document.querySelector('#idResults .id-match .id-links button').click()")
        cdp.wait("(document.querySelector('#idResults .id-match .id-links button')?.textContent||'')==='Saved' && "
                 "document.querySelector('#idResults .id-match .id-links button').disabled===true", label='saved label')
        cdp.wait("document.querySelector('#notice').textContent.includes('Saved at 0:30')", label='saved notice')
        bookmarks = [c['body'] for c in MOCK.calls if c['body'].get('action') == 'bookmark']
        assert len(bookmarks) == 1 and bookmarks[0]['seconds'] == 30, bookmarks
        assert bookmarks[0]['recording']['title'] == 'Tune (Extended Mix)', bookmarks
        assert_no_page_errors(cdp, 'normal')

    # ---- conflicting IDs from Shazam and AudD
    def conflict():
        open_scenario(cdp, base, 'conflict')
        cdp.evaluate("document.querySelector('#idAudd').click()")
        assert cdp.evaluate("document.querySelector('#idAudd').checked") is True
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        cards = card_info(cdp)
        assert len(cards) == 2, cards
        assert {c['title'] for c in cards} == {'Same Tune'}, cards
        assert {c['eyebrow'] for c in cards} == {'Shazam', 'AudD'}, cards
        caps = captions(cdp)
        assert any('Different IDs near this time' in c for c in caps), caps
        assert any('Shazam + AudD' not in c for c in caps)
        assert cdp.evaluate("document.querySelector('#idAudd').checked") is False
        calls = [c['body'] for c in MOCK.calls if c['body'].get('action') == 'trackId']
        audd = next(c for c in calls if c['provider'] == 'audd')
        assert audd.get('shareAudio') is True, audd
        shazam = next(c for c in calls if c['provider'] == 'shazam')
        assert shazam.get('shareAudio') is False, shazam
        # Each card's Apple link follows its own ID.
        hrefs = cdp.evaluate("[...document.querySelectorAll('#idResults .id-match select')].map(s=>[...s.options].map(o=>o.value))")
        flat = [url for card in hrefs for url in card]
        assert 'https://music.apple.com/us/song/111111111' in flat and 'https://music.apple.com/us/song/222222222' in flat, flat
        assert_no_page_errors(cdp, 'conflict')

    # ---- two services agree: one card, both named
    def agree():
        open_scenario(cdp, base, 'agree')
        cdp.evaluate("document.querySelector('#idAudd').click()")
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        cards = card_info(cdp)
        assert len(cards) == 1, cards
        assert cards[0]['eyebrow'] == 'Shazam + AudD', cards
        assert not any('Different IDs' in c for c in captions(cdp)), captions(cdp)
        assert_no_page_errors(cdp, 'agree')

    # ---- saved ID at this moment, then a different result
    def saved_diff():
        open_scenario(cdp, base, 'saved_diff')
        cards = card_info(cdp)
        assert len(cards) == 1 and cards[0]['title'] == 'Saved Tune', cards
        assert cards[0]['eyebrow'] == 'Saved ID', cards
        assert cards[0]['buttons'][0] == {'text': 'Saved', 'disabled': True}, cards[0]['buttons']
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        cards = card_info(cdp)
        assert len(cards) == 1 and cards[0]['title'] == 'New Tune', cards
        assert cards[0]['eyebrow'] == 'Shazam', cards
        assert cards[0]['buttons'][0] == {'text': 'Saved ID differs', 'disabled': True}, cards[0]['buttons']
        assert_no_page_errors(cdp, 'saved_diff')

    # ---- saved ID at this moment, and the lookup agrees
    def saved_same():
        open_scenario(cdp, base, 'saved_same')
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        cards = card_info(cdp)
        assert len(cards) == 1 and cards[0]['title'] == 'Saved Tune', cards
        assert cards[0]['buttons'][0] == {'text': 'Saved', 'disabled': True}, cards[0]['buttons']
        assert_no_page_errors(cdp, 'saved_same')

    # ---- rate limit on the first request
    def rate_limit():
        open_scenario(cdp, base, 'rate_limit')
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        caps = captions(cdp)
        assert any('Shazam has reached its request limit. Try again in a minute.' in c for c in caps), caps
        assert card_info(cdp) == [], card_info(cdp)
        assert cdp.evaluate("document.querySelector('#idFind').disabled") is False
        assert text(cdp, '#idFind') == 'Find track'
        assert_no_page_errors(cdp, 'rate_limit')

    # ---- normal miss with two tuning speeds tried
    def miss():
        open_scenario(cdp, base, 'miss')
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        caps = captions(cdp)
        assert any('Shazam found no match at normal speed or -2.3% / +3.5%.' in c for c in caps), caps
        assert card_info(cdp) == []
        assert_no_page_errors(cdp, 'miss')

    # ---- first hit kept, second sample rate-limited
    def verify_fail():
        open_scenario(cdp, base, 'verify_fail')
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        cards = card_info(cdp)
        assert len(cards) == 1 and cards[0]['title'] == 'Tune (Extended Mix)', cards
        caps = captions(cdp)
        assert any('The second sample could not be checked. Shazam has reached its request limit.' in c for c in caps), caps
        assert_no_page_errors(cdp, 'verify_fail')

    # ---- generic service error
    def error():
        open_scenario(cdp, base, 'error')
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        caps = captions(cdp)
        assert any('Shazam did not respond. Try again later or copy the prompt.' in c for c in caps), caps
        assert card_info(cdp) == []
        assert_no_page_errors(cdp, 'error')

    # ---- no Shazam client: setup button, AudD-only lookup needs a fresh tick
    def no_client():
        open_scenario(cdp, base, 'no_client')
        assert cdp.evaluate("document.querySelector('#idShazam').hidden && !document.querySelector('#idInstall').hidden")
        assert cdp.evaluate("document.querySelector('#idFind').disabled") is True
        cdp.evaluate("document.querySelector('#idAudd').click()")
        assert cdp.evaluate("document.querySelector('#idFind').disabled") is False
        cdp.evaluate("document.querySelector('#idFind').click()")
        wait_idle(cdp)
        cards = card_info(cdp)
        assert len(cards) == 1 and cards[0]['title'] == 'AudD Tune' and cards[0]['eyebrow'] == 'AudD', cards
        assert cdp.evaluate("document.querySelector('#idAudd').checked") is False
        assert cdp.evaluate("document.querySelector('#idFind').disabled") is True
        calls = [c['body'] for c in MOCK.calls if c['body'].get('action') == 'trackId']
        assert len(calls) == 1 and calls[0]['provider'] == 'audd' and calls[0]['shareAudio'] is True, calls
        assert_no_page_errors(cdp, 'no_client')

    for name, fn in (('normal lookup and save', normal),
                     ('conflicting IDs', conflict),
                     ('agreeing services', agree),
                     ('saved ID differs', saved_diff),
                     ('saved ID agrees', saved_same),
                     ('rate limit', rate_limit),
                     ('miss with tuning', miss),
                     ('verification failure', verify_fail),
                     ('service error', error),
                     ('no client / AudD only', no_client)):
        check(name, fn)
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--serve', type=int, metavar='PORT', help='run the mock server only')
    args = parser.parse_args()
    if args.serve is not None:
        server, port = start_server(args.serve)
        print(f'Track ID mock server on http://127.0.0.1:{port}/index.html (Ctrl-C to stop)')
        try:
            while True:
                time.sleep(3600)
        except KeyboardInterrupt:
            server.shutdown()
        return 0
    server, port = start_server(0)
    base = f'http://127.0.0.1:{port}'
    proc = profile = None
    try:
        proc, profile, ws_url = launch_chrome(base)
        cdp = CDP(ws_url)
        cdp.call('Runtime.enable')
        cdp.call('Page.enable')
        cdp.call('Page.addScriptToEvaluateOnNewDocument', source=(
            "window.__testErrors=[];"
            "addEventListener('error',e=>window.__testErrors.push(String(e.message||e.error)));"
            "addEventListener('unhandledrejection',e=>window.__testErrors.push('unhandled: '+"
            "String((e.reason&&e.reason.message)||e.reason)));"))
        results = run_checks(cdp, base)
        cdp.ws.close()
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
        if profile:
            shutil.rmtree(profile, ignore_errors=True)
        server.shutdown()
    failed = [name for name, error in results if error]
    print(f'{len(results)} checks, {len(failed)} failed')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())

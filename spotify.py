"""Optional Spotify source, through go-librespot: an open source Spotify client that runs beside the app.

Off until you connect. You approve once in the browser; there is no developer app, key or password here.
go-librespot (brew install go-librespot, GPL-3, never bundled) answers search, playlists and covers on a
loopback port that only this module uses. Sonos rooms play through the Spotify account linked in the Sonos
app, so the speakers stream it themselves. Only This Mac needs go-librespot to make the sound.
The sign-in lives in Application Support, in spotify/ (mode 700), never in the repo.
"""
import json,os,re,signal,socket,subprocess,threading,time,urllib.error,urllib.parse,urllib.request
from concurrent.futures import ThreadPoolExecutor
from xml.sax.saxutils import escape
from identity import NAME
from library import find_tool

LIKED='spotify:collection:tracks'
LIKED_MOST=100          # songs queued from Liked Songs
SIGNED_OUT='Connect Spotify first.'
REFUSED='Spotify did not let this Mac play. It limits open source players for some accounts. Your Sonos rooms are not affected.'

class SpotifyError(RuntimeError):pass

def parse_uri(uri):
    m=re.fullmatch(r'spotify:(track|album|playlist):([A-Za-z0-9]{10,40})',str(uri or ''))
    if not m:raise ValueError('Choose a Spotify song, album or playlist.')
    return m.group(1),m.group(2)

def queue_metadata(uri,service):
    """DIDL that asks Sonos to fetch this item through its own linked Spotify account."""
    kind,_=parse_uri(uri)
    encoded=urllib.parse.quote(uri,safe='')
    magic={'track':('','00032020','object.item.audioItem.musicTrack'),
           'album':('x-rincon-cpcontainer:1004206c','00040000','object.container.album.musicAlbum'),
           'playlist':('x-rincon-cpcontainer:1006206c','1006206c','object.container.playlistContainer')}[kind]
    prefix,key,cls=magic
    didl=('<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" '
          'xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">'
          f'<item id="{escape(key+encoded)}" parentID="-1" restricted="true"><dc:title></dc:title><upnp:class>{cls}</upnp:class>'
          f'<desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON{service}_X_#Svc{service}-0-Token</desc></item></DIDL-Lite>')
    return prefix+encoded,didl

def squash(text):return re.sub(r'[\W_]','',str(text).casefold())

def picture(url):
    """Covers come straight from Spotify's image servers; anything else is left out."""
    host=urllib.parse.urlparse(url or '')
    return url if host.scheme=='https' and (host.hostname or '').endswith(('.scdn.co','.spotifycdn.com')) else None

class Spotify:
    def __init__(self,folder):
        self.folder=folder;self.lock=threading.RLock();self.process=None;self.port=0
        self.url='';self.ready=False;self.name='';self.error='';self.wanted=False;self.watcher=None;self.wake=threading.Event()

    # ---- the client process
    def signed_in(self):
        try:return bool(json.loads((self.folder/'state.json').read_text())['credentials']['data'])
        except (OSError,ValueError,KeyError,TypeError):return False
    def status(self):
        return {'installed':bool(find_tool('go-librespot')),'connected':self.signed_in() and self.wanted,'ready':self.ready,
                'waiting':self.wanted and not self.signed_in(),'url':self.url,'name':self.name,'error':self.error}
    def config(self):
        # JSON text is valid YAML, so names never need escaping rules of their own.
        return '\n'.join(k+': '+json.dumps(v) for k,v in {
            'device_name':NAME,'zeroconf_enabled':False,'credentials':{'type':'device_auth'},
            'server':{'enabled':True,'address':'127.0.0.1','port':self.port,'image_size':'large'},
            'search':{'enabled':True},'metadata':{'enabled':True},'bitrate':320,'volume_steps':100,'disable_autoplay':True}.items())+'\n'
    def launch(self):
        tool=find_tool('go-librespot')
        if not tool:raise SpotifyError('Spotify needs go-librespot. In Terminal: brew install go-librespot')
        self.folder.mkdir(parents=True,exist_ok=True);self.folder.chmod(0o700);self.sweep()
        with socket.socket() as s:s.bind(('127.0.0.1',0));self.port=s.getsockname()[1]   # a new port each time: nothing else can count on it
        (self.folder/'config.yml').write_text(self.config())
        self.process=subprocess.Popen([tool,'--config_dir',str(self.folder)],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
        (self.folder/'pid').write_text(str(self.process.pid))
    def sweep(self):
        """Stop a client left behind by a controller that was killed. Only ours: it names our folder."""
        try:
            pid=int((self.folder/'pid').read_text())
            command=subprocess.run(['/bin/ps','-o','command=','-p',str(pid)],capture_output=True,text=True,timeout=5).stdout
            if 'go-librespot' in command and str(self.folder) in command:os.kill(pid,signal.SIGTERM);time.sleep(.5)
        except (OSError,ValueError,subprocess.SubprocessError):pass
    def start(self):
        with self.lock:
            self.error=''
            if not find_tool('go-librespot'):raise SpotifyError('Spotify needs go-librespot. In Terminal: brew install go-librespot')
            self.wanted=True;self.wake.clear()
            if self.watcher is None:
                self.watcher=threading.Thread(target=self.watch,daemon=True);self.watcher.start()
    def resume(self):
        if self.signed_in() and find_tool('go-librespot'):self.start()
    def stop(self):
        with self.lock:
            self.wanted=False;self.wake.set();self.ready=False;self.url='';process,self.process=self.process,None
        if process and process.poll() is None:
            process.terminate()
            try:process.wait(3)
            except subprocess.TimeoutExpired:process.kill()
        (self.folder/'pid').unlink(missing_ok=True)
    def disconnect(self):
        self.stop();self.name='';self.error='';(self.folder/'state.json').unlink(missing_ok=True)
    def leaving(self):
        """Whether the watcher should end. Decided under the lock, so a new start never misses it."""
        with self.lock:
            if not self.wanted:self.watcher=None
            return not self.wanted
    def give_up(self,why):
        with self.lock:self.error=why;self.wanted=False
    def watch(self):
        """Keep the client running while it is wanted, and notice when you have approved it."""
        failures=0
        while not self.leaving():
            with self.lock:
                down=self.process is None or self.process.poll() is not None
                if self.process is not None and down:failures+=1;self.process=None;self.ready=False;self.url=''
            if down:
                if failures>=5:
                    if not self.signed_in():self.give_up('Spotify keeps stopping. Try connecting again.');continue
                    self.error='Spotify is not reachable. Trying again every minute.'
                # Wait outside the lock, so Disconnect and quitting never wait for this.
                if failures and self.wake.wait(min(60,2**failures)):failures=0;continue
                with self.lock:
                    if not self.wanted:continue
                    try:self.launch()
                    except SpotifyError as e:self.give_up(str(e));continue
                    except OSError:self.give_up('go-librespot could not start. In Terminal: brew reinstall go-librespot');continue
            try:self.look()
            except (SpotifyError,OSError):pass   # still starting, or busy
            if self.ready:failures=0;self.error=''
            self.wake.wait(1 if not self.ready else 5)
    def look(self):
        process=self.process
        waiting=self.call('GET','/auth/code',timeout=3) or {}
        url=waiting.get('url','');host=urllib.parse.urlparse(url)
        if not (host.scheme=='https' and host.hostname in ('spotify.com','www.spotify.com','accounts.spotify.com')):url=''
        ready=bool((self.call('GET','/',timeout=3) or {}).get('playback_ready'));name=self.name
        if ready and not name:
            name=(self.call('GET','/status',timeout=3) or {}).get('username') or ''
            name=name if len(name)<20 else 'your account'   # newer accounts have a random id for a name
        with self.lock:
            if self.wanted and process is self.process:self.url,self.ready,self.name=url,ready,name   # unless you disconnected meanwhile

    def call(self,method,path,query=None,body=None,timeout=8):
        if not self.port:raise SpotifyError(SIGNED_OUT)
        url=f'http://127.0.0.1:{self.port}{path}'+('?'+urllib.parse.urlencode(query) if query else '')
        req=urllib.request.Request(url,method=method,data=json.dumps(body or {}).encode() if method=='POST' else None,headers={'Content-Type':'application/json'} if method=='POST' else {})
        try:
            with urllib.request.urlopen(req,timeout=timeout) as r:
                raw=r.read();return json.loads(raw) if raw and r.status!=204 else None
        except urllib.error.HTTPError as e:
            code=e.code;e.close()
            if code==429:raise SpotifyError('Spotify is busy. Try again in a moment.') from None
            raise SpotifyError('Spotify could not answer that. If it keeps happening: brew upgrade go-librespot') from None
    def ask(self,path,query=None):
        if not self.signed_in():raise SpotifyError(SIGNED_OUT)
        try:answer=self.call('GET',path,query)
        except OSError:raise SpotifyError('Spotify is still starting. Try again in a moment.') from None
        if answer is None:raise SpotifyError('Spotify is still starting. Try again in a moment.')
        return answer

    # ---- finding music
    def search(self,q):
        q=str(q or '').strip()[:200]
        if not q:return []
        def one(kind,limit):
            try:return self.ask(f'/search/{kind}',{'q':q,'limit':limit}).get('items') or [],None
            except SpotifyError as e:return [],e
        with ThreadPoolExecutor(max_workers=3) as pool:
            found=list(pool.map(lambda a:one(*a),(('tracks',20),('albums',8),('playlists',8))))
        if all(error for _,error in found):raise found[0][1]
        tracks,albums,playlists=(items for items,_ in found)
        return ([self.song(t) for t in tracks]+
                [{'uri':a['uri'],'kind':'album','title':a.get('name',''),'meta':' · '.join(filter(None,[', '.join(a.get('artist_names') or []),str(a.get('year') or ''),'album'])),'duration':0,'image':picture(a.get('image_url'))} for a in albums]+
                [self.playlist(p) for p in playlists])
    def song(self,t):
        return {'uri':t['uri'],'kind':'track','title':t.get('name',''),'meta':' · '.join(filter(None,[', '.join(t.get('artist_names') or []),t.get('album_name')])),
                'duration':(t.get('duration') or 0)//1000,'image':picture(t.get('image_url') or t.get('album_cover_url'))}
    def playlist(self,p):
        count=p.get('length');owner=p.get('owner_username') or ''
        return {'uri':p['uri'],'kind':'playlist','title':p.get('name',''),'meta':' · '.join(filter(None,['Spotify' if owner=='spotify' else '','playlist',f"{count} song{'' if count==1 else 's'}" if count else ''])),'duration':0,'image':picture(p.get('image_url'))}
    def library(self):
        """What to show before you search: Liked Songs and your playlists."""
        liked={'uri':LIKED,'kind':'playlist','title':'Liked Songs','meta':'your library','duration':0,'image':None}
        return [liked]+[self.playlist(p) for p in self.ask('/library/playlists',{'limit':200}).get('items') or []]
    def liked(self):
        end=time.monotonic()+12
        while time.monotonic()<end:
            answer=self.ask('/context/tracks',{'uri':LIKED})
            if answer.get('ready'):
                uris=[t['uri'] for t in answer.get('tracks') or [] if re.fullmatch(r'spotify:track:[A-Za-z0-9]{10,40}',t.get('uri',''))][:LIKED_MOST]
                if not uris:raise SpotifyError('You have no Liked Songs yet.')
                return uris
            time.sleep(.5)
        raise SpotifyError('Your Liked Songs are taking a while. Try again in a moment.')

    # ---- a room Spotify itself can see
    def play_connect(self,uri,room):
        devices=self.ask('/connect/devices').get('devices') or []
        device=next((d for d in devices if squash(d.get('name'))==squash(room) and squash(room) and not d.get('is_self') and not d.get('is_offline')),None)
        if not device:return False
        self.call('POST','/connect/command',body={'device_id':device['id'],'endpoint':'play','uri':uri});return True

    # ---- playing on this Mac
    def play_here(self,uri,volume):
        self.ask('/status');self.call('POST','/player/volume',body={'volume':volume})
        try:self.call('POST','/player/play',body={'uri':uri},timeout=6)
        except OSError:
            self.hush();raise SpotifyError('Spotify did not start in time. Try again.') from None
    def hush(self):
        try:self.call('POST','/player/stop',timeout=3)
        except (SpotifyError,OSError):pass
    def started(self,current=lambda:True):
        """Whether the sound really began, within a few seconds."""
        end=time.monotonic()+6
        while time.monotonic()<end and current():
            now=self.now()
            if now['playing'] and now['position']>0:return True
            time.sleep(.3)
        return False
    def now(self):
        try:s=self.call('GET','/status',timeout=2) or {}
        except (OSError,SpotifyError):s={}
        t=s.get('track') or {}
        return {'playing':bool(t) and not s.get('paused') and not s.get('stopped') and not s.get('buffering'),'position':(t.get('position') or 0)/1000,'duration':(t.get('duration') or 0)/1000,
                'uri':t.get('uri',''),'title':t.get('name',''),'artist':', '.join(t.get('artist_names') or []),'album':t.get('album_name',''),'cover':picture(t.get('album_cover_url'))}
    def control(self,action,body=None):
        try:self.call('POST','/player/'+action,body=body)
        except OSError:raise SpotifyError('Spotify stopped. Choose the music again.') from None

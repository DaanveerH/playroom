"""Play Room's interface with pretend speakers: for working on the UI and taking screenshots.

    python3 scripts/demo_server.py [--port 8790] [--blueprint examples/blueprints/loft.json] [--setup six]

This is the real server.py with everything outside it replaced: speakers, music files, the spectrum (a synthetic
124 BPM beat), Spotify and downloads. Its settings live in a temporary folder. Nothing touches a real Sonos.
"""
import argparse,atexit,json,math,os,random,shutil,struct,sys,tempfile,threading,time,zlib
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT=Path(__file__).resolve().parent.parent
DATA=tempfile.mkdtemp(prefix='playroom-demo-');atexit.register(shutil.rmtree,DATA,True)
os.environ['PLAYROOM_DATA_DIR']=DATA   # before server is imported, so it never sees your settings
sys.path.insert(0,str(ROOT))
import server as s
from sonos import seconds,timestamp

RATE,BANDS,LENGTH=10,32,60*60   # one hour of spectrum, ten slices a second
LIBRARY=[{'id':i,'title':t,'folder':f,'format':k,'path':'/demo/'+i,'videoPath':'/demo/'+i if k=='MP4' else None} for i,t,f,k in (
    ('a','Sunset Session (Live)','Live Sets','MP4'),('b','Warehouse Morning Mix','Live Sets','M4A'),('c','Rooftop, Side B','Downloads','MP3'),('d','Late Night Radio 042','Downloads','FLAC'))]
HOMES={'two':['Living Room','Bedroom*'],'one':['Studio'],'six':['Living Room','Kitchen','Bedroom','Office','Bathroom','Hallway'],'same':['Bedroom','Bedroom'],'none':[],'blocked':[],'offline':[]}

def spectrum():
    """A believable house beat: kick on every beat, hats between, slow chords in the mids."""
    rng=random.Random(7);beat=60/124;out=bytearray(LENGTH*RATE*BANDS)
    for c in range(LENGTH*RATE):
        t=c/RATE;phase=(t%beat)/beat;kick=math.exp(-phase*7);hat=math.exp(-abs(phase-.5)*14)
        swell=.5+.5*math.sin(t/8);chord=.5+.5*math.sin(t*.9)
        for b in range(BANDS):
            x=b/(BANDS-1)
            v=(1.15*kick*math.exp(-x*5)+.75*chord*swell*math.exp(-((x-.42)/.2)**2)+.8*hat*math.exp(-((x-.78)/.16)**2)+.1+.12*rng.random())
            out[c*BANDS+b]=max(0,min(255,int(40+v*170)))
    return bytes(out)

def sleeve():
    """A made-up record sleeve, as a PNG."""
    n=240;rows=b''.join(b'\0'+bytes(v for x in range(n) for v in ((235,120+x//4,60) if (x-120)**2+(y-110)**2<3600 else (24,30+y//5,58+y//4))) for y in range(n))
    chunk=lambda kind,data:struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data))
    return 'image/png',b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',n,n,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(rows))+chunk(b'IEND',b'')

class Household:
    """Pretend speakers that answer the calls server.py makes. A leading speaker carries what its group plays."""
    def __init__(self,names):
        self.rooms={};self.lock=threading.RLock()
        for i,name in enumerate(names):
            pair=name.endswith('*');self.rooms[f'127.0.0.{i+1}']={'id':f'R{i}','name':name.rstrip('*'),'coordinator':f'R{i}','pair':pair,'Volume':34-i*4,'Bass':8 if not i else 0,'Treble':0,
                'Loudness':1,'mute':0,'LF':100,'RF':100,'tuned':0,'uri':'','at':0,'since':None,'title':'','meta':''}
    def discover(self):return list(self.rooms)
    def topology(self,ip):
        with self.lock:return [{'id':r['id'],'name':r['name'],'ip':ip,'coordinator':r['coordinator'],**({'pair':{'left':'L','right':'R'}} if r['pair'] else {})} for ip,r in self.rooms.items()]
    def position(self,r):return r['at']+(time.time()-r['since'] if r['since'] else 0)
    def soap(self,ip,service,action,timeout=4,**a):
        with self.lock:
            r=self.rooms[ip];group=[g for g in self.rooms.values() if g['coordinator']==r['id']]
            length=214 if 'spotify' in r['uri'] else LENGTH
            if r['since'] and self.position(r)>=length:r.update(at=0,since=None)
            if action=='SetAVTransportURI':
                uri=a['CurrentURI']
                if uri.startswith('x-rincon:'):r.update(coordinator=uri[9:],since=None)
                elif not uri.startswith('x-rincon-queue:'):r.update(uri=uri,at=0,since=None,meta='')
            elif action=='AddURIToQueue':
                song=next((i for i in SONGS if i['uri'].split(':')[-1] in a['EnqueuedURI']),SONGS[0]);r['uri']='x-sonos-spotify:'+song['uri']
                r['meta']=f"<i><title>{song['title']}</title><creator>{song['meta'].split(' · ')[0]}</creator><album>{song['meta'].split(' · ')[-1]}</album><albumArtURI>/art/{song['uri'][-3:]}</albumArtURI></i>";return {'FirstTrackNumberEnqueued':'1'}
            elif action=='Play':r['since']=r['since'] or time.time()
            elif action in ('Pause','Stop'):r.update(at=self.position(r),since=None)
            elif action=='Seek':r.update(at=seconds(a['Target']) if a['Unit']=='REL_TIME' else 0,since=time.time() if r['since'] else None)
            elif action=='BecomeCoordinatorOfStandaloneGroup':r['coordinator']=r['id']
            elif action=='DelegateGroupCoordinationTo':
                new=next(g for g in self.rooms.values() if g['id']==a['NewCoordinator']);new.update({k:r[k] for k in ('uri','at','since','meta')});r['since']=None
                for g in group:g['coordinator']=new['id']
                r['coordinator']=r['id']
            elif action=='GetTransportInfo':return {'CurrentTransportState':'PLAYING' if r['since'] else 'PAUSED_PLAYBACK' if self.position(r) else 'STOPPED'}
            elif action=='GetPositionInfo':return {'TrackURI':r['uri'],'RelTime':timestamp(self.position(r)),'TrackDuration':timestamp(length if r['uri'] else 0),'TrackMetaData':r['meta']}
            elif action=='GetMediaInfo':return {'CurrentURI':r['uri']}
            elif action=='GetGroupVolume':return {'CurrentVolume':str(round(sum(g['Volume'] for g in group)/max(1,len(group))))}
            elif action=='SetGroupVolume':
                for g in group:g['Volume']=a['DesiredVolume']
            elif action=='GetGroupMute':return {'CurrentMute':str(r['mute'])}
            elif action=='SetGroupMute':r['mute']=a['DesiredMute']
            elif action=='GetRoomCalibrationStatus':return {'RoomCalibrationAvailable':str(int(r['pair'])),'RoomCalibrationEnabled':str(r['tuned'])}
            elif action=='SetRoomCalibrationStatus':r['tuned']=a['RoomCalibrationEnabled']
            elif action in ('GetVolume','SetVolume'):
                key={'Master':'Volume'}.get(a['Channel'],a['Channel'])
                if action=='GetVolume':return {'CurrentVolume':str(r[key])}
                r[key]=a['DesiredVolume']
            elif action[:3]=='Get' and action[3:] in r:return {'Current'+action[3:]:str(r[action[3:]])}
            elif action[:3]=='Set' and action[3:] in r:r[action[3:]]=a['Desired'+action[3:]]
            return {}

SONGS=[{'uri':'spotify:'+k+':'+str(n).zfill(22),'kind':k,'title':t,'meta':m,'duration':d,'image':None} for n,(k,t,m,d) in enumerate((
    ('track','Golden Hour Drive','The Example Band · Coastlines',214),('album','Coastlines','The Example Band · 2024 · album',0),('playlist','Sunday Morning','playlist · 48 songs',0)),1)]
class Spotify:
    """Connects a moment after you ask."""
    state={'installed':True,'connected':False,'ready':False,'waiting':False,'url':'','name':'','error':''}
    def status(self):return dict(self.state)
    def start(self):self.state.update(connected=True,ready=True,name='Demo listener')
    def disconnect(self):self.state.update(connected=False,ready=False)
    def library(self):return [{'uri':s.spotify.LIKED,'kind':'playlist','title':'Liked Songs','meta':'your library','duration':0,'image':None},SONGS[2]]
    def search(self,q):return SONGS
    def liked(self):return [SONGS[0]['uri']]
    def play_connect(self,uri,name):return False
    def stop(self):pass
class Links:
    """Says what a link is without asking the internet. "list" in it gives a playlist, "gone" an error."""
    def lookup(self,url,whole=False):
        url=s.downloads.checked(url);time.sleep(.6)
        if 'gone' in url:raise ValueError('Nothing is there any more, or the link is not complete.')
        cloud=s.downloads.on_soundcloud(url);base={'url':url,'site':'SoundCloud' if cloud else 'YouTube','by':'The Example Band','image':None}
        if whole or '/sets/' in url or 'playlist' in url:return {**base,'kind':'list','title':'Coastlines, the whole record','duration':0,'video':not cloud,'count':12,'items':[{'n':i+1,'title':f'Coastlines, part {i+1}','duration':0 if cloud else 180+i*17} for i in range(12)]}
        return {**base,'kind':'one','title':'Sunset Session, live from the roof','duration':3725,'video':not cloud,'inList':'list=' in url,'preview':'preview' in url,'sizes':{'audio':{'low':23e6,'medium':60e6,'best':75e6},'video':{} if cloud else {'low':310e6,'medium':690e6,'best':1.3e9}}}
class Downloads(s.downloads.Downloader):
    """Pretends to save, at a watchable pace."""
    def save(self,job):
        for p in range(0,101,4):
            if self.stopping:break
            self.show(progress=p,message=f'{p*.75:.1f} of 75.0 MB');time.sleep(.12)
        self.show(message='Cancelled.' if self.stopping else 'Saved to your music.',ids=[] if self.stopping else ['c'])
class Spectra:
    data=None
    def get(self,key,audio):
        if self.data is None:type(self).data=spectrum()
        return {'rate':RATE,'bands':BANDS,'columns':LENGTH*RATE,'duration':LENGTH},self.data

def prepare(row,progress=None):
    file=Path(DATA)/'audio'/(row['id']+'.m4a');file.parent.mkdir(exist_ok=True);file.touch();return s.library.register(file)

def identify(path,at,duration,provider,verify=None):
    """Only synthetic results in the demo. Never run an external helper or share audio."""
    if provider=='clip':
        return {'path':'/demo/moment.wav','start':s.trackid.start_at(at,duration,24),'length':24,'extra':'Demo only. No file was exported.'}
    time.sleep(.4)
    start=s.trackid.start_at(at,duration)
    def match(t):
        song=s.trackid.recording('Afterglow (Sunset Mix)','The Example Band',offset=83+t-start)
        return {'start':t,'speed':1,'match':song}
    if verify is not None:
        return {'provider':provider,'attempts':[match(start+10 if start+22<duration else start-10)]}
    return {'provider':provider,'attempts':[match(start)],'verifySpeed':1 if provider=='shazam' else None}

def build(setup=None,plan=None):
    """Replace everything outside the server, then start its poll loop."""
    home=Household(HOMES[setup or 'two'])
    def discover():
        if setup in ('blocked','offline'):raise OSError({'blocked':s.errno.EHOSTUNREACH,'offline':s.errno.ENETUNREACH}[setup],'demo')
        return home.discover()
    s.discover,s.topology,s.sonos_soap=discover,home.topology,home.soap
    s.library.need_ffmpeg=s.downloads.need_ffmpeg=lambda:None;s.downloads.tool=lambda:'/demo/yt-dlp';s.library.prepare=prepare;s.library.scan=lambda roots:list(LIBRARY)
    s.library.find_tool=lambda name:'/demo/'+name;s.musicbox.render=lambda row,progress:(Path(row['path']).parent.mkdir(exist_ok=True),Path(row['path']).touch())
    s.finder,s.downloader,s.music,s.spectra,s.cover=Links(),Downloads(),Spotify(),Spectra(),sleeve
    s.trackid.run=identify
    s.rows=list(LIBRARY);s.config.update(roots=['/Users/you/Music'],setup='new' if setup else 'done',history=['b','a'],resume={'b':2530},bookmarks={'a':[{'time':1500,'name':'Drop'}]})
    if plan:s.HOME.write_text(plan)
    if HOMES[setup or 'two']:
        route=prepare(LIBRARY[0]);s.config.update(current=s.library.public(LIBRARY[0]),route=route)
        home.rooms['127.0.0.1'].update(uri='http://demo'+route,at=1312,since=time.time())
    threading.Thread(target=s.poll,daemon=True).start()
    return home

def handler(port):
    class Handler(s.Handler):   # no token: anyone at this Mac may look at the demo
        def allowed(self):return self.headers.get('Host') in (f'127.0.0.1:{port}',f'localhost:{port}')
    return Handler

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--port',type=int,default=8790)
    parser.add_argument('--blueprint',type=Path,default=ROOT/'examples/blueprints/loft.json')
    parser.add_argument('--starter',action='store_true',help='furnish the pretend speaker rooms automatically')
    parser.add_argument('--setup',choices=list(HOMES),help='start as a first run, with these pretend speakers')
    args=parser.parse_args();s.logging.getLogger().setLevel(s.logging.WARNING)
    build(args.setup,None if args.starter or args.setup else args.blueprint.read_text())
    s.signal.signal(s.signal.SIGTERM,lambda *_:sys.exit(0))
    print(f'Play Room demo: http://127.0.0.1:{args.port}/  (add ?tab=rooms, sound, visual, music or settings)')
    ThreadingHTTPServer(('127.0.0.1',args.port),handler(args.port)).serve_forever()

"""Play Room's interface with pretend speakers: for working on the UI and taking screenshots.

    python3 scripts/demo_server.py [--port 8790] [--blueprint examples/blueprints/loft.json]

Serves the real web/ files. Speakers, music and the spectrum are made up here (a synthetic
124 BPM beat), so nothing touches a real Sonos and no music files are needed.
"""
import argparse,json,math,random,sys,time,threading,urllib.parse
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path

ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT))
import blueprint,musicbox

RATE,BANDS,LENGTH=10,32,60*60   # one hour of spectrum, ten slices a second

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

class Demo:
    def __init__(self,plan):
        self.start=time.time()-1312;self.position=1312;self.volume=34;self.playing=True
        self.rooms=[{'id':'LIV','name':'Living Room','coordinator':'LIV','volume':34,'bass':8,'treble':1,'loudness':True,'online':True,'calibrated':False,'trueplay':False},
                    {'id':'BED','name':'Bedroom','coordinator':'BED','volume':22,'bass':0,'treble':0,'loudness':True,'online':True,'calibrated':True,'trueplay':True,'pair':{'left':'L','right':'R'},'side':'both'}]
        self.leader='LIV';self.spectrum=spectrum()
        self.library=[{'id':'a','title':'Sunset Session (Live)','folder':'Live Sets','format':'MP4','hasVideo':True},
                      {'id':'b','title':'Warehouse Morning Mix','folder':'Live Sets','format':'M4A','hasVideo':False},
                      {'id':'c','title':'Rooftop, Side B','folder':'Downloads','format':'MP3','hasVideo':False},
                      {'id':'d','title':'Late Night Radio 042','folder':'Downloads','format':'FLAC','hasVideo':False}]
        self.plan=plan if plan is not None else blueprint.automatic(self.rooms)
        self.layout={r['id']:{'place':blueprint.slug(r['name']),'first':'left'} for r in self.rooms}
        self.carols=musicbox.catalogue();self.queue=[];self.current=self.library[0]

    def play(self,row):
        self.current=next(r for r in self.library+self.carols if r['id']==row['id']);self.start=time.time();self.position=0;self.playing=True

    def state(self):
        if self.playing:
            self.position=time.time()-self.start
            if self.position>=LENGTH:
                if self.queue:self.play(self.queue.pop(0))
                else:self.position=0;self.playing=False
        names=[r['name'] for r in self.rooms if r['coordinator']==self.leader]
        return {'connected':True,'error':None,'rooms':self.rooms,'layout':self.layout,'queue':[{k:r[k] for k in ('key','id','title')} for r in self.queue],
                'selected':[r['id'] for r in self.rooms if r['coordinator']==self.leader],'groupNames':names,'leader':self.leader,
                'title':self.current['title'],'currentId':self.current['id'],'hasVideo':self.current['hasVideo'],'position':self.position,'duration':LENGTH,
                'playing':self.playing,'volume':self.volume,'muted':False,'bookmarks':[{'name':'Drop','time':1500}],'updated':time.time(),'busy':'',
                'preparation':{'active':False},'video':{'active':False},'videoOffset':0,'libraryCount':len(self.library),'download':{'active':False}}
    def act(self,a):
        name=a.get('action')
        if name=='group':
            ids=a['ids'];self.leader=self.leader if self.leader in ids else ids[0]
            for r in self.rooms:r['coordinator']=self.leader if r['id'] in ids else r['id']
            return {'message':'Playing in '+' + '.join(r['name'] for r in self.rooms if r['id'] in ids)+'.'}
        if name=='play' and not self.playing:self.start=time.time()-self.position;self.playing=True
        if name=='pause' and self.playing:self.position=time.time()-self.start;self.playing=False
        if name=='seek':self.position=max(0,min(LENGTH-1,int(a['seconds'])));self.start=time.time()-self.position
        if name=='blueprint':
            if len(a['text'].encode())>1_000_000:raise ValueError('Choose a blueprint file under 1 MB.')
            self.plan=blueprint.normalize(json.loads(a['text']))
            if a.get('keep') is not True:self.layout={r['id']:{'place':blueprint.slug(r['name']),'first':'left'} for r in self.rooms}
            return {'message':'Blueprint loaded.'}
        if name=='blueprintReset':self.plan=blueprint.automatic(self.rooms)
        if name=='place':self.layout[a['id']].update({k:a[k] for k in ('place','first') if k in a})
        if name in ('queueAdd','playFile'):
            row=next((r for r in self.library+self.carols if r['id']==a.get('id')),None)
            if not row:raise ValueError('Choose music in your library.')
            if name=='playFile':self.play(row)
            else:self.keys=getattr(self,'keys',0)+1;self.queue.insert(0 if a.get('next') is True else len(self.queue),{**row,'key':str(self.keys)})
        if name=='queueClear':self.queue.clear()
        if name in ('queuePlay','queueRemove'):
            row=next((r for r in self.queue if r['key']==a.get('key')),None)
            if not row:raise ValueError('That track is no longer in up next.')
            self.queue.remove(row)
            if name=='queuePlay':self.play(row)
        if name=='next' and self.queue:self.play(self.queue.pop(0))
        elif name in ('next','previous'):
            playlist=self.carols if self.current in self.carols else self.library
            self.play(playlist[(playlist.index(self.current)+(1 if name=='next' else -1))%len(playlist)])
        if name=='volume':
            room=next((r for r in self.rooms if r['id']==a.get('id')),None)
            if room:room['volume']=a['value']
            else:self.volume=a['value']
        if name=='tune':
            room=next(r for r in self.rooms if r['id']==a['id']);room[a['field']]=a['value']
        if name=='side':next(r for r in self.rooms if r['id']==a['id'])['side']=a['side']
        return {'ok':True}

def serve(port,plan):
    demo=Demo(plan);lock=threading.Lock()
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def send(self,raw,kind,extra=None):
            self.send_response(200);self.send_header('Content-Type',kind);self.send_header('Cache-Control','no-store')
            for k,v in (extra or {}).items():self.send_header(k,v)
            self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
        def json(self,data):self.send(json.dumps(data).encode(),'application/json')
        def do_GET(self):
            path=self.path.split('?')[0]
            if path in ('/','/index.html','/app.js','/stage.js','/season.js','/arrange.js','/home.js','/style.css'):
                f=ROOT/'web'/('index.html' if path=='/' else path[1:])
                if not f.is_file():return self.send_error(404)
                return self.send(f.read_bytes(),{'.html':'text/html','.js':'application/javascript','.css':'text/css'}[f.suffix])
            if path=='/api/state':
                with lock:data=demo.state()
                return self.json(data)
            if path=='/api/home':return self.json(demo.plan)
            if path=='/api/library':
                q=urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get('q',[''])[0].lower()
                return self.json({'items':[r for r in demo.library if q in (r['title']+' '+r['folder']).lower()],'musicBox':demo.carols})
            if path=='/api/spectrum':return self.send(demo.spectrum,'application/octet-stream',{'X-Spectrum':json.dumps({'rate':RATE,'bands':BANDS,'columns':LENGTH*RATE,'duration':LENGTH})})
            self.send_error(404)
        def do_POST(self):
            if self.path!='/api/action':return self.send_error(404)
            try:
                n=int(self.headers.get('Content-Length',0))
                if not 0<n<=6_001_024:raise ValueError('Request too large.')
                body=json.loads(self.rfile.read(n))
                if not isinstance(body,dict) or (n>16384 and body.get('action')!='blueprint'):raise ValueError('Invalid request.')
                with lock:result=demo.act(body)
                self.json(result)
            except (ValueError,KeyError,TypeError,AttributeError) as e:
                self.send_response(400);self.send_header('Content-Type','application/json');self.end_headers()
                self.wfile.write(json.dumps({'error':str(e)}).encode())
    print(f'Play Room demo: http://127.0.0.1:{port}/  (add ?tab=rooms, sound, visual or music)')
    ThreadingHTTPServer(('127.0.0.1',port),Handler).serve_forever()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--port',type=int,default=8790)
    parser.add_argument('--blueprint',type=Path,default=ROOT/'examples/blueprints/loft.json')
    parser.add_argument('--starter',action='store_true',help='Furnish the pretend speaker rooms automatically')
    args=parser.parse_args()
    serve(args.port,None if args.starter else blueprint.normalize(json.loads(args.blueprint.read_text())))

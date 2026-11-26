"""Play Room's interface with pretend speakers: for working on the UI and taking screenshots.

    python3 scripts/demo_server.py [--port 8790] [--blueprint examples/blueprints/loft.json]

Serves the real web/ files. Speakers, music and the spectrum are made up here (a synthetic
124 BPM beat), so nothing touches a real Sonos and no music files are needed.
"""
import argparse,json,math,random,sys,time
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path

ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT))
import blueprint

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
        self.plan=plan;self.start=time.time()-1312;self.volume=34;self.playing=True
        self.rooms=[{'id':'LIV','name':'Living Room','coordinator':'LIV','volume':34,'bass':8,'treble':1,'loudness':True,'online':True,'calibrated':False,'trueplay':False},
                    {'id':'BED','name':'Bedroom','coordinator':'BED','volume':22,'bass':0,'treble':0,'loudness':True,'online':True,'calibrated':True,'trueplay':True,'pair':{'left':'L','right':'R'},'side':'both'}]
        self.leader='LIV';self.spectrum=spectrum()
        self.library=[{'id':'a','title':'Sunset Session (Live)','folder':'Live Sets','format':'MP4','hasVideo':True},
                      {'id':'b','title':'Warehouse Morning Mix','folder':'Live Sets','format':'M4A','hasVideo':False},
                      {'id':'c','title':'Rooftop, Side B','folder':'Downloads','format':'MP3','hasVideo':False},
                      {'id':'d','title':'Late Night Radio 042','folder':'Downloads','format':'FLAC','hasVideo':False}]
    def state(self):
        names=[r['name'] for r in self.rooms if r['coordinator']==self.leader]
        return {'connected':True,'error':None,'rooms':self.rooms,'layout':{'LIV':{'place':'living-room','first':'left'},'BED':{'place':'bedroom','first':'left'}},
                'selected':[r['id'] for r in self.rooms if r['coordinator']==self.leader],'groupNames':names,'leader':self.leader,
                'title':self.library[0]['title'],'currentId':'a','hasVideo':True,'position':(time.time()-self.start)%LENGTH if self.playing else 1312,'duration':LENGTH,
                'playing':self.playing,'volume':self.volume,'muted':False,'bookmarks':[{'name':'Drop','time':1500}],'updated':time.time(),'busy':'',
                'preparation':{'active':False},'video':{'active':False},'videoOffset':0,'libraryCount':len(self.library),'download':{'active':False}}
    def act(self,a):
        name=a.get('action')
        if name=='group':
            ids=a['ids'];self.leader=self.leader if self.leader in ids else ids[0]
            for r in self.rooms:r['coordinator']=self.leader if r['id'] in ids else r['id']
            return {'message':'Playing in '+' + '.join(r['name'] for r in self.rooms if r['id'] in ids)+'.'}
        if name in ('play','pause'):self.playing=name=='play'
        if name=='volume':
            room=next((r for r in self.rooms if r['id']==a.get('id')),None)
            if room:room['volume']=a['value']
            else:self.volume=a['value']
        if name=='tune':
            room=next(r for r in self.rooms if r['id']==a['id']);room[a['field']]=a['value']
        if name=='side':next(r for r in self.rooms if r['id']==a['id'])['side']=a['side']
        return {'ok':True}

def serve(port,plan):
    demo=Demo(plan)
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def send(self,raw,kind,extra=None):
            self.send_response(200);self.send_header('Content-Type',kind);self.send_header('Cache-Control','no-store')
            for k,v in (extra or {}).items():self.send_header(k,v)
            self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
        def json(self,data):self.send(json.dumps(data).encode(),'application/json')
        def do_GET(self):
            path=self.path.split('?')[0]
            if path in ('/','/app.js','/home.js','/style.css'):
                f=ROOT/'web'/('index.html' if path=='/' else path[1:])
                return self.send(f.read_bytes(),{'.html':'text/html','.js':'application/javascript','.css':'text/css'}[f.suffix])
            if path=='/api/state':return self.json(demo.state())
            if path=='/api/home':return self.json(demo.plan)
            if path=='/api/library':return self.json({'items':demo.library})
            if path=='/api/spectrum':return self.send(demo.spectrum,'application/octet-stream',{'X-Spectrum':json.dumps({'rate':RATE,'bands':BANDS,'columns':LENGTH*RATE,'duration':LENGTH})})
            self.send_error(404)
        def do_POST(self):
            body=json.loads(self.rfile.read(int(self.headers.get('Content-Length',0))) or b'{}')
            self.json(demo.act(body))
    print(f'Play Room demo: http://127.0.0.1:{port}/  (add ?tab=rooms, sound, visual or music)')
    ThreadingHTTPServer(('127.0.0.1',port),Handler).serve_forever()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--port',type=int,default=8790)
    parser.add_argument('--blueprint',type=Path,default=ROOT/'examples/blueprints/loft.json')
    args=parser.parse_args()
    serve(args.port,blueprint.normalize(json.loads(args.blueprint.read_text())))

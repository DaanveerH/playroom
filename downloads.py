"""Save music (or a video) from a YouTube or SoundCloud link, with yt-dlp. Other sites it knows work too.

`lookup` says what a link is without downloading it; `Downloader` saves, one at a time, in the background.
yt-dlp and FFmpeg stay external tools. The link is always passed after `--`, so it can never be read as an
option, and your own yt-dlp settings file is ignored, so the choices here mean the same on every Mac.
"""
import json,os,re,shutil,signal,subprocess,tempfile,threading,time,urllib.parse
from identity import NAME
from pathlib import Path
from library import FFMPEG,find_tool,need_ffmpeg

FOLDER=Path.home()/'Music'/(NAME+' Downloads')
AUDIO_FORMATS=('m4a','mp3','opus','flac','wav')
QUALITIES=('low','medium','best')
MP3_QUALITY={'low':'7','medium':'4','best':'0'}          # yt-dlp's scale: 0 is best, 10 is smallest
AUDIO_CEILING={'low':80,'medium':135,'best':None}        # kbit/s of what is fetched: smaller files come from the site, not from us
VIDEO_HEIGHT={'low':480,'medium':720,'best':1080}
SIZE_LIMITS={'none':None,'50':'50M','200':'200M','1000':'1G'}
LINK=re.compile(r'^https?://[^\s]+$',re.I)
MOST=200                                                 # songs from one playlist
NAMED=60                                                 # songs whose names are looked up one by one
WAITING=20                                               # links in line
TRIES=3                                                  # YouTube refuses a download now and then, and allows the next one

def tool():
    path=find_tool('yt-dlp')
    if not path:raise RuntimeError('Saving from links needs yt-dlp. In Terminal: brew install yt-dlp')
    return path

def checked(url):
    url=str(url or '').strip()
    if not LINK.match(url):raise ValueError('Paste a full link that starts with https://')
    host=(urllib.parse.urlparse(url).hostname or '').lower()
    if host=='spotify.com' or host.endswith('.spotify.com'):raise ValueError('Spotify does not allow saving. Switch to Spotify above and search for it to play it.')
    return url

def on_soundcloud(url):
    host=(urllib.parse.urlparse(url).hostname or '').lower();return host=='soundcloud.com' or host.endswith('.soundcloud.com')

def moment(text):
    """12:30 or 1:02:30 or 90, as seconds."""
    text=str(text or '').strip()
    if not text:return None
    if not re.fullmatch(r'\d{1,5}|\d{1,3}(:[0-5]?\d){1,2}',text):raise ValueError('Write a time like 12:30 or 1:02:30.')
    return sum(int(v)*60**i for i,v in enumerate(reversed(text.split(':'))))

def explain(text):
    """yt-dlp's last words, for people."""
    lines=[l for l in text.splitlines() if 'ERROR' in l] or text.splitlines()[-1:];last=re.sub(r'^.*?ERROR:\s*(\[[^\]]+\]\s*)?([\w-]+:\s)?','',lines[-1] if lines else '').strip();low=last.lower()
    for words,say in ((('private',),'This one is private.'),(('members-only','join this channel'),'This one is for channel members only.'),(('drm',),'This one is copy protected, so it cannot be saved.'),
                      (('confirm your age','age-restricted'),'This one is age restricted, so it needs an account.'),(('not a bot','sign in to confirm'),'YouTube is asking for a sign-in right now. Try again later.'),
                      (('unsupported url',),'There is no music or video this app can find at that link.'),(('available in your country','geo'),'This one is not available in your country.'),
                      (('unavailable','404','not found','removed','does not exist'),'Nothing is there any more, or the link is not complete.'),
                      (('resolve','timed out','connection','network','unreachable'),'The site is not reachable. Check your internet connection.')):
        if any(w in low for w in words):return say
    return 'That did not work'+(': '+last[:160].rstrip('.') if last else '')+'. If it keeps happening, update yt-dlp in Settings › About.'

# ---- what is this link?
def picture(d):
    """A small cover, only from the two sites' own image servers."""
    fits=[]
    for t in (d.get('thumbnails') or [])+[{'url':d.get('thumbnail')}]:
        u=urllib.parse.urlparse(t.get('url') or '');host=u.hostname or ''
        if u.scheme=='https' and (host.endswith('.ytimg.com') or host.endswith('.sndcdn.com')):fits.append((t.get('width') or 9999,t['url']))
    return min([f for f in fits if f[0]>=200] or fits,default=(0,None))[1]

def sizes(d):
    """Roughly how big each choice is, in bytes, where the site says enough to tell."""
    seconds=d.get('duration') or 0;formats=d.get('formats') or [];rate=lambda f,k:f.get(k) or 0
    sound=[rate(f,'abr') or rate(f,'tbr') for f in formats if f.get('vcodec')=='none' and f.get('acodec')!='none' and (rate(f,'abr') or rate(f,'tbr'))]
    out={'audio':{},'video':{}}
    if not seconds or not sound:return out
    for q in QUALITIES:
        kept=[r for r in sound if not AUDIO_CEILING[q] or r<=AUDIO_CEILING[q]] or [min(sound)];out['audio'][q]=int(max(kept)*125*seconds)
        picture_=[rate(f,'vbr') or rate(f,'tbr') for f in formats if f.get('height') and f['height']<=VIDEO_HEIGHT[q] and str(f.get('vcodec','')).startswith('avc')]
        if picture_:out['video'][q]=int((max(picture_)+max(sound))*125*seconds)
    return out

def describe(d,url):
    if not isinstance(d,dict):raise ValueError('There is no music or video this app can find at that link.')
    site={'youtube':'YouTube','soundcloud':'SoundCloud'}.get(next((s for s in ('youtube','soundcloud') if str(d.get('extractor_key','')).lower().startswith(s)),''),d.get('extractor_key') or 'the web')
    base={'url':url,'site':site,'title':d.get('title') or 'Untitled','by':d.get('uploader') or d.get('channel') or '','image':picture(d),'duration':int(d.get('duration') or 0)}
    if d.get('_type')=='playlist':
        entries=[e for e in d.get('entries') or [] if e]
        if not entries:raise ValueError('That playlist is empty, or private.')
        if any(e.get('_type')=='playlist' or str(e.get('ie_key','')).endswith('Tab') for e in entries):raise ValueError('That is a whole channel. Open one video or one playlist, and paste that link.')
        def name(n,e):   # SoundCloud leaves titles out of a list. The first few addresses have the name, the rest only a number
            if not e.get('title') and '/tracks/' in (e.get('url') or ''):return f'Song {n}'
            return e.get('title') or urllib.parse.unquote(urllib.parse.urlparse(e.get('url') or '').path.rstrip('/').split('/')[-1]).replace('-',' ').strip().capitalize() or 'Untitled'
        return {**base,'kind':'list','video':site!='SoundCloud','count':d.get('playlist_count') or len(entries),'names':site=='SoundCloud' and any(not e.get('title') for e in entries),'items':[{'n':i+1,'title':name(i+1,e)[:150],'duration':int(e.get('duration') or 0)} for i,e in enumerate(entries[:MOST])]}
    if d.get('live_status') in ('is_live','is_upcoming') or d.get('is_live'):raise ValueError('This is a live stream. Save it once it has ended.')
    formats=d.get('formats') or [];part='list' in urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    return {**base,'kind':'one','video':any(f.get('height') and f.get('vcodec') not in (None,'none') for f in formats),'sizes':sizes(d),'inList':part and site=='YouTube',
            'preview':bool(formats) and all('preview' in str(f.get('format_id')) for f in formats)}

class Finder:
    """One question at a time: a newer link replaces the one still being looked up."""
    def __init__(self):self.lock=threading.Lock();self.process=None;self.asked=0
    def names(self,url):
        """The real titles and lengths in a SoundCloud set, which it only gives song by song. Whatever came in time."""
        out,_,_=self.ask(['--ignore-errors','--playlist-end',str(NAMED),'--print','%(playlist_index)s\t%(duration)s\t%(title)s','--yes-playlist'],checked(url),45,partly=True)
        found=[]
        for line in out.splitlines():
            n,length,title=(line.split('\t',2)+['',''])[:3]
            if n.isdigit() and title and title!='NA':found.append({'n':int(n),'title':title[:150],'duration':int(float(length)) if re.fullmatch(r'[\d.]+',length) else 0})
        return {'items':found}
    def lookup(self,url,whole=False):
        url=checked(url)
        out,err,code=self.ask(['-J','--flat-playlist','--playlist-end',str(MOST),'--yes-playlist' if whole else '--no-playlist'],url,60)
        if code:raise RuntimeError(explain(err))
        return describe(json.loads(out),url)
    def ask(self,options,url,seconds,partly=False):
        argv=[tool(),'--ignore-config','--no-warnings','--no-colors','--socket-timeout','15',*options,'--',url]
        with self.lock:
            self.asked+=1;mine=self.asked
            if self.process and self.process.poll() is None:self.process.kill()
            process=self.process=subprocess.Popen(argv,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        try:out,err=process.communicate(timeout=seconds)
        except subprocess.TimeoutExpired:
            process.kill();out,err=process.communicate()
            if not partly:raise RuntimeError('The site took too long to answer. Try again.') from None
        if mine!=self.asked:raise RuntimeError('Replaced by a newer link.')
        return out,err,process.returncode

# ---- saving
def command(url,kind='audio',fmt='m4a',quality='best',size='none',items=None,start=None,end=None,folder=None):
    """Build the yt-dlp command for these choices. Raises ValueError for anything unexpected."""
    url=checked(url)
    if quality not in QUALITIES:raise ValueError('Choose low, medium, or best quality.')
    if size not in SIZE_LIMITS:raise ValueError('Choose a size limit from the list.')
    if items is not None and (not isinstance(items,list) or not items or len(items)>MOST or any(type(i) is not int or not 1<=i<=MOST for i in items)):raise ValueError('Choose at least one song.')
    first,last=moment(start),moment(end)
    if last is not None and last<=(first or 0):raise ValueError('The end has to come after the start.')
    cut=first is not None or last is not None
    if cut and items is not None:raise ValueError('Only a single song or video can be cut.')
    name=('%(uploader).60B - ' if on_soundcloud(url) else '')+'%(title).150B'
    if cut:name+=f" ({(str(first or 0))}s-{str(last)+'s' if last is not None else 'end'})"
    out=['--ignore-config','-P',str(folder or FOLDER),'-o',name+' [%(id)s].%(ext)s','--no-playlist' if items is None else '--yes-playlist',
         '--newline','--no-colors','--no-mtime','--socket-timeout','20','--ffmpeg-location',str(Path(find_tool('ffmpeg') or FFMPEG).parent),'--embed-metadata',
         '--progress-template','download:RT-PROGRESS %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s',
         '--print','before_dl:RT-TITLE %(title)s','--print','after_move:RT-FILE %(filepath)s','--no-quiet','--progress']
    if items is not None:out+=['--playlist-items',','.join(map(str,sorted(set(items))))]
    if cut:out+=['--download-sections',f"*{first or 0}-{last if last is not None else 'inf'}"]
    if SIZE_LIMITS[size]:out+=['--max-filesize',SIZE_LIMITS[size]]
    if kind=='audio':
        if fmt not in AUDIO_FORMATS:raise ValueError('Choose m4a, mp3, opus, flac, or wav.')
        top=AUDIO_CEILING[quality];like={'m4a':'[ext=m4a]','opus':'[acodec=opus]'}.get(fmt,'');cap=f'[abr<={top}]' if top else ''
        # What the site already has in this format is kept as it is; only otherwise is it converted.
        picks=list(dict.fromkeys([f'ba{like}{cap}',f'ba{cap}','ba','b']))
        out+=['-f','/'.join(picks),'-x','--audio-format',fmt]
        if cut:out+=['--force-keyframes-at-cuts']   # exact to the second; for sound that costs little
        if fmt=='mp3':out+=['--audio-quality',MP3_QUALITY[quality]]
        if fmt!='wav':out+=['--embed-thumbnail','--convert-thumbnails','jpg']
    elif kind=='video':
        height=VIDEO_HEIGHT[quality]
        out+=['-f',f'bv*[height<={height}]+ba/b[height<={height}]/b','-S',f'vcodec:h264,res:{height},acodec:m4a','--merge-output-format','mp4','--remux-video','mp4']
    else:raise ValueError('Choose music, or music with video.')
    return [tool(),*out,'--',url]

class Downloader:
    """Saves links in the order they were added. `done` gets the files, and may return their library ids."""
    def __init__(self,done=None):
        self.lock=threading.RLock();self.process=None;self.done=done;self.line=[];self.stopping=False
        self.status={'active':False}

    def start(self,options):
        title=str(options.pop('title','') or 'your link')[:150];count=len(options.get('items') or []) or 1
        argv=command(**options);need_ffmpeg()
        with self.lock:
            if len(self.line)>=WAITING:raise ValueError('That is a long line already. Wait for a few to finish.')
            self.line.append({'argv':argv,'title':title,'count':count})
            if self.status.get('active'):
                self.show();return {'message':title+' is next in line.'}
            self.status={'active':True};self.show(title=title,message='Starting…',progress=0,error=None,ids=[])
            threading.Thread(target=self.work,daemon=True).start()
        return {'message':'Saving '+title+'.'}

    def show(self,**changes):
        with self.lock:self.status={**self.status,**changes,'waiting':[j['title'] for j in self.line]}

    def work(self):
        while True:
            with self.lock:
                if not self.line:
                    self.status={**self.status,'active':False,'waiting':[]};return
                job=self.line.pop(0);self.stopping=False
                self.status={'active':True,'title':job['title'],'progress':0,'message':'Starting…','error':None,'ids':[],'waiting':[j['title'] for j in self.line]}
            self.save(job)

    def save(self,job):
        files=[];error=None;tail=[];count=job['count'];at=0;code=0;refused=False;work=tempfile.mkdtemp(prefix='playroom-save-')
        # Unfinished pieces stay in a folder of their own. The archive lets another try skip what is already saved.
        argv=[job['argv'][0],'-P','temp:'+work,'--download-archive',str(Path(work)/'done.txt'),*job['argv'][1:]]
        step=lambda text:f'{at} of {count} · {text}' if count>1 else text
        try:
            FOLDER.mkdir(parents=True,exist_ok=True)
            for attempt in range(TRIES):
                if self.stopping:break
                at=len(files);tail=[];refused=False
                with self.lock:
                    self.process=subprocess.Popen(argv,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,errors='replace',bufsize=1,start_new_session=True)
                for line in self.process.stdout:
                    line=line.rstrip();refused=refused or 'HTTP Error 403' in line
                    if line.startswith('RT-TITLE '):
                        at+=1;self.show(message=step(line[9:] if count>1 else 'Starting…'),progress=round((at-1)*100/count))
                    elif line.startswith('RT-PROGRESS '):
                        done,total,guess=(int(float(x)) if x not in ('NA','None','') else 0 for x in (line.split()[1:4]+['0','0'])[:3]);total=total or guess
                        if total:
                            part=min(1,done/total);self.show(progress=min(99,round((max(0,at-1)+part)*100/count)),message=step(f'{done/1e6:.1f} of {total/1e6:.1f} MB'))
                    elif line.startswith('RT-FILE '):files.append(line[8:])
                    elif re.match(r'\[(ExtractAudio|Merger|VideoRemuxer|Metadata|EmbedThumbnail)\]',line):self.show(message=step('Finishing…'))
                    elif line:tail=(tail+[line])[-12:]
                code=self.process.wait();text='\n'.join(tail)
                if not code or self.stopping or not refused:break
                time.sleep(1.5*(attempt+1))
            if self.stopping:error=None
            elif not files and 'larger than max' in text:error='Skipped: it is larger than your size limit.'
            elif code and not files:error=explain(text)
            elif not files:error='Nothing was saved. It may already be in your music.' if 'already been downloaded' in text else explain(text)
        except Exception as e:error=str(e)
        finally:
            with self.lock:self.process=None
            shutil.rmtree(work,ignore_errors=True)
            ids=[]
            if files and self.done:
                try:ids=self.done(files) or []
                except Exception:pass
            n=len(files);message=error or ('Cancelled.' if self.stopping and not files else f'Saved {n} of {count}.' if count>1 else 'Saved to your music.')
            self.show(progress=100 if files else 0,error=error,ids=ids,message=message)

    def cancel(self,everything=False):
        """Stop the one being saved. The rest of the line goes on, unless you stop everything."""
        with self.lock:
            if everything:self.line.clear();self.show()
            process=self.process;self.stopping=self.status.get('active',False)
        if not self.stopping:return {'message':'Nothing is being saved.'}
        if not process:return {'message':'Stopped.'}   # between two tries
        try:os.killpg(process.pid,signal.SIGTERM)
        except OSError:process.terminate()
        return {'message':'Stopped.'}
    def dismiss(self):
        with self.lock:
            if not self.status.get('active'):self.status={'active':False}

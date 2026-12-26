"""Save music (or a video) from a link with yt-dlp. One download at a time, in the background.

yt-dlp and FFmpeg stay external tools. The link is always passed after `--`, so it can
never be read as an option.
"""
import os,re,shutil,signal,subprocess,threading,time
from identity import NAME
from pathlib import Path
from library import FFMPEG,find_tool,need_ffmpeg

FOLDER=Path.home()/'Music'/(NAME+' Downloads')
AUDIO_FORMATS=('m4a','mp3','opus','flac','wav')
VIDEO_FORMATS=('mp4',)
QUALITIES=('low','medium','best')
# yt-dlp's audio quality scale: 0 is best, 10 is smallest.
AUDIO_QUALITY={'low':'7','medium':'4','best':'0'}
# Tallest picture per quality. H.264 first so the built-in player stays smooth.
VIDEO_HEIGHT={'low':480,'medium':720,'best':1080}
SIZE_LIMITS={'none':None,'50':'50M','200':'200M','1000':'1G'}
LINK=re.compile(r'^https?://[^\s]+$',re.I)

def tool():
    path=shutil.which('yt-dlp',path=os.environ.get('PATH','')+':/opt/homebrew/bin:/usr/local/bin')
    if not path:raise RuntimeError('Install yt-dlp first: brew install yt-dlp')
    need_ffmpeg()
    return path

def command(url,kind='audio',fmt='m4a',quality='best',size='none',playlist=False,folder=FOLDER):
    """Build the yt-dlp command for these choices. Raises ValueError for anything unexpected."""
    url=str(url).strip()
    if not LINK.match(url):raise ValueError('Paste a full link that starts with https://')
    if quality not in QUALITIES:raise ValueError('Choose low, medium, or best quality.')
    if size not in SIZE_LIMITS:raise ValueError('Choose a size limit from the list.')
    out=['-P',str(folder),'-o','%(title).150B [%(id)s].%(ext)s','--no-playlist' if not playlist else '--yes-playlist',
         '--newline','--no-colors','--no-mtime','--ffmpeg-location',str(Path(find_tool('ffmpeg') or FFMPEG).parent),
         '--progress-template','download:RT-PROGRESS %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s',
         '--print','after_move:RT-FILE %(filepath)s']
    if SIZE_LIMITS[size]:out+=['--max-filesize',SIZE_LIMITS[size]]
    if kind=='audio':
        if fmt not in AUDIO_FORMATS:raise ValueError('Choose m4a, mp3, opus, flac, or wav.')
        out+=['-f','bestaudio/best','-x','--audio-format',fmt]
        if fmt in ('mp3','m4a','opus'):out+=['--audio-quality',AUDIO_QUALITY[quality]]
    elif kind=='video':
        if fmt not in VIDEO_FORMATS:raise ValueError('Videos are saved as mp4.')
        height=VIDEO_HEIGHT[quality]
        out+=['-f',f'bv*[height<={height}]+ba/b[height<={height}]/b','-S',f'vcodec:h264,res:{height},acodec:m4a','--merge-output-format','mp4','--remux-video','mp4']
    else:raise ValueError('Choose audio or video.')
    return [tool(),*out,'--',url]

class Downloader:
    def __init__(self,done=None):
        self.lock=threading.Lock();self.process=None;self.done=done
        self.status={'active':False}

    def start(self,options):
        with self.lock:
            if self.status.get('active'):raise ValueError('A download is already running. Wait for it, or cancel it.')
            argv=command(**options)
            FOLDER.mkdir(parents=True,exist_ok=True)
            self.status={'active':True,'progress':0,'message':'Starting…','files':[],'error':None};self.stopping=False
        threading.Thread(target=self.run,args=(argv,),daemon=True).start()
        return {'message':'Downloading. Progress appears below.'}

    def run(self,argv):
        files=[];error=None;tail=[]
        try:
            self.process=subprocess.Popen(argv,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,bufsize=1,start_new_session=True)
            for line in self.process.stdout:
                line=line.rstrip()
                if line.startswith('RT-PROGRESS '):
                    done,total,guess=(int(float(x)) if x not in ('NA','None','') else 0 for x in (line.split()[1:4]+['0','0'])[:3])
                    total=total or guess
                    if total:self.status={**self.status,'progress':min(99,round(done*100/total)),'message':f'{done/1e6:.0f} of {total/1e6:.0f} MB'}
                elif line.startswith('RT-FILE '):
                    files.append(line[8:]);self.status={**self.status,'files':files,'message':'Saved '+Path(line[8:]).stem}
                elif '[ExtractAudio]' in line or '[Merger]' in line or '[VideoRemuxer]' in line:
                    self.status={**self.status,'message':'Converting…'}
                elif line:tail=(tail+[line])[-6:]
            code=self.process.wait()
            if self.stopping:pass
            elif code and not files:
                reason=next((l for l in reversed(tail) if 'ERROR' in l or 'larger than max' in l),tail[-1] if tail else '')
                error='This link could not be downloaded. '+re.sub(r'^.*?ERROR:\s*','',reason)[:200]
            elif not files and any('larger than max' in l for l in tail):error='Skipped: the file is larger than your size limit.'
        except Exception as e:error=str(e)
        finally:
            self.process=None
            self.status={**self.status,'active':False,'progress':100 if files else self.status.get('progress',0),'error':error,
                         'message':error or (f'Saved {len(files)} files to your music.' if len(files)>1 else 'Saved to your music.' if files else 'Cancelled.')}
            if files and self.done:
                try:self.done(files)
                except Exception:pass

    def cancel(self):
        process=self.process
        if not process:return {'message':'Nothing is downloading.'}
        self.stopping=True
        try:os.killpg(process.pid,signal.SIGTERM)
        except Exception:process.terminate()
        self.status={**self.status,'cancelled':True}
        return {'message':'Download cancelled.'}

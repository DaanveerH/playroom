"""Video source preparation for the app's own native player. No external player."""
import hashlib,json,subprocess,threading
from pathlib import Path
from media import STORE
from library import FFMPEG,FFPROBE

# Codecs Apple silicon decodes in hardware. Anything else (AV1 on M1/M2, VP9) or very
# large frames are decoded in software by AVPlayer, which is slow to start and stutters.
SMOOTH_CODECS={'h264','hevc'}
MAX_SMOOTH_HEIGHT=1440

def probe(source):
    try:
        out=subprocess.check_output([FFPROBE,'-v','error','-select_streams','v:0','-show_entries','stream=codec_name,height','-of','json',str(source)],timeout=20)
        stream=(json.loads(out).get('streams') or [{}])[0]
        return stream.get('codec_name',''),int(stream.get('height') or 0)
    except Exception:return '',0

class NativeVideo:
    def __init__(self):
        self.request=0;self.requested_id=None
        self.status={'active':False,'message':''}
        self.preparing=set();self.failures={};self.probes={};self.lock=threading.RLock()

    def open(self,row):
        source=row.get('videoPath')
        if not source or not Path(source).is_file():raise ValueError('No video file is available for this music.')
        with self.lock:self.request+=1;self.requested_id=row['id']
        return {'message':'Showing video. Sound stays on Sonos.'}

    def source(self,row,prepare=False):
        source=Path(row['videoPath'])
        if not source.is_file():return {'path':None,'message':'The video file is missing.'}
        key=hashlib.sha256((str(source)+str(source.stat().st_mtime_ns)).encode()).hexdigest()[:24]
        with self.lock:
            if key not in self.probes:self.probes[key]=probe(source)
            codec,height=self.probes[key]
        light=bool(codec) and (codec not in SMOOTH_CODECS or height>MAX_SMOOTH_HEIGHT)
        if not light and source.suffix.lower() in ('.mp4','.mov','.m4v'):return {'path':str(source),'message':''}
        output=STORE/'video'/f'{key}{"-light" if light else ""}.mp4'
        if output.exists():return {'path':str(output),'message':''}
        with self.lock:
            if key in self.failures:return {'path':None,'message':self.failures[key]}
            if prepare and key not in self.preparing:
                self.preparing.add(key)
                threading.Thread(target=self.remux,args=(source,output,key,light),daemon=True).start()
            if key not in self.preparing:message='Show video to prepare this file.'
            elif light:message='Making a smooth 1080p copy of this video (one time, in the background)…'
            else:message='Preparing this video for the built-in player…'
        return {'path':None,'message':message}

    def remux(self,source,output,key,light=False):
        temp=output.with_suffix('.partial.mp4')
        try:
            output.parent.mkdir(parents=True,exist_ok=True)
            if light:
                # One-time silent 1080p copy on the hardware encoder, at low priority.
                # Long sets take a while; the original stays untouched.
                command=['/usr/bin/nice','-n','10',FFMPEG,'-nostdin','-y','-v','error','-i',str(source),'-map','0:v:0','-an','-sn','-vf','scale=-2:min(1080\\,ih)','-c:v','h264_videotoolbox','-b:v','6M','-maxrate','8M','-bufsize','12M','-movflags','+faststart',str(temp)];timeout=6*3600
            else:
                # Already hardware-friendly: repackage the existing picture without re-encoding.
                command=[FFMPEG,'-nostdin','-y','-v','error','-i',str(source),'-map','0:v:0','-an','-c:v','copy','-movflags','+faststart',str(temp)];timeout=600
            subprocess.run(command,check=True,timeout=timeout,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            temp.replace(output)
        except Exception:
            with self.lock:self.failures[key]='This video format cannot play in the built-in player.'
        finally:
            temp.unlink(missing_ok=True)
            with self.lock:self.preparing.discard(key)

"""A small frequency map of a prepared track, so the player can show what the speakers are playing.

FFmpeg draws a spectrogram straight into raw grey bytes: BANDS rows (low notes at the bottom)
by RATE columns per second. We store it column by column, so any moment is one slice.
Built once per track in the background and cached beside the prepared audio.
"""
import json,subprocess,threading
from pathlib import Path
from media import STORE
from library import FFMPEG,FFPROBE

RATE=10
BANDS=32
FOLDER=STORE/'spectrum'

class Spectrum:
    def __init__(self):
        self.lock=threading.Lock();self.building=set();self.failed={}

    def path(self,key):return FOLDER/f'{key}.bin'

    def get(self,key,audio):
        """Return (header, column-major bytes), or (None, message) while it is being built."""
        out=self.path(key)
        if out.exists():
            meta=json.loads(out.with_suffix('.json').read_text())
            return meta,out.read_bytes()
        with self.lock:
            if key in self.failed:return None,self.failed[key]
            if key not in self.building and audio and Path(audio).is_file():
                self.building.add(key)
                threading.Thread(target=self.build,args=(key,Path(audio)),daemon=True).start()
        return None,'Listening to the track…'

    def build(self,key,audio):
        try:
            duration=float(subprocess.check_output([FFPROBE,'-v','error','-show_entries','format=duration','-of','csv=p=0',str(audio)],timeout=30).strip())
            width=max(1,int(duration*RATE))
            graph=(f'[0:a]aformat=channel_layouts=mono,aresample=16000,'
                   f'showspectrumpic=s={width}x{BANDS}:legend=0:scale=log:fscale=log:color=intensity:mode=combined,format=gray')
            raw=subprocess.run(['/usr/bin/nice','-n','10',FFMPEG,'-nostdin','-v','error','-i',str(audio),'-filter_complex',graph,'-f','rawvideo','-pix_fmt','gray','-'],
                               capture_output=True,check=True,timeout=900).stdout
            if len(raw)<width*BANDS:raise RuntimeError('short spectrum')
            # Rows come top (high notes) to bottom (low notes). Store each moment's bands low to high.
            columns=bytearray(width*BANDS)
            for band in range(BANDS):
                row=raw[(BANDS-1-band)*width:(BANDS-band)*width]
                columns[band::BANDS]=row
            FOLDER.mkdir(parents=True,exist_ok=True)
            out=self.path(key);temp=out.with_suffix('.partial')
            out.with_suffix('.json').write_text(json.dumps({'rate':RATE,'bands':BANDS,'columns':width,'duration':duration}))
            temp.write_bytes(bytes(columns));temp.replace(out)   # last: its presence means both are ready
        except Exception:
            with self.lock:self.failed[key]='No visual for this track.'
        finally:
            with self.lock:self.building.discard(key)

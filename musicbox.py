"""A little mechanical orchestra. No recordings, downloads or external instruments.

Public-domain tune sources (melodies transposed, accompaniment written here):
  Songs of Service (1918), nos. 139 and 138 (the O Tannenbaum tune as My Maryland)
  Christian Song (1926), no. 111, Stille Nacht
  J. Hullah, The Song Book (1884), p. 325, Nos Galan
  Hymns and Sacred Songs (1918), no. 13, Antioch
  Good King Wenceslas: the tune of Tempus adest floridum, Piae Cantiones (1582)
"""
from array import array
from math import exp,sin,tau
import random,re,subprocess

# Each bar starts with its chord(s). A digit counts sixteenths, default one.
# Capitals from middle C, lowercase an octave higher. L, M, N are G, A, B below C, K is F sharp, - rests.
JINGLE="""C E2E2E4E2E2E4 | C E2G2C3DE8 | F/C F2F2F3FF2E2E2EE | G E2D2D2E2D4G4 |
          C E2E2E4E2E2E4 | C E2G2C3DE8 | F/C F2F2F3FF2E2E2EE | G/C G2G2F2D2C8"""
DASH="""C L2E2D2C2L6L2 | C/F L2E2D2C2M6M2 | F/G M2F2E2D2N6N2 | G/C G2G2F2D2E6L2 |
        C L2E2D2C2L6L2 | C/F L2E2D2C2M6M2 | F/G M2F2E2D2G2G2G2G2 | G/C A2G2F2D2C4-4"""
SILENT="""C G3AG2E6 | C G3AG2E6 | G d4d2B6 | C c4c2G6 |
          F A4A2c3BA2 | C G3AG2E6 | F A4A2c3BA2 | C G3AG2E6 |
          G d4d2f3dB2 | C e6c6 | C/G c2G2E2G3FD2 | C C12"""
HOLLY="""C G3FE2D2C2D2E2C2 | G/C DEFDE3DC2N2C4"""
DECK=HOLLY+'|'+HOLLY+"""| G/C D3EF2D2E3FG2D2 | C/G EKG2ABc2B2A2G4 |
          C G3FE2D2C2D2E2C2 | F/C AAAAG3FE2D2C4"""
KING="""C C4C4C4D4 | C/G C4C4L8 | F/G M4L4M4N4 | C C8C8"""
WENCESLAS=KING+'|'+KING+"""| C/G G4F4E4D4 | C E4D4C8 | F/G M4L4M4N4 | C C8C8 |
          G/C L4L4M4N4 | C/G C4C4D8 | C/G G4F4E4D4 | C/F C8F8 | C C12-4"""
JOY="""C/G c4B3A | C G6F2 | C/G E4D4 | C C6G2 | F A6A2 | G B6B2 | C c6c2 |
       C/G c2B2A2G2 | C G3FE2c2 | C/G c2B2A2G2 | C G3FE2E2 |
       C E2E2E2EF | C G6FE | G D2D2D2DE | G F6ED | C/F C2c4A2 | C/F G3FE2F2 | C/G E4D4 | C C8"""
FIR="""C C3CC4D4 | C E3EE8 | G D3EF4N4 | C D3CC4L4"""
TREE="""C -8L4 | """+FIR+'|'+FIR[:-2]+"""-2G2 | C G3EA4G4 | F G3FF4-2F2 |
          G F3DG4F4 | C F3EE4L4 | """+FIR[:-2]+'-4'

# Title, ticks/bar, quarter notes/minute, sleigh bells, verses.
BOOK=[
    ('Jingle Bells',16,68,True,[JINGLE,DASH,JINGLE]),
    ('Silent Night',12,56,False,[SILENT]*2),
    ('Deck the Halls',16,78,True,[DECK]*3),
    ('Good King Wenceslas',16,126,True,[WENCESLAS]*3),
    ('Joy to the World',8,92,True,[JOY]*3),
    ('O Christmas Tree',12,86,False,[TREE]*2),
]
SONGS={'carol-'+song[0].lower().replace(' ','-'):song for song in BOOK}
PITCH=dict(zip('LMNCDEFKGABcdef',(55,57,59,60,62,64,65,66,67,69,71,72,74,76,77)))
CHORD={'C':(36,52,55,60),'F':(41,53,57,60),'G':(43,50,55,59),'Am':(33,52,57,60),'Dm':(38,50,53,57)}
RATE=22050

def catalogue():
    return [{'id':key,'title':song[0],'folder':'Music Box','format':'M4A','hasVideo':False} for key,song in SONGS.items()]

def bars(song):
    title,meter,bpm,sleigh,verses=song
    for verse,part in enumerate(verses):
        for bar in part.split('|'):
            harmony,line=bar.split(maxsplit=1)
            notes=[(PITCH[n] if n!='-' else None,int(length or 1)) for n,length in re.findall(r'([A-Za-z-])(\d*)',line)]
            if sum(length for _,length in notes)!=meter:raise ValueError(f'{title}: bad bar {bar}')
            yield verse,harmony.split('/'),notes

def tone(voice,pitch):
    """Strike and ring. The metal tines have a bright, fast-fading inharmonic partial."""
    w=tau*440*2**((pitch-69)/12)
    if voice=='bells':
        rng=random.Random(7)
        def sample(t):
            return (.4*sin(3182*tau*t)+.3*sin(5271*tau*t)+rng.uniform(-1,1))*exp(-24*t)
        seconds=.24
    elif voice=='bass':
        def sample(t):return (sin(w*t)+.3*sin(2*w*t))*exp(-3*t)+.55*sin(340*t-6*exp(-55*t))*exp(-19*t)
        seconds=1.4
    elif voice=='felt':
        def sample(t):return (sin(w*t)+.17*sin(2*w*t))*exp(-2.8*t)
        seconds=1.5
    else:
        def sample(t):return sin(w*t)*exp(-3.6*t)+(.31*sin(2*w*t)+.27*sin(4.07*w*t)+.17*sin(6.3*w*t))*exp(-14*t)
        seconds=1.8
    attack=.028 if voice=='felt' else .004
    return [sample(i/RATE)*min(1,i/(attack*RATE)) for i in range(int(RATE*seconds))]

def mix(song,progress):
    title,meter,bpm,sleigh,verses=song
    score=list(bars(song));tick=15/bpm
    audio=[0.] * int((len(score)*meter*tick+.3)*RATE);cache={}
    def strike(voice,pitch,when,length,gain):
        key=voice,pitch
        if key not in cache:cache[key]=tone(*key)
        wave=cache[key];offset=round((.06+when*tick)*RATE)
        end=min(len(wave),round((length*tick+.055)*RATE))
        fade=min(end,round(.085*RATE))
        for i in range(end-fade):audio[offset+i]+=wave[i]*gain
        for i in range(end-fade,end):audio[offset+i]+=wave[i]*gain*(end-i)/fade
    for index,(verse,chords,notes) in enumerate(score):
        start=index*meter;cursor=0
        for pitch,length in notes:
            if pitch:
                strike('tine',pitch,start+cursor,length,.49 if not cursor else .44)
                if verse and length>=4:strike('tine',pitch+12,start+cursor+.06,length,.085)
            cursor+=length
        span=meter/len(chords)
        for j,chord in enumerate(chords):
            at=start+j*span
            bass,*keys=CHORD[chord]
            if notes[0][0] is None:continue  # anacrusis
            pulse=8 if meter!=12 else (6 if bpm<60 else 12)
            for k in range(0,int(span),pulse):
                width=min(span-k,pulse)
                strike('bass',bass if not k else bass+7,at+k,width,.22 if not k else .15)
                for i,key in enumerate(keys):
                    delay=i*(width/4 if verse%2 else .14)
                    strike('felt',key,at+k+delay,width-delay,.093)
            if sleigh:
                for k in range(0,int(span),4):strike('bells',0,at+k,2,.066 if not k else .046)
        progress(round(75*(index+1)/len(score)))
    first=score[0][2][0]
    if first[0] is None:del audio[:round(first[1]*tick*RATE)]  # start on the pickup
    return array('f',audio)

def render(row,progress):
    import library
    from pathlib import Path
    out=Path(row['path'])
    if out.is_file():return
    out.parent.mkdir(parents=True,exist_ok=True)
    temp=out.with_suffix('.partial.m4a')
    samples=mix(SONGS[row['id']],progress)
    gain=.72/max(max(samples),-min(samples))
    graph=(f'volume={gain},asplit[l][r];[l]aecho=1:1:41|83|137:0.12|0.08|0.04[left];'
           '[r]aecho=1:1:53|97|151:0.12|0.08|0.04[right];[left][right]join=inputs=2:channel_layout=stereo')
    try:
        subprocess.run([library.FFMPEG,'-nostdin','-v','error','-y','-f','f32le','-ar',str(RATE),'-ac','1','-i','pipe:0',
                        '-filter_complex',graph,'-ar','44100','-c:a','aac','-b:a','192k','-movflags','+faststart',str(temp)],
                       input=samples.tobytes(),check=True,timeout=60)
        temp.replace(out)
    finally:temp.unlink(missing_ok=True)

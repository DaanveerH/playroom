"""Local, loopback-only Sonos control. Audio is served separately by media.py.
With no Sonos on the network, this Mac is the speaker (local.py)."""
import os,re,json,time,subprocess,errno,secrets,threading,socket,concurrent.futures,urllib.parse,urllib.request,hashlib,atexit,shutil,logging,signal,sys
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from xml.sax.saxutils import escape
from sonos import soap as sonos_soap,discover,topology,seconds,timestamp
from media import STORE
import library,musicbox
from video import NativeVideo
import downloads
import blueprint
from identity import APP,CONTROL_PORT,AUDIO_PORT
import local
from spectrum import Spectrum
import spotify
import trackid
import mixdesk
import decisions
STORE.mkdir(parents=True,exist_ok=True)
CONFIG=STORE/'settings.json';RUNTIME=STORE/'runtime.json'
DEFAULTS={'roots':[str(Path.home()/x) for x in ['Music']], 'selected':[], 'bookmarks':{}, 'known':[], 'leader':None, 'queue':[]}
FRESH=not CONFIG.exists() and not (STORE/'home.json').exists()   # a first run: show setup
def read_config():
    """Saved settings over the defaults. A damaged file is set aside, so the app still opens."""
    try:saved=json.loads(CONFIG.read_text())
    except FileNotFoundError:saved={}
    except ValueError:saved=None
    if not isinstance(saved,dict):CONFIG.replace(CONFIG.with_suffix('.json.bad'));saved={}
    return {**DEFAULTS,**saved}
config=read_config()
config.setdefault('setup','new' if FRESH else 'done')
lock=threading.RLock();commands=threading.Lock();scans=threading.Lock();preparations=threading.Lock();state={'connected':False,'rooms':[],'error':'Looking for speakers…'}
rows=[];busy='';devices=[];token=secrets.token_urlsafe(32);last_discovery=float("-inf");discovery_lock=threading.RLock();volume_set_at=0.0;grouped_at=0.0;acted_at=0.0
poked=threading.Event()   # something was pressed: look at the speakers soon
misses=0             # polls in a row that found no speaker
preparation={'active':False}
discovery='searching'   # searching, found, none, blocked (Local Network is off) or offline
scanning=False          # the first look through the music folders
mac=local.Mac()
carols=[{**r,'path':str(STORE/'musicbox'/(r['id']+'.m4a'))} for r in musicbox.catalogue()]
transport_version=0  # Ignore poll samples spanning a manual transport change.
stop_version=0       # Pauses and stops so far. Music still being prepared when one arrives must not start.

class Cancelled(Exception):pass

def track(identity):
    return next((r for r in (carols if identity in musicbox.SONGS else rows) if r['id']==identity),None)

def queue_rows():
    """Up next. Each entry has its own key, so a button always means the entry it was drawn for."""
    titles={r['id']:r['title'] for r in rows+carols} if config.get('queue') else {}
    return [{**q,'title':titles[q['id']]} for q in config.get('queue',[]) if q['id'] in titles]

def set_queue(entries):
    config['queue']=[{'key':q['key'],'id':q['id']} for q in entries]
    save()

def queue_action(name,a):
    entries=list(config.get('queue',[]))   # all of it: tracks on a drive that is not connected stay in line
    if name=='queueAdd':
        identity=a.get('id')
        if not isinstance(identity,str) or not track(identity):raise ValueError('Choose music in your library.')
        entries.insert(0 if a.get('next') is True else len(entries),{'key':secrets.token_hex(6),'id':identity})
    elif name=='queueClear':entries=[]
    else:
        entry=next((q for q in entries if q['key']==a.get('key')),None)
        if not entry:raise ValueError('That track is no longer in up next.')
        if name=='queuePlay':return start_playback(entry['id'],entry=entry['key'])
        entries.remove(entry)
    set_queue(entries)
    return {'ok':True}

def advance():
    """Start the head of up next. It leaves the list when it plays (play_file), so a failure loses nothing."""
    entries=queue_rows()
    if entries:return start_playback(entries[0]['id'],entry=entries[0]['key'])

def ran_out(before,after):
    # A playing local file reached its end, then the same transport reset to zero.
    if not before or before['transport']!='PLAYING' or not before.get('currentId'):return False
    if any(before.get(k)!=after.get(k) for k in ('leader','version')):return False
    if after.get('currentId')!=before['currentId'] and not after.get('empty'):return False   # empty: a stopped speaker that names no track
    if after['transport']!=('PAUSED_PLAYBACK' if after.get('local') else 'STOPPED'):return False
    elapsed=after['updated']-before['updated']
    remaining=before['duration']-before['position']
    return (0<elapsed<=30 and before['position']>0 and after['position']==0
            and 0<=remaining<=min(6,elapsed+1.5))


def soap(ip,service,action,**args):
    # One call shape for every speaker; this Mac answers for itself.
    return mac.soap(action,**args) if ip==local.DEVICE['ip'] else sonos_soap(ip,service,action,**args)

def on_mac():return any(d.get('local') for d in devices)

def exact_position(pos):
    exact=pos.get('PositionExact')
    return float(exact) if isinstance(exact,(int,float)) else seconds(pos.get('RelTime'))

def video_snapshot():
    d=leader();sampled=time.time()
    pos=soap(d['ip'],'AVTransport','GetPositionInfo',InstanceID=0)
    sampled=(sampled+time.time())/2
    transport=soap(d['ip'],'AVTransport','GetTransportInfo',InstanceID=0)
    route=urllib.parse.urlparse(pos.get('TrackURI','')).path
    identity=config.get('current',{}).get('id') if route==config.get('route') else None
    return {'id':identity,'position':exact_position(pos),'playing':transport.get('CurrentTransportState')=='PLAYING','sampled':sampled}

video=NativeVideo()

def start_playback(identity,with_video=False,entry=None,resume=False):
    global preparation,transport_version,spotify_plays
    row=track(identity)
    if not row:raise ValueError('This file is no longer in your library. Refresh music.')
    if with_video and not row.get('videoPath'):raise ValueError('This music has no video file.')
    library.need_ffmpeg()
    target=dict(leader())
    if not preparations.acquire(blocking=False):raise ValueError('Audio is already being prepared. Please wait for the progress below.')
    transport_version+=1;spotify_plays+=1;asked=stop_version
    at=config.get('resume',{}).get(identity,0) if resume else 0
    preparation={'active':True,'id':identity,'title':row['title'],'progress':0,'error':None}
    def work():
        global preparation
        try:
            play_file(identity,target,asked,entry)
            if at and asked==stop_version:
                with commands:soap(target['ip'],'AVTransport','Seek',InstanceID=0,Unit='REL_TIME',Target=timestamp(at))
            if with_video:video.open(row)
            preparation={**preparation,'active':False,'progress':100}
        except Cancelled:preparation={'active':False}
        except Exception as e:preparation={**preparation,'active':False,'error':str(e)}
        finally:preparations.release()
    threading.Thread(target=work,daemon=True).start()
    return {'message':'Preparing '+row['title']+'. Progress appears below.','preparing':True}

def save():
    with lock:
        tmp=CONFIG.with_suffix('.tmp');tmp.write_text(json.dumps(config,indent=2));tmp.replace(CONFIG)

def remember_rooms():
    if config.get('fallback'):return   # standing in for a speaker that went missing: not your choice
    profiles=config.setdefault('places',{})
    ids=[d['id'] for d in devices] or config['selected']
    if ids:
        key=config.get('place') or sorted(ids)[0]
        profiles[key]={'rooms':ids,'selected':list(config['selected']),'leader':config['leader']}

def use_household(found):
    # Remember the choice for each place. Reconnecting never changes playback or grouping.
    remember_rooms()
    ids={d['id'] for d in found}
    profiles=config.setdefault('places',{})
    match=max(profiles, key=lambda k:len(ids & set(profiles[k]['rooms'])),default=None)
    profile=profiles.get(match,{})
    if not ids & set(profile.get('rooms',[])):profile={};match=None
    selected=[i for i in profile.get('selected',[]) if i in ids]
    config['fallback']=bool(profile.get('selected')) and len(selected)<len(profile['selected'])
    if not selected:
        first=found[0]
        selected=[d['id'] for d in found if d['coordinator']==first['coordinator']]
    config['selected']=selected
    config['leader']=profile.get('leader') if profile.get('leader') in selected else next(d['coordinator'] for d in found if d['id'] in selected)
    config['place']=match or sorted(ids)[0]

def look_around():
    """Ask the network for speakers. macOS refuses with "no route to host" when Local Network access is off."""
    global discovery
    try:found=discover();discovery='none'
    except OSError as e:
        found=[];discovery={errno.EHOSTUNREACH:'blocked',errno.EPERM:'blocked',errno.EACCES:'blocked'}.get(e.errno,'offline')
        logging.info('discovery=%s errno=%s',discovery,e.errno)
    return found

def refresh_devices(force=False):
    global devices,last_discovery,discovery,misses
    with discovery_lock:
        candidates=list(config['known'])
        def probe(ips):
            # Stale addresses must not hold up discovery on a different network.
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
                futures=[pool.submit(topology,ip) for ip in dict.fromkeys(ips)]
                for f in concurrent.futures.as_completed(futures):
                    try:
                        result=f.result()
                        if result:return result
                    except Exception:pass
            return []
        if force or not candidates:
            last_discovery=time.monotonic()
            found=probe(look_around()) or probe(candidates)
        else:
            found=probe(candidates)
            if not found and time.monotonic()-last_discovery>8:
                last_discovery=time.monotonic();found=probe(look_around())
        misses=0 if found else misses+1
        # One lost reply is not a lost home. Keep the rooms for a few tries before this Mac takes over.
        if not found and not force and devices and not on_mac() and misses<4:return
        if found:discovery='found'
        else:
            # No Sonos here: this Mac plays. Sonos addresses are kept for the way home.
            found=[dict(local.DEVICE)]
        use_household(found)
        devices=found
        if not on_mac():config['known']=[d['ip'] for d in found]
        remember_rooms();save()

def leader():
    selected=[d for d in devices if d['id'] in config['selected']]
    d=next((d for d in selected if d['id']==config['leader']),selected[0] if selected else None)
    if not d:raise ValueError('Choose at least one available speaker.')
    return next((r for r in devices if r['id']==d['coordinator']),d)

def read_room(d):
    result=dict(d)
    try:
        ip=d['ip'];result['volume']=int(soap(ip,'RenderingControl','GetVolume',InstanceID=0,Channel='Master')['CurrentVolume'])
        result['bass']=int(soap(ip,'RenderingControl','GetBass',InstanceID=0)['CurrentBass'])
        result['treble']=int(soap(ip,'RenderingControl','GetTreble',InstanceID=0)['CurrentTreble'])
        result['loudness']=soap(ip,'RenderingControl','GetLoudness',InstanceID=0,Channel='Master')['CurrentLoudness']=='1'
        result['online']=True;result['calibrated']=False;result['trueplay']=False
        if d.get('pair'):
            left,right=(int(soap(ip,'RenderingControl','GetVolume',InstanceID=0,Channel=c)['CurrentVolume']) for c in ('LF','RF'))
            result['side']='left' if left and not right else 'right' if right and not left else 'both'
        try:
            cal=soap(ip,'RenderingControl','GetRoomCalibrationStatus',InstanceID=0)
            result['calibrated']=cal.get('RoomCalibrationAvailable')=='1';result['trueplay']=cal.get('RoomCalibrationEnabled')=='1'
        except Exception:pass
    except Exception:result['online']=False
    return result

SETTLE=1.5   # seconds a speaker may take to report what it was just told
def acted(**changes):
    """Show what a control did now, instead of after the next poll."""
    global state,acted_at
    acted_at=time.time();state={**state,**changes,'updated':acted_at};poked.set()

def poll():
    global state,busy,last_discovery,cover_url
    previous=None
    while True:
        try:
            if not devices:refresh_devices(force=True)
            elif not on_mac():refresh_devices()
            elif not mac.playing and time.monotonic()-last_discovery>8:
                # On this Mac: look for Sonos now and then, off to the side, never while it plays.
                last_discovery=time.monotonic();threading.Thread(target=refresh_devices,kwargs={'force':True},daemon=True).start()
            d=leader();ip=d['ip'];started=time.time();version=transport_version
            with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
                fs=[pool.submit(soap,ip,'AVTransport','GetTransportInfo',InstanceID=0),pool.submit(soap,ip,'AVTransport','GetPositionInfo',InstanceID=0),pool.submit(soap,ip,'GroupRenderingControl','GetGroupVolume',InstanceID=0),pool.submit(soap,ip,'GroupRenderingControl','GetGroupMute',InstanceID=0)]
                room_states=list(pool.map(read_room,devices))
                transport,pos,vol,mute=[f.result() for f in fs]
            route=urllib.parse.urlparse(pos.get('TrackURI','')).path
            current=config.get('current',{}) if route==config.get('route') else {}
            now=playing_now(pos,ip) if not current else {'title':'','artist':'','album':'','cover':''}
            title=current.get('title') or now['title'] or 'Choose something to play'
            from_spotify=pos.get('TrackURI','').startswith('x-sonos-spotify:')
            if grouped_at>started:time.sleep(.3);continue  # rooms changed while reading; read again
            if acted_at>started:time.sleep(.1);continue    # a control was pressed while reading
            if volume_set_at>started:
                # A volume change landed while we were reading; keep it rather than snapping back.
                newer={r['id']:r for r in state.get('rooms',[])}
                room_states=[{**r,**{k:newer[r['id']][k] for k in ('volume','side') if k in newer.get(r['id'],{})}} for r in room_states]
                vol={'CurrentVolume':state.get('volume',vol['CurrentVolume'])}
            cover_url=now['cover']
            playing=state.get('playing',False) if started-acted_at<SETTLE else transport.get('CurrentTransportState')=='PLAYING'
            state={'connected':True,'error':None,'source':'spotify' if from_spotify else 'local' if current else 'other' if route else '','artist':now['artist'],'album':now['album'],'cover':hashlib.sha256(now['cover'].encode()).hexdigest()[:16] if now['cover'] else '','rooms':room_states,'layout':layout(room_states),'selected':config['selected'],'leader':d['id'],'title':title,'currentId':current.get('id'),'hasVideo':any(r['id']==current.get('id') and r.get('videoPath') for r in rows),'position':exact_position(pos),'duration':seconds(pos.get('TrackDuration')),'playing':playing,'volume':int(vol['CurrentVolume']),'muted':mute.get('CurrentMute')=='1','bookmarks':config['bookmarks'].get(current.get('id'),[]),'updated':time.time()}
            sample={**state,'transport':transport.get('CurrentTransportState'),'local':d.get('local'),'version':version,'empty':not route}
            remember_place(sample)
            if ran_out(previous,sample):
                with commands:
                    if version==transport_version and leader()['id']==d['id'] and not preparations.locked():
                        try:advance()
                        except ValueError as e:logging.info('Queue waiting: %s',e)
            if sample['transport']!='TRANSITIONING':previous=sample   # a speaker may pass through this on its way to stopped
        except Exception as e:
            previous=None
            state={**state,'connected':False,'rooms':[],'selected':[],'error':str(e),'updated':time.time()}
            if time.monotonic()-last_discovery>15:
                try:refresh_devices(force=True)
                except Exception:pass
        if poked.wait(2):poked.clear();time.sleep(.3)

LONG=15*60   # tracks at least this long remember where you stopped
place_saved=0.0
def remember_place(s,now=False):
    """Where you are in a long set, saved now and then, so it can be picked up later."""
    global place_saved
    identity=s.get('currentId')
    if not identity or s.get('duration',0)<LONG or not (now or s.get('playing')):return
    if not now and time.monotonic()-place_saved<15:return
    place_saved=time.monotonic();places=config.setdefault('resume',{});places.pop(identity,None)
    if 60<s['position']<s['duration']-60:places[identity]=int(s['position'])
    while len(places)>200:places.pop(next(iter(places)))
    save()

def downloaded(files):
    """Saved music joins the library right away. Returns its library ids, so it can be played from there."""
    global rows
    folder=downloads.FOLDER
    if not any(folder==Path(r) or Path(r) in folder.parents for r in config['roots']):config['roots'].append(str(folder));save()
    with scans:rows=library.scan(list(config['roots']))
    saved={str(Path(f).resolve()) for f in files}
    return [r['id'] for r in rows if str(Path(r['path']).resolve()) in saved]

# ---- the free programs this app uses, installed and updated through Homebrew when you ask
HELPERS=('yt-dlp','ffmpeg','go-librespot')
helper={'name':'','busy':False,'error':'','done':''}
def get_helper(a):
    global helper
    name=a.get('name');brew=library.find_tool('brew')
    if name not in HELPERS:raise ValueError('Unknown helper.')
    if not brew:raise ValueError('This needs Homebrew. Get it at brew.sh, then try again.')
    with lock:
        if helper['busy']:raise ValueError('One at a time: still working on '+helper['name']+'.')
        helper={'name':name,'busy':True,'error':'','done':''}
    verb='upgrade' if library.find_tool(name) else 'install'
    def work():
        global helper
        try:
            r=subprocess.run([brew,verb,name],capture_output=True,text=True,timeout=1200,env={**os.environ,'PATH':str(Path(brew).parent)+':/usr/bin:/bin:/usr/sbin:/sbin','HOMEBREW_NO_ENV_HINTS':'1','NONINTERACTIVE':'1'})
            error='' if r.returncode==0 else f'Homebrew could not {verb} {name}. In Terminal, try: brew {verb} {name}'
        except (OSError,subprocess.SubprocessError):error=f'Homebrew took too long. In Terminal, try: brew {verb} {name}'
        helper={'name':name,'busy':False,'error':error,'done':'' if error else ('is up to date' if verb=='upgrade' else 'is installed')}
    threading.Thread(target=work,daemon=True).start()
    return {'message':('Updating ' if verb=='upgrade' else 'Installing ')+name+'. This can take a minute.'}

finder=downloads.Finder();namer=downloads.Finder()
downloader=downloads.Downloader(done=downloaded)
spectra=Spectrum()
music=spotify.Spotify(STORE/'spotify')
spotify_plays=0   # so an older choice stops adding songs once you choose something else

def play_spotify(uri,uris=None):
    """Play a Spotify song, album, playlist or your Liked Songs in the rooms you chose.
    Sonos streams it through the account linked in the Sonos app; failing that, through Spotify Connect.
    `uris` are the songs behind Liked Songs, looked up beforehand because that can take a while."""
    global spotify_plays,transport_version,stop_version
    if uri!=spotify.LIKED:spotify.parse_uri(uri);uris=[uri]
    if not uris:raise ValueError('Choose a Spotify song, album or playlist.')
    d=leader();name=d['name']
    spotify_plays+=1;transport_version+=1;stop_version+=1   # a file still being prepared, or up next, must not take over
    if d.get('local'):
        mac.playing=False;mac.tune_out();music.play_here(uri,0 if mac.muted else mac.volume);mac.tune_in(music)
        threading.Thread(target=confirm_here,args=(spotify_plays,stop_version),daemon=True).start()
        return {'message':'Playing on this Mac from Spotify.'}
    failure=None;known=config.get('spotifyService')
    for service in ([known] if known else [])+[s for s in (2311,3079) if s!=known]:   # Spotify's number differs by region
        try:
            # Added after what was already in the Sonos queue, and played from there: nothing of yours is cleared.
            first=enqueue(d,uris[0],service)
            soap(d['ip'],'AVTransport','SetAVTransportURI',InstanceID=0,CurrentURI='x-rincon-queue:'+d['id']+'#0',CurrentURIMetaData='')
            soap(d['ip'],'AVTransport','Seek',InstanceID=0,Unit='TRACK_NR',Target=first)
            soap(d['ip'],'AVTransport','Play',InstanceID=0,Speed=1)
        except RuntimeError as e:failure=e;continue
        config['spotifyService']=service;save()
        if uris[1:]:threading.Thread(target=enqueue_rest,args=(d,uris[1:],service,spotify_plays),daemon=True).start()
        return {'message':'Playing on '+name+' from Spotify.'}
    try:seen=uri!=spotify.LIKED and music.play_connect(uri,name)
    except (spotify.SpotifyError,OSError):seen=False
    if seen:return {'message':'Playing on '+name+' from Spotify.'}
    raise RuntimeError(f'{name} could not play this. In the Sonos app, add Spotify under Settings › Services, then try again.') from failure

def confirm_here(play,stops):
    """Spotify may accept a song and then refuse the sound. Say so, unless you have moved on or paused."""
    global preparation
    current=lambda:(spotify_plays,stop_version)==(play,stops) and mac.radio is music
    if music.started(current) or not current():return
    with commands:
        if current():mac.tune_out();mac.playing=False;preparation={'active':False,'error':spotify.REFUSED}

def enqueue(d,uri,service):
    enqueued,metadata=spotify.queue_metadata(uri,service)
    answer=soap(d['ip'],'AVTransport','AddURIToQueue',InstanceID=0,EnqueuedURI=enqueued,EnqueuedURIMetaData=metadata,DesiredFirstTrackNumberEnqueued=0,EnqueueAsNext=0)
    return int(answer.get('FirstTrackNumberEnqueued') or 1)

def enqueue_rest(d,uris,service,mine):
    for uri in uris:
        if mine!=spotify_plays:return
        try:enqueue(d,uri,service)
        except Exception as e:logging.info('Spotify queue stopped: %s',type(e).__name__);return

COVER_LIMIT=5_000_000
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):return None   # a speaker names the cover; it may not send us somewhere else
NO_REDIRECTS=urllib.request.build_opener(NoRedirect)
def playing_now(pos,ip):
    """Title, artist, album and cover from what a speaker says it is playing."""
    from xml.etree import ElementTree as E
    try:found={x.tag.split('}')[-1]:(x.text or '').strip() for x in E.fromstring(pos.get('TrackMetaData','')).iter()}
    except E.ParseError:found={}
    art=found.get('albumArtURI','')
    if art.startswith('/') and not art.startswith('//') and ip!=local.DEVICE['ip']:art=f'http://{ip}:1400{art}'
    return {'title':found.get('title',''),'artist':found.get('creator',''),'album':found.get('album',''),'cover':art if art.startswith(('http://','https://')) else ''}

def cover():
    """The cover of what is playing. The page may only ask for the current one, never for an address."""
    if not cover_url:return None
    with NO_REDIRECTS.open(cover_url,timeout=6) as r:
        kind=r.headers.get_content_type();data=r.read(COVER_LIMIT+1)
    if kind not in ('image/jpeg','image/png','image/webp','image/gif') or len(data)>COVER_LIMIT:return None
    return kind,data
cover_url=''

def by_id(identity):return next((d for d in devices if d['id']==identity),None)

def settle(check,timeout=4):
    # Speakers take a moment to agree on a new grouping.
    end=time.monotonic()+timeout
    while True:
        try:
            refresh_devices()
            if check():return True
        except Exception:pass
        if time.monotonic()>=end:return False
        time.sleep(.3)

def transport(d):
    try:return soap(d['ip'],'AVTransport','GetTransportInfo',InstanceID=0).get('CurrentTransportState','')
    except Exception:return ''

def hand_over(old,new):
    """Move what is playing from one room to another without restarting it."""
    if new['coordinator']!=old['id']:
        soap(new['ip'],'AVTransport','SetAVTransportURI',InstanceID=0,CurrentURI='x-rincon:'+old['id'],CurrentURIMetaData='')
        settle(lambda:(by_id(new['id']) or {}).get('coordinator')==old['id'],3)
    try:
        soap(old['ip'],'AVTransport','DelegateGroupCoordinationTo',InstanceID=0,NewCoordinator=new['id'],RejoinGroup=0)
    except Exception:
        # Speakers that cannot hand over: start the same music at the same moment instead.
        media=soap(old['ip'],'AVTransport','GetMediaInfo',InstanceID=0);pos=soap(old['ip'],'AVTransport','GetPositionInfo',InstanceID=0)
        playing=transport(old) in ('PLAYING','TRANSITIONING')
        soap(new['ip'],'AVTransport','BecomeCoordinatorOfStandaloneGroup',InstanceID=0)
        soap(new['ip'],'AVTransport','SetAVTransportURI',InstanceID=0,CurrentURI=media['CurrentURI'],CurrentURIMetaData=media.get('CurrentURIMetaData',''))
        if seconds(pos.get('RelTime')):soap(new['ip'],'AVTransport','Seek',InstanceID=0,Unit='REL_TIME',Target=pos['RelTime'])
        if playing:soap(new['ip'],'AVTransport','Play',InstanceID=0,Speed=1)
        try:soap(old['ip'],'AVTransport','Pause',InstanceID=0)
        except Exception:pass

def group(ids):
    """Listen in exactly these rooms. The music follows you; rooms you leave go quiet."""
    global state,grouped_at
    try:refresh_devices()
    except Exception:pass
    if not ids or not set(ids)<={d['id'] for d in devices}:raise ValueError('Choose available speakers.')
    selected=[d for d in devices if d['id'] in ids]
    old=leader()
    if old['id'] in ids:coord=old
    else:
        # Prefer a room that is already playing along, so nothing audibly restarts.
        coord=next((d for d in selected if d['coordinator']==old['id']),selected[0])
        moving=transport(old) in ('PLAYING','TRANSITIONING')
        if not moving and transport(coord) not in ('PLAYING','TRANSITIONING'):
            try:moving=bool(soap(old['ip'],'AVTransport','GetMediaInfo',InstanceID=0).get('CurrentURI'))
            except Exception:moving=False
        if moving:hand_over(old,coord)
        elif coord['coordinator']!=coord['id']:soap(coord['ip'],'AVTransport','BecomeCoordinatorOfStandaloneGroup',InstanceID=0)
        settle(lambda:(by_id(coord['id']) or {}).get('coordinator')==coord['id'],4)
    for d in list(devices):
        if d['id'] in ids and d['id']!=coord['id'] and d['coordinator']!=coord['id']:
            soap(d['ip'],'AVTransport','SetAVTransportURI',InstanceID=0,CurrentURI='x-rincon:'+coord['id'],CurrentURIMetaData='')
    # Rooms you switched off leave this group; other groups are left alone.
    for d in list(devices):
        if d['id'] not in ids and d['id']!=coord['id'] and d['coordinator']==coord['id']:
            soap(d['ip'],'AVTransport','BecomeCoordinatorOfStandaloneGroup',InstanceID=0)
    config['selected']=list(ids);config['leader']=coord['id'];config['fallback']=False;remember_rooms();save()
    done=lambda:all(d['coordinator']==coord['id'] for d in devices if d['id'] in ids) and not any(d['coordinator']==coord['id'] for d in devices if d['id'] not in ids)
    if not settle(done,5):raise RuntimeError('Your speakers are still switching rooms. Give them a moment, then try again.')
    names=[d['name'] for d in devices if d['id'] in ids]
    fresh={d['id']:d['coordinator'] for d in devices}
    state={**state,'leader':coord['id'],'selected':list(ids),'rooms':[{**r,'coordinator':fresh.get(r['id'],r.get('coordinator'))} for r in state.get('rooms',[])]};grouped_at=time.time()
    return {'message':'Playing in '+(' + '.join(names) if len(names)<3 else str(len(names))+' rooms')+'.'}

def set_side(identity,side):
    """Choose one speaker of a stereo pair, or both. Each speaker keeps its own channel."""
    global state,volume_set_at
    room=by_id(identity)
    if not room or not room.get('pair'):raise ValueError('This room has one speaker.')
    if side not in ('both','left','right'):raise ValueError('Choose left, right, or both.')
    soap(room['ip'],'RenderingControl','SetVolume',InstanceID=0,Channel='LF',DesiredVolume=100 if side in ('both','left') else 0)
    soap(room['ip'],'RenderingControl','SetVolume',InstanceID=0,Channel='RF',DesiredVolume=100 if side in ('both','right') else 0)
    state={**state,'rooms':[{**r,'side':side} if r['id']==identity else r for r in state.get('rooms',[])]};volume_set_at=time.time()
    return {'ok':True}

HOME=STORE/'home.json'
def load_home():
    """Your blueprint, checked. Without one, a starter layout built from your Sonos rooms.
    Personal, so it lives beside settings, never in the app or the repository."""
    try:raw=HOME.read_text()
    except FileNotFoundError:return blueprint.automatic(devices)
    except Exception as e:return {**blueprint.automatic(devices),'error':str(e)}
    try:return blueprint.normalize(json.loads(raw))
    except (ValueError,blueprint.BlueprintError) as e:return {**blueprint.automatic(devices),'error':'Your blueprint could not be used: '+str(e)}

def save_blueprint(text,keep=False):
    if not isinstance(text,str) or len(text.encode())>1_000_000:raise ValueError('Choose a blueprint file under 1 MB.')
    try:data=json.loads(text)
    except ValueError as e:raise ValueError('That file is not valid JSON: '+str(e)) from None
    plan=blueprint.normalize(data)
    # The map and what is matched to it change together, or not at all.
    before=HOME.read_bytes() if HOME.exists() else None;matches=config.get('layout')
    tmp=HOME.with_suffix('.tmp');tmp.write_text(json.dumps(data,indent=1));tmp.replace(HOME)
    try:
        if not keep:config.pop('layout',None);save()
    except Exception:
        if matches is not None:config['layout']=matches
        if before is None:HOME.unlink()
        else:tmp.write_bytes(before);tmp.replace(HOME)
        raise
    return plan

def layout(rooms):
    """Where each Sonos room sits in the blueprint, and which side of a stereo pair the
    room's first listed speaker plays (the second plays the other side)."""
    plan=load_home().get('rooms',[]);places=[p['id'] for p in plan];saved=config.get('layout',{});result={}
    squash=lambda t:re.sub(r'[\W_]','',str(t).casefold())
    used={saved.get(r['id'],{}).get('place') for r in rooms}
    for r in rooms:
        entry=dict(saved.get(r['id'],{}))
        if 'window' in entry and 'first' not in entry:entry['first']=entry.pop('window')   # older settings
        if entry.get('place') not in places and entry.get('place')!='':   # '' was chosen: not on the map
            name=squash(r['name']);same=[p['id'] for p in plan if name and name in (squash(p['id']),squash(p['name']))]
            # Two Sonos rooms with one name each get their own place, when the map has two.
            entry['place']=next((p for p in same if p not in used),None) or (same[0] if same else None) or next((p['id'] for p in plan if name and squash(p['id']) and (squash(p['id']) in name or name in squash(p['id']))),None)
            used.add(entry['place'])
        if entry.get('first') not in ('left','right'):entry['first']='left'
        result[r['id']]=entry
    return result

def draw_home(rooms):
    """Setup: a map from room names, types and rough sizes, with each Sonos room matched to its place."""
    known={d['id'] for d in devices};plan=blueprint.compose(rooms)
    if HOME.exists():shutil.copy2(HOME,HOME.with_suffix('.json.bak'))
    matches={r['sonos']:{'place':p['id'],'first':'left'} for r,p in zip(rooms,plan['rooms']) if r.get('sonos') in known}
    before=config.get('layout');config['layout']=matches
    try:save_blueprint(json.dumps(plan),keep=True)
    except Exception:
        if before is None:config.pop('layout',None)
        else:config['layout']=before
        raise
    save();return plan

def edit_rooms(a):
    """Resize, add or remove a room on the map. What plays where stays as it was."""
    home=load_home()
    if home.get('error'):raise ValueError(home['error']+' Fix the file, or go back to the starter layout, before changing rooms.')
    plan={k:v for k,v in home.items() if k!='automatic'}
    if not plan.get('rooms'):raise ValueError('Your rooms are not ready yet.')
    save_blueprint(json.dumps(blueprint.edit(plan,a)),keep=True)

def begin(row,route,target,asked,entry):
    if asked not in (None,stop_version):raise Cancelled
    if entry and not any(q['key']==entry for q in config.get('queue',[])):raise Cancelled   # taken off the list meanwhile
    d=leader()
    if target and (d['id'],d['ip'])!=(target['id'],target['ip']):raise ValueError('Your speakers changed during preparation. Choose the music again.')
    if d.get('local'):host='127.0.0.1'
    else:
        s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
        s.connect((d['ip'],1400));host=s.getsockname()[0];s.close()
    uri=f'http://{host}:{AUDIO_PORT}{route}'
    metadata='<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="0" restricted="true"><dc:title>'+escape(row['title'])+'</dc:title><upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="http-get:*:audio/mp4:*">'+escape(uri)+'</res></item></DIDL-Lite>'
    soap(d['ip'],'AVTransport','SetAVTransportURI',InstanceID=0,CurrentURI=uri,CurrentURIMetaData=metadata)
    soap(d['ip'],'AVTransport','Play',InstanceID=0,Speed=1)
    config['current']=library.public(row);config['route']=route
    acted(playing=True,source='local',currentId=row['id'],title=row['title'],artist='',album='',cover='',position=0,duration=0)
    if entry:config['queue']=[q for q in config['queue'] if q['key']!=entry]
    config['history']=[i for i in config.get('history',[]) if i!=row['id']][-19:]+[row['id']]
    save()
    return d

def play_file(identity,target=None,asked=None,entry=None):
    """Prepare a track and start it. `asked` is stop_version when it was chosen; `entry` its key in up next."""
    global busy
    row=track(identity)
    if not row:raise ValueError('This file is no longer in your library. Refresh music.')
    busy='Preparing audio…'
    try:
        def progress(value):
            global preparation
            preparation={**preparation,'progress':value}
        if identity in musicbox.SONGS:
            musicbox.render(row,progress)
            route=library.register(Path(row['path']))
        else:route=library.prepare(row,progress)
        # From here to Play nothing else may command the speakers, and a stop pressed meanwhile wins.
        with commands:d=begin(row,route,target,asked,entry)
        for attempt in range(12):
            if asked not in (None,stop_version):break
            info=soap(d['ip'],'AVTransport','GetTransportInfo',InstanceID=0)
            pos=soap(d['ip'],'AVTransport','GetPositionInfo',InstanceID=0)
            if info.get('CurrentTransportState')=='PLAYING' and seconds(pos.get('RelTime'))>0:break
            time.sleep(.5)
        else:raise RuntimeError('Audio is ready, but this Mac did not start it. Reopen Play Room, then try Play again.' if d.get('local') else 'Audio is ready, but Sonos did not start. Check the speakers, then try Play again.')
        return {'message':'Playing '+row['title']}
    finally:busy=''

# ---- what the page can ask for: one function per action. `a` is the request, `d` the leading speaker.
def relayout():
    global state
    state={**state,'layout':layout(state.get('rooms',[]))}

def rescan(change=None):
    global rows,busy
    with scans:
        busy='Finding your music…'
        try:
            if change:change()
            rows=library.scan(list(config['roots']));return {'count':len(rows)}
        finally:busy=''

def add_folder(a):
    p=Path(a['path']).expanduser().resolve()
    if not p.is_dir():raise ValueError('Choose a folder that exists.')
    def add():
        if str(p) not in config['roots']:config['roots'].append(str(p));save()
    return rescan(add)

def remove_folder(a):
    """Stop looking in a folder. The files in it are never touched."""
    if a.get('path') not in config['roots']:raise ValueError('That folder is no longer on the list.')
    def remove():config['roots']=[r for r in config['roots'] if r!=a['path']];save()
    return rescan(remove)

def reconnect(a):
    refresh_devices(force=True)
    if on_mac():
        return {'message':{'blocked':APP['name']+' may not have Local Network access. Playing through this Mac.','offline':'This Mac is not on a network. Playing through this Mac.'}.get(discovery,'No Sonos found. Playing through this Mac.')}
    return {'message':f"Found {len(devices)} Sonos room{'' if len(devices)==1 else 's'}."}

def spotify_disconnect(a):
    if mac.radio:mac.tune_out()
    music.disconnect();return {'ok':True} if a.get('quiet') else {'message':'Spotify disconnected.'}

def place(a):
    entry=config.setdefault('layout',{}).setdefault(a['id'],{})
    if a.get('place') is not None:entry['place']=str(a['place'])
    first=a.get('first',a.get('window'))
    if first in ('left','right'):entry.pop('window',None);entry['first']=first
    save();relayout()

def import_blueprint(a):
    plan=save_blueprint(a.get('text'),a.get('keep') is True);relayout()
    return {'message':f"Blueprint loaded: {len(plan['rooms'])} rooms, {len(plan['speakers'])} speakers."}

def reset_blueprint(a):
    if HOME.exists():HOME.replace(HOME.with_suffix('.json.bak'))
    config.pop('layout',None);save();relayout()
    return {'message':'Using the starter layout. Your old blueprint was kept as home.json.bak.'}

def draw(a):
    plan=draw_home(a.get('rooms'));relayout();return {'ok':True,'rooms':len(plan['rooms'])}

def edit_room(a):edit_rooms(a);relayout()

def set_setup(a):
    if a.get('value') not in ('new','done'):raise ValueError('Unknown setup step.')
    config['setup']=a['value'];save()

def choose_rooms(a):
    with discovery_lock:return group(a['ids'])

def video_status(a):
    video.status={k:v for k,v in a.items() if k in ('active','visible','ready','id','message','muted','volume','position','rate','loads','sampled','enabledAudioTracks','showMilliseconds','frameMilliseconds')}

def set_video_offset(a):config['videoOffset']=max(-5,min(5,float(a['value'])));save()

def forget_place(a):config.get('resume',{}).pop(a.get('id'),None);save()

def clear_copies(a):return {'message':'Cleared '+size_text(clear_cache())+'. Music is prepared again when you play it.'}

def simple(a,d):
    """Play, pause and stop, as the speaker knows them."""
    args={'InstanceID':0}
    if a['action']=='play':args['Speed']=1
    soap(d['ip'],'AVTransport',a['action'].capitalize(),**args)
    playing=a['action']=='play';position=state.get('position',0)
    if state.get('playing'):position+=max(0,min(10,time.time()-state.get('updated',time.time())))
    if not playing and state.get('currentId') and state.get('playing'):remember_place({**state,'position':position},now=True)
    acted(playing=playing,position=position)

def skip(a,d):
    # Local files form a predictable library playlist; Sonos services keep their own queue.
    name=a['action'];current=state.get('currentId')
    if name=='next' and config.get('queue'):
        result=advance()
        if result is not None:return result
    if name=='previous' and current and state.get('position',0)>5:
        soap(d['ip'],'AVTransport','Seek',InstanceID=0,Unit='REL_TIME',Target=timestamp(0));acted(position=0);return   # back to the start first
    if current:
        playlist=carols if current in musicbox.SONGS else rows
        index=next((i for i,r in enumerate(playlist) if r['id']==current),-1)
        if index<0:raise ValueError('Refresh your music library first.')
        return start_playback(playlist[(index+(1 if name=='next' else -1))%len(playlist)]['id'])
    soap(d['ip'],'AVTransport',name.capitalize(),InstanceID=0);acted()

def set_volume(a,d):
    global state,volume_set_at
    value=max(0,min(100,int(a['value'])))
    if a.get('id'):
        room=by_id(a['id'])
        if not room:raise ValueError('Speaker unavailable.')
        soap(room['ip'],'RenderingControl','SetVolume',InstanceID=0,Channel='Master',DesiredVolume=value)
        # Reflect the change now instead of after the next poll, so the UI doesn't snap back.
        state={**state,'rooms':[{**r,'volume':value} if r['id']==room['id'] else r for r in state.get('rooms',[])]}
    else:
        soap(d['ip'],'GroupRenderingControl','SnapshotGroupVolume',InstanceID=0)
        soap(d['ip'],'GroupRenderingControl','SetGroupVolume',InstanceID=0,DesiredVolume=value)
        state={**state,'volume':value}
    volume_set_at=time.time()

def set_mute(a,d):soap(d['ip'],'GroupRenderingControl','SetGroupMute',InstanceID=0,DesiredMute=int(bool(a['value'])))

def seek(a,d):
    pos=soap(d['ip'],'AVTransport','GetPositionInfo',InstanceID=0);duration=seconds(pos.get('TrackDuration'))
    if not duration:raise ValueError('This stream cannot seek. Choose a local music file.')
    soap(d['ip'],'AVTransport','Seek',InstanceID=0,Unit='REL_TIME',Target=timestamp(target:=max(0,min(duration-1,int(a['seconds'])))));acted(position=target)

def selected_moment(a):
    now=state
    identity=now.get('currentId')
    if not (now.get('connected') and now.get('source')=='local' and identity
            and identity==a.get('id')==config.get('current',{}).get('id') and identity not in musicbox.SONGS):
        raise ValueError('Choose a moment in the local file that is playing.')
    seconds=a.get('seconds');duration=now.get('duration') or 0
    if type(seconds) is not int or not 0<=seconds<duration:
        raise ValueError('Choose a time inside this file.')
    return seconds,duration

def identify(a):
    provider=a.get('provider')
    if provider not in ('shazam','audd','clip'):raise ValueError('Choose a recognition service.')
    if provider=='audd' and a.get('shareAudio') is not True:
        raise ValueError('Choose AudD to share an audio excerpt for this lookup.')
    # Take a snapshot under the transport lock. The network and FFmpeg never hold it.
    with commands:
        at,duration=selected_moment(a)
        route=config.get('route','')
    try:
        path=Path(json.loads(library.REGISTRY.read_text())[route]).resolve()
        if path.parent!=(STORE/'audio').resolve() or route!='/'+path.name or path.suffix!='.m4a' or not path.is_file():
            raise ValueError
    except (OSError,TypeError,KeyError,ValueError):
        raise ValueError('Play this file again to prepare its audio.') from None
    return trackid.run(path,at,duration,provider,a.get('verifySpeed'))

def add_bookmark(a,d):
    identity=state.get('currentId')
    if not identity:raise ValueError('Play a local file to save a moment.')
    if 'seconds' in a:
        pos,_=selected_moment(a)
    else:pos=seconds(soap(d['ip'],'AVTransport','GetPositionInfo',InstanceID=0)['RelTime'])
    marks=config['bookmarks'].setdefault(identity,[])
    if 'seconds' in a and any(m['time']==pos for m in marks):
        raise ValueError('A moment is already saved at this time.')
    mark={'time':pos,'name':str(a.get('name') or timestamp(pos))[:60]}
    if 'seconds' in a and isinstance(a.get('recording'),dict):
        r=a['recording']
        mark['recording']=trackid.recording(*(r.get(k) for k in ('title','artist','isrc','apple','spotify')))
        mark['name']=(mark['recording']['artist']+' — '+mark['recording']['title'])[:120]
    marks.append(mark);save()

def remove_bookmark(a,d):
    identity=state.get('currentId')
    config['bookmarks'][identity]=[m for m in config['bookmarks'].get(identity,[]) if m['time']!=a['time']];save()

def tune(a,d):
    target=by_id(a['id'])
    if not target:raise ValueError('Speaker unavailable.')
    field=a['field'];value=a['value'];ip=target['ip']
    if field in ('bass','treble'):soap(ip,'RenderingControl','Set'+field.capitalize(),InstanceID=0,**{'Desired'+field.capitalize():max(-10,min(10,int(value)))})
    elif field=='loudness':soap(ip,'RenderingControl','SetLoudness',InstanceID=0,Channel='Master',DesiredLoudness=int(bool(value)))
    elif field=='trueplay':
        if soap(ip,'RenderingControl','GetRoomCalibrationStatus',InstanceID=0)['RoomCalibrationAvailable']!='1':raise ValueError('Set up Trueplay in the Sonos phone app first.')
        soap(ip,'RenderingControl','SetRoomCalibrationStatus',InstanceID=0,RoomCalibrationEnabled=int(bool(value)))
    else:raise ValueError('Unknown sound control.')

PRESETS={'balanced':(0,0,True),'warm':(2,-1,True),'bass':(8,1,True),'voice':(-2,2,False)}
def preset(a,d):
    if a['preset'] not in PRESETS:raise ValueError('Unknown preset.')
    bass,treble,loud=PRESETS[a['preset']];failures=[]
    for r in devices:
        if r['id'] not in config['selected']:continue
        try:
            soap(r['ip'],'RenderingControl','SetBass',InstanceID=0,DesiredBass=bass)
            soap(r['ip'],'RenderingControl','SetTreble',InstanceID=0,DesiredTreble=treble)
            soap(r['ip'],'RenderingControl','SetLoudness',InstanceID=0,Channel='Master',DesiredLoudness=int(loud))
        except Exception:failures.append(r['name'])
    if failures:raise RuntimeError('Some speakers did not update: '+', '.join(failures))

ACTIONS={   # these work without a speaker
    'trackId':identify,
    **{name:(lambda a:queue_action(a['action'],a)) for name in ('queueAdd','queueRemove','queueClear','queuePlay')},
    'scan':lambda a:rescan(),'folder':add_folder,'folderRemove':remove_folder,'clearCopies':clear_copies,
    'download':lambda a:downloader.start({k:a[k] for k in ('url','title','kind','fmt','quality','size','items','start','end') if k in a}),
    'cancelDownload':lambda a:downloader.cancel(a.get('all') is True),'dismissDownload':lambda a:downloader.dismiss(),'getHelper':get_helper,
    'reconnect':reconnect,'group':choose_rooms,'side':lambda a:set_side(a['id'],a.get('side')),'place':place,
    'blueprint':import_blueprint,'blueprintReset':reset_blueprint,'drawHome':draw,'editRoom':edit_room,'setup':set_setup,
    'playFile':lambda a:start_playback(a['id'],bool(a.get('video')),resume=a.get('resume') is True),'forgetPlace':forget_place,
    'spotifyLogin':lambda a:music.start(),'spotifyDisconnect':spotify_disconnect,'spotifyPlay':lambda a:play_spotify(a.get('uri'),a.get('uris')),
    'nativeVideoStatus':video_status,'videoOffset':set_video_offset,'localAudio':lambda a:mac.tick(a,on_mac())}
SPEAKER={'play':simple,'pause':simple,'stop':simple,'next':skip,'previous':skip,'volume':set_volume,'mute':set_mute,'seek':seek,
    'bookmark':add_bookmark,'removeBookmark':remove_bookmark,'tune':tune,'preset':preset}
UNHURRIED=('trackId','download','cancelDownload','dismissDownload','getHelper','scan','folder','folderRemove','clearCopies','reconnect','spotifyLogin','spotifyDisconnect')   # may take seconds, and command no playback: they must not hold up pause

def action(a):
    global transport_version,stop_version
    name=a.get('action')
    if name in ('pause','stop','play','seek','group','reconnect'):transport_version+=1
    if name in ('pause','stop'):stop_version+=1
    if name in ACTIONS:result=ACTIONS[name](a)
    elif name in SPEAKER:result=SPEAKER[name](a,leader())
    else:raise ValueError('Unknown control.')
    return result if result is not None else {'ok':True}

def perform(a):
    """Run one request. Only things that command the speakers wait for each other."""
    if a.get('action')=='mixPrepare':return mixdesk.prepare(rows,a)
    if a.get('action')=='mixPlaylist':return mixdesk.playlist(music,a.get('uri'))
    if a.get('action') in UNHURRIED:return action(a)
    if a.get('action')=='spotifyPlay':a['uris']=music.liked() if a.get('uri')==spotify.LIKED else None
    with commands:return action(a)

# ---- prepared copies: made from your files, safe to delete, quick to find again
CACHES=('audio','video','spectrum','musicbox','mix-audio')
def cache_files():
    """Every prepared copy that is not in use right now."""
    playing=Path(config.get('route') or '-').stem;shown=str((video.status or {}).get('path') or '')
    for name in CACHES:
        for f in (STORE/name).glob('*'):
            if f.is_file() and f.stem.split('.')[0]!=playing.split('.')[0] and '.partial' not in f.name and str(f)!=shown:yield f
def cache_size():return sum(f.stat().st_size for f in cache_files())
def clear_cache():
    if preparations.locked() or mixdesk.LOCK.locked() or (video.status or {}).get('active'):raise ValueError('Wait until the music or video being prepared is ready, or hide the video first.')
    total=0
    for f in list(cache_files()):
        try:size=f.stat().st_size;f.unlink();total+=size
        except OSError:pass
    return total
def size_text(n):return f'{n/1e9:.1f} GB' if n>=1e9 else f'{round(n/1e6)} MB'

logging.basicConfig(level=logging.INFO,format='%(asctime)s %(message)s')

def setup_state():
    return {'setup':config.get('setup','done'),'discovery':discovery,'scanning':scanning,
            'trackIdClient':trackid.client(),
            'helper':helper,'tools':{'brew':bool(library.find_tool('brew')),'ffmpeg':bool(library.find_tool('ffmpeg') and library.find_tool('ffprobe')),'ytdlp':bool(library.find_tool('yt-dlp'))}}

HOSTS=(f'127.0.0.1:{CONTROL_PORT}',f'localhost:{CONTROL_PORT}')

# The page's files, listed once at the start. A request only ever picks from this list.
WEB=Path(__file__).resolve().parent/'web';TYPES={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'}
PAGES={'/'+p.name:p for p in WEB.iterdir() if p.suffix in TYPES} if WEB.is_dir() else {}
if '/index.html' in PAGES:PAGES['/']=PAGES['/index.html']

class Handler(BaseHTTPRequestHandler):
    def send_raw(self,raw,kind,headers=None):
        self.send_response(200);self.send_header('Content-Type',kind);self.send_header('Cache-Control','no-store')
        for k,v in (headers or {}).items():self.send_header(k,v)
        self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
    def log_message(self,*args):pass
    def send_json(self,data,status=200):
        raw=json.dumps(data).encode();self.send_response(status);self.send_header('Content-Type','application/json');self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
    def allowed(self):
        if self.headers.get('Host') not in HOSTS:return False
        origin=self.headers.get('Origin')
        if origin and origin not in ['http://'+h for h in HOSTS]:return False
        return secrets.compare_digest(self.headers.get('X-Playroom-Token',''),token)
    def do_GET(self):
        path=urllib.parse.urlparse(self.path)
        page=PAGES.get(path.path)
        if page:
            self.send_raw(page.read_bytes(),TYPES[page.suffix],{'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: https://*.scdn.co https://*.spotifycdn.com https://*.ytimg.com https://*.sndcdn.com; connect-src 'self'; frame-ancestors 'none'"});return
        if not self.allowed():self.send_json({'error':'Open Play Room to connect.'},403);return
        if path.path=='/api/mix':self.send_json(mixdesk.catalogue(rows));return
        if path.path=='/api/link':
            ask=urllib.parse.parse_qs(path.query)
            url=ask.get('url',[''])[0]
            try:self.send_json(namer.names(url) if ask.get('names')==['1'] else finder.lookup(url,ask.get('whole')==['1']))
            except Exception as e:self.send_json({'error':str(e)},400)
            return
        if path.path=='/api/spotify/search':
            q=urllib.parse.parse_qs(path.query).get('q',[''])[0]
            try:self.send_json({'items':music.search(q) if q.strip() else music.library()})
            except Exception as e:self.send_json({'error':str(e)},400)
            return
        if path.path=='/api/cover':
            try:found=cover()
            except Exception:found=None
            if not found:self.send_error(404);return
            self.send_raw(found[1],found[0],{'X-Content-Type-Options':'nosniff'});return
        if path.path=='/api/home':self.send_json(load_home())
        elif path.path=='/api/events':
            route=config.get('route') or ''
            try:audio=json.loads(library.REGISTRY.read_text()).get(route)
            except Exception:audio=None
            key=Path(route).stem
            if not key or not audio:self.send_json(decisions.summarize(None,None));return
            meta,data=spectra.get(key,audio)
            if meta is None:self.send_json(decisions.summarize(None,None));return
            self.send_json(decisions.summarize(meta,data));return
        elif path.path=='/api/spectrum':
            # The frequency map of what is playing now, for the player's visualizer.
            route=config.get('route') or ''
            try:audio=json.loads(library.REGISTRY.read_text()).get(route)
            except Exception:audio=None
            key=Path(route).stem
            if not key or not audio:self.send_json({'message':'Nothing to show yet.'},404);return
            meta,data=spectra.get(key,audio)
            if meta is None:self.send_json({'message':data,'route':route},202);return
            self.send_raw(data,'application/octet-stream',{'X-Spectrum':json.dumps({**meta,'route':route})})
        elif path.path=='/api/state':self.send_json({**state,'queue':queue_rows(),'busy':busy,'download':downloader.status,'preparation':preparation,'video':video.status,'videoOffset':config.get('videoOffset',0),'libraryCount':len(rows),'roots':config['roots'],'app':{'name':APP['name'],'version':APP['version']},'spotify':music.status(),**setup_state()})
        elif path.path=='/api/storage':self.send_json({'copies':size_text(cache_size())})
        elif path.path=='/api/video':
            try:
                snapshot=video_snapshot()
                row=next((r for r in rows if r['id']==snapshot['id'] and r.get('videoPath')),None)
                source=video.source(row,prepare=urllib.parse.parse_qs(path.query).get('prepare')==['1']) if row else {'path':None}
                self.send_json({**snapshot,**source,'id':row['id'] if row else None,'title':row['title'] if row else '', 'offset':config.get('videoOffset',0),'request':video.request,'requestedId':video.requested_id})
            except Exception:self.send_json({'error':'Waiting for Sonos…'},503)
        elif path.path=='/api/library':
            q=urllib.parse.parse_qs(path.query).get('q',[''])[0]
            places=config.get('resume',{});show=lambda r:{**library.public(r),'resume':places.get(r['id'],0)}
            items=[show(r) for r in library.lexical(rows,q)[:100]]
            recent=[] if q.strip() else [show(r) for r in (next((x for x in rows if x['id']==i),None) for i in reversed(config.get('history',[]))) if r][:5]
            logging.info('library-search count=%s',len(items))
            self.send_json({'items':items,'recent':recent,'musicBox':musicbox.catalogue()})
        else:self.send_error(404)
    def do_POST(self):
        if not self.allowed():self.send_json({'error':'Not authorized.'},403);return
        try:
            n=int(self.headers.get('Content-Length',0))
            if self.path!='/api/action':self.send_error(404);return
            # A nested JSON string can expand to six bytes per character on the wire.
            if not 0<n<=6_001_024:raise ValueError('Request too large.')
            a=json.loads(self.rfile.read(n))
            if not isinstance(a,dict):raise ValueError('Expected an action.')
            if n>16384 and (a.get('action')!='blueprint' or set(a)-{'action','text','keep'}
                            or type(a.get('keep',False))!=bool or not isinstance(a.get('text'),str)):
                raise ValueError('Request too large.')
            started=time.monotonic()
            operation=str(a.get('action','unknown'))
            if operation not in ('nativeVideoStatus','localAudio'):logging.info('request-start operation=%s',operation)
            result=perform(a);self.send_json(result)
            if operation not in ('nativeVideoStatus','localAudio'):logging.info('request-done operation=%s seconds=%.3f',operation,time.monotonic()-started)
        except (BrokenPipeError,ConnectionResetError):logging.warning('request-disconnected')
        except Exception as e:
            logging.warning('request-error type=%s',type(e).__name__)
            self.send_json({'error':str(e)},400)

def main():
    global rows,scanning
    def shutdown(signum,frame):
        sys.exit(0)
    signal.signal(signal.SIGTERM,shutdown)
    signal.signal(signal.SIGINT,shutdown)
    trackid.prune_clips()
    scanning=True
    def first_scan():
        global rows,scanning
        try:rows=library.scan(list(config['roots']))
        finally:scanning=False
    threading.Thread(target=first_scan,daemon=True).start()   # a large library must not hold up the window
    http=ThreadingHTTPServer(('127.0.0.1',CONTROL_PORT),Handler)
    runtime_tmp=RUNTIME.with_suffix('.tmp');runtime_tmp.write_text(json.dumps({'token':token,'port':CONTROL_PORT}));runtime_tmp.chmod(0o600);runtime_tmp.replace(RUNTIME)
    atexit.register(music.stop);music.resume()
    threading.Thread(target=poll,daemon=True).start()
    http.serve_forever()

if __name__=='__main__':main()

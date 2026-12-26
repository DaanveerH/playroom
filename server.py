"""Local, loopback-only Sonos control. Audio is served separately by media.py.
With no Sonos on the network, this Mac is the speaker (local.py)."""
import os,re,json,time,errno,secrets,threading,socket,subprocess,concurrent.futures,urllib.parse,urllib.request,hashlib,atexit,logging,signal,sys
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from xml.sax.saxutils import escape
from sonos import soap as sonos_soap,discover,topology,seconds,timestamp
from media import STORE
import library,musicbox
from video import NativeVideo
import downloads
import blueprint
from identity import CONTROL_PORT,AUDIO_PORT
import local
from spectrum import Spectrum
import spotify
STORE.mkdir(parents=True,exist_ok=True)
CONFIG=STORE/'settings.json';RUNTIME=STORE/'runtime.json'
DEFAULTS={'roots':[str(Path.home()/x) for x in ['Music']], 'selected':[], 'bookmarks':{}, 'known':[], 'leader':None, 'queue':[]}
FRESH=not CONFIG.exists() and not (STORE/'home.json').exists()   # a first run: show setup
config={**DEFAULTS,**(json.loads(CONFIG.read_text()) if CONFIG.exists() else {})}
config.setdefault('setup','new' if FRESH else 'done')
lock=threading.RLock();commands=threading.Lock();preparations=threading.Lock();state={'connected':False,'rooms':[],'error':'Looking for speakers…'}
rows=[];busy='';devices=[];token=secrets.token_urlsafe(32);last_discovery=float("-inf");discovery_lock=threading.RLock();volume_set_at=0.0;grouped_at=0.0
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
    if scanning:raise ValueError('Still finding your music. Try again in a moment.')
    entries=queue_rows()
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
    if config.get('queue') and not scanning:set_queue([])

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

def video_snapshot():
    d=leader();sampled=time.time()
    pos=soap(d['ip'],'AVTransport','GetPositionInfo',InstanceID=0)
    sampled=(sampled+time.time())/2
    transport=soap(d['ip'],'AVTransport','GetTransportInfo',InstanceID=0)
    route=urllib.parse.urlparse(pos.get('TrackURI','')).path
    identity=config.get('current',{}).get('id') if route==config.get('route') else None
    return {'id':identity,'position':seconds(pos.get('RelTime')),'playing':transport.get('CurrentTransportState')=='PLAYING','sampled':sampled}

video=NativeVideo()

def start_playback(identity,with_video=False,entry=None):
    global preparation,transport_version
    row=track(identity)
    if not row:raise ValueError('This file is no longer in your library. Refresh music.')
    if with_video and not row.get('videoPath'):raise ValueError('This music has no video file.')
    library.need_ffmpeg()
    target=dict(leader())
    if not preparations.acquire(blocking=False):raise ValueError('Audio is already being prepared. Please wait for the progress below.')
    transport_version+=1;asked=stop_version
    preparation={'active':True,'id':identity,'title':row['title'],'progress':0,'error':None}
    def work():
        global preparation
        try:
            play_file(identity,target,asked,entry)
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
    global devices,last_discovery,discovery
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
            selected=[r for r in room_states if r['id'] in config['selected']]
            group_members=[r for r in room_states if r['coordinator']==d['id']]
            if grouped_at>started:time.sleep(.3);continue  # rooms changed while reading; read again
            if volume_set_at>started:
                # A volume change landed while we were reading; keep it rather than snapping back.
                newer={r['id']:r for r in state.get('rooms',[])}
                room_states=[{**r,**{k:newer[r['id']][k] for k in ('volume','side') if k in newer.get(r['id'],{})}} for r in room_states]
                vol={'CurrentVolume':state.get('volume',vol['CurrentVolume'])}
            cover_url=now['cover']
            state={'connected':True,'error':None,'source':'spotify' if from_spotify else 'local' if current else 'other' if route else '','artist':now['artist'],'album':now['album'],'cover':hashlib.sha256(now['cover'].encode()).hexdigest()[:16] if now['cover'] else '','rooms':room_states,'layout':layout(room_states),'selected':config['selected'],'grouped':bool(selected) and len(selected)==len(config['selected']) and all(r['coordinator']==d['id'] for r in selected),'groupCount':len(group_members),'groupNames':[r['name'] for r in group_members],'leader':d['id'],'title':title,'currentId':current.get('id'),'hasVideo':any(r['id']==current.get('id') and r.get('videoPath') for r in rows),'position':seconds(pos.get('RelTime')),'duration':seconds(pos.get('TrackDuration')),'playing':transport.get('CurrentTransportState')=='PLAYING','volume':int(vol['CurrentVolume']),'muted':mute.get('CurrentMute')=='1','bookmarks':config['bookmarks'].get(current.get('id'),[]),'updated':time.time()}
            sample={**state,'transport':transport.get('CurrentTransportState'),'local':d.get('local'),'version':version,'empty':not route}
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
        time.sleep(2)

def downloaded(files):
    """New downloads join the library right away."""
    global rows
    folder=str(downloads.FOLDER)
    if folder not in config['roots']:config['roots'].append(folder);save()
    rows=library.scan(config['roots'])

downloader=downloads.Downloader(done=downloaded)
spectra=Spectrum()
music=spotify.Spotify(STORE/'spotify')
spotify_plays=0   # so an older choice stops adding songs once you choose something else

def play_spotify(uri):
    """Play a Spotify song, album, playlist or your Liked Songs in the rooms you chose.
    Sonos streams it through the account linked in the Sonos app; failing that, through Spotify Connect."""
    global spotify_plays
    if uri!=spotify.LIKED:spotify.parse_uri(uri)
    d=leader();name=d['name'];spotify_plays+=1
    if d.get('local'):
        mac.playing=False;mac.tune_out();music.play_here(uri,0 if mac.muted else mac.volume);mac.tune_in(music)
        return {'message':'Playing on this Mac from Spotify.'}
    uris=music.liked() if uri==spotify.LIKED else [uri];failure=None
    known=config.get('spotifyService')
    for service in ([known] if known else [])+[s for s in (2311,3079) if s!=known]:   # Spotify's number differs by region
        try:first=enqueue(d,uris[0],service)
        except RuntimeError as e:failure=e;continue
        # Added after what was already in the Sonos queue, and played from there: nothing of yours is cleared.
        soap(d['ip'],'AVTransport','SetAVTransportURI',InstanceID=0,CurrentURI='x-rincon-queue:'+d['id']+'#0',CurrentURIMetaData='')
        soap(d['ip'],'AVTransport','Seek',InstanceID=0,Unit='TRACK_NR',Target=first)
        soap(d['ip'],'AVTransport','Play',InstanceID=0,Speed=1)
        config['spotifyService']=service;save()
        if uris[1:]:threading.Thread(target=enqueue_rest,args=(d,uris[1:],service,spotify_plays),daemon=True).start()
        return {'message':'Playing on '+name+' from Spotify.'}
    try:seen=uri!=spotify.LIKED and music.play_connect(uri,name)
    except (spotify.SpotifyError,OSError):seen=False
    if seen:return {'message':'Playing on '+name+' from Spotify.'}
    raise RuntimeError(f'{name} could not play this. In the Sonos app, add Spotify under Settings › Services, then try again.') from failure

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
    with urllib.request.urlopen(cover_url,timeout=6) as r:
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
    config['selected']=list(ids);config['leader']=coord['id'];remember_rooms();save()
    done=lambda:all(d['coordinator']==coord['id'] for d in devices if d['id'] in ids) and not any(d['coordinator']==coord['id'] for d in devices if d['id'] not in ids)
    if not settle(done,5):raise RuntimeError('Your speakers are still switching rooms. Give them a moment, then try again.')
    names=[d['name'] for d in devices if d['id'] in ids]
    fresh={d['id']:d['coordinator'] for d in devices}
    state={**state,'leader':coord['id'],'selected':list(ids),'groupNames':names,'groupCount':len(names),'rooms':[{**r,'coordinator':fresh.get(r['id'],r.get('coordinator'))} for r in state.get('rooms',[])]};grouped_at=time.time()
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
    plan={k:v for k,v in load_home().items() if k not in ('automatic','error')}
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
    if entry:config['queue']=[q for q in config['queue'] if q['key']!=entry]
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

def action(a):
    global rows,busy,state,volume_set_at,transport_version,stop_version
    name=a['action']
    if name in ('queueAdd','queueRemove','queueClear','queuePlay'):return queue_action(name,a)
    if name in ('pause','stop','play','seek','group','reconnect'):transport_version+=1
    if name in ('pause','stop'):stop_version+=1
    if name=='scan':
        busy='Finding your music…'
        try:rows=library.scan(config['roots']);return {'count':len(rows)}
        finally:busy=''
    if name=='folder':
        p=Path(a['path']).expanduser().resolve()
        if not p.is_dir():raise ValueError('Choose a folder that exists.')
        if str(p) not in config['roots']:config['roots'].append(str(p));save()
        rows=library.scan(config['roots']);return {'count':len(rows)}
    if name=='reconnect':
        refresh_devices(force=True)
        if on_mac():
            return {'message':{'blocked':'Play Room may not have Local Network access. Playing through this Mac.','offline':'This Mac is not on a network. Playing through this Mac.'}.get(discovery,'No Sonos found. Playing through this Mac.')}
        return {'message':f"Found {len(devices)} Sonos room{'' if len(devices)==1 else 's'}."}
    if name=='download':
        return downloader.start({k:a[k] for k in ('url','kind','fmt','quality','size','playlist') if k in a})
    if name=='cancelDownload':return downloader.cancel()
    if name=='side':return set_side(a['id'],a.get('side'))
    if name=='place':
        entry=config.setdefault('layout',{}).setdefault(a['id'],{})
        if a.get('place') is not None:entry['place']=str(a['place'])
        first=a.get('first',a.get('window'))
        if first in ('left','right'):entry.pop('window',None);entry['first']=first
        save();state={**state,'layout':layout(state.get('rooms',[]))}
        return {'ok':True}
    if name=='blueprint':
        plan=save_blueprint(a.get('text'),a.get('keep') is True);state={**state,'layout':layout(state.get('rooms',[]))}
        return {'message':f"Blueprint loaded: {len(plan['rooms'])} rooms, {len(plan['speakers'])} speakers."}
    if name=='blueprintReset':
        if HOME.exists():HOME.replace(HOME.with_suffix('.json.bak'))
        config.pop('layout',None);save();state={**state,'layout':layout(state.get('rooms',[]))}
        return {'message':'Using the starter layout. Your old blueprint was kept as home.json.bak.'}
    if name=='setup':
        if a.get('value') not in ('new','done'):raise ValueError('Unknown setup step.')
        config['setup']=a['value'];save();return {'ok':True}
    if name=='drawHome':
        plan=draw_home(a.get('rooms'));state={**state,'layout':layout(state.get('rooms',[]))}
        return {'ok':True,'rooms':len(plan['rooms'])}
    if name=='editRoom':
        edit_rooms(a);state={**state,'layout':layout(state.get('rooms',[]))}
        return {'ok':True}
    if name=='group':
        with discovery_lock:return group(a['ids'])
    if name=='playFile':return start_playback(a['id'],bool(a.get('video')))
    if name=='spotifyLogin':music.start();return {'ok':True}   # the sign-in link appears in the state
    if name=='spotifyDisconnect':
        if mac.radio:mac.tune_out()
        music.disconnect();return {'ok':True} if a.get('quiet') else {'message':'Spotify disconnected.'}
    if name=='spotifyPlay':return play_spotify(a.get('uri'))
    if name=='openVideo':
        identity=video_snapshot()['id']
        row=track(identity)
        if not row:raise ValueError('Play a local video on Sonos first.')
        return video.open(row)
    if name=='nativeVideoStatus':
        video.status={k:v for k,v in a.items() if k in ('active','visible','ready','id','message','muted','volume','position','rate','loads','sampled','enabledAudioTracks','showMilliseconds','frameMilliseconds')}
        return {'ok':True}
    if name=='localAudio':return mac.tick(a,on_mac())
    if name=='videoOffset':
        config['videoOffset']=max(-5,min(5,float(a['value'])));save()
        return {'ok':True}
    d=leader();ip=d['ip']
    if name in ('play','pause','stop','next','previous'):
        # Local files form a predictable library playlist; Sonos services keep their own queue.
        if name=='next' and config.get('queue'):
            result=advance()
            if result is not None:return result
        if name in ('next','previous') and state.get('currentId'):
            playlist=carols if state['currentId'] in musicbox.SONGS else rows
            index=next((i for i,r in enumerate(playlist) if r['id']==state['currentId']),-1)
            if index<0:raise ValueError('Refresh your music library first.')
            return start_playback(playlist[(index+(1 if name=='next' else -1))%len(playlist)]['id'])
        args={'InstanceID':0}
        if name=='play':args['Speed']=1
        soap(ip,'AVTransport',name.capitalize(),**args)
    elif name=='volume':
        value=max(0,min(100,int(a['value'])))
        if a.get('id'):
            room=next((r for r in devices if r['id']==a['id']),None)
            if not room:raise ValueError('Speaker unavailable.')
            soap(room['ip'],'RenderingControl','SetVolume',InstanceID=0,Channel='Master',DesiredVolume=value)
            # Reflect the change now instead of after the next poll, so the UI doesn't snap back.
            state={**state,'rooms':[{**r,'volume':value} if r['id']==room['id'] else r for r in state.get('rooms',[])]};volume_set_at=time.time()
        else:
            soap(ip,'GroupRenderingControl','SnapshotGroupVolume',InstanceID=0)
            soap(ip,'GroupRenderingControl','SetGroupVolume',InstanceID=0,DesiredVolume=value)
            state={**state,'volume':value};volume_set_at=time.time()
    elif name=='mute':soap(ip,'GroupRenderingControl','SetGroupMute',InstanceID=0,DesiredMute=int(bool(a['value'])))
    elif name=='seek':
        pos=soap(ip,'AVTransport','GetPositionInfo',InstanceID=0);duration=seconds(pos.get('TrackDuration'))
        if not duration:raise ValueError('This stream cannot seek. Choose a local music file.')
        target=max(0,min(duration-1,int(a['seconds'])))
        soap(ip,'AVTransport','Seek',InstanceID=0,Unit='REL_TIME',Target=timestamp(target))
    elif name=='bookmark':
        identity=state.get('currentId')
        if not identity:raise ValueError('Play a local file to save a moment.')
        pos=seconds(soap(ip,'AVTransport','GetPositionInfo',InstanceID=0)['RelTime'])
        marks=config['bookmarks'].setdefault(identity,[])
        marks.append({'time':pos,'name':str(a.get('name') or timestamp(pos))[:60]});save()
    elif name=='removeBookmark':
        marks=config['bookmarks'].get(state.get('currentId'),[])
        config['bookmarks'][state.get('currentId')]=[m for m in marks if m['time']!=a['time']];save()
    elif name=='tune':
        target=next((r for r in devices if r['id']==a['id']),None)
        if not target:raise ValueError('Speaker unavailable.')
        field=a['field'];value=a['value'];rip=target['ip']
        if field in ('bass','treble'):soap(rip,'RenderingControl','Set'+field.capitalize(),InstanceID=0,**{'Desired'+field.capitalize():max(-10,min(10,int(value)))})
        elif field=='loudness':soap(rip,'RenderingControl','SetLoudness',InstanceID=0,Channel='Master',DesiredLoudness=int(bool(value)))
        elif field=='trueplay':
            available=soap(rip,'RenderingControl','GetRoomCalibrationStatus',InstanceID=0)['RoomCalibrationAvailable']=='1'
            if not available:raise ValueError('Set up Trueplay in the Sonos phone app first.')
            soap(rip,'RenderingControl','SetRoomCalibrationStatus',InstanceID=0,RoomCalibrationEnabled=int(bool(value)))
        else:raise ValueError('Unknown sound control.')
    elif name=='preset':
        presets={'balanced':(0,0,True),'warm':(2,-1,True),'bass':(8,1,True),'voice':(-2,2,False)}
        if a['preset'] not in presets:raise ValueError('Unknown preset.')
        bass,treble,loud=presets[a['preset']];failures=[]
        for r in devices:
            if r['id'] not in config['selected']:continue
            try:
                soap(r['ip'],'RenderingControl','SetBass',InstanceID=0,DesiredBass=bass)
                soap(r['ip'],'RenderingControl','SetTreble',InstanceID=0,DesiredTreble=treble)
                soap(r['ip'],'RenderingControl','SetLoudness',InstanceID=0,Channel='Master',DesiredLoudness=int(loud))
            except Exception:failures.append(r['name'])
        if failures:raise RuntimeError('Some speakers did not update: '+', '.join(failures))
    else:raise ValueError('Unknown control.')
    return {'ok':True}

logging.basicConfig(level=logging.INFO,format='%(asctime)s %(message)s')

def setup_state():
    return {'setup':config.get('setup','done'),'discovery':discovery,'scanning':scanning,
            'tools':{'ffmpeg':bool(library.find_tool('ffmpeg') and library.find_tool('ffprobe')),'ytdlp':bool(library.find_tool('yt-dlp'))}}

HOSTS=(f'127.0.0.1:{CONTROL_PORT}',f'localhost:{CONTROL_PORT}')

class Handler(BaseHTTPRequestHandler):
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
        if path.path in ('/','/index.html','/app.js','/home.js','/stage.js','/season.js','/arrange.js','/setup.js','/style.css'):
            p=Path(__file__).parent/'web'/({'/':'index.html'}.get(path.path,path.path[1:]))
            if not p.exists():self.send_error(404);return
            raw=p.read_bytes();self.send_response(200);self.send_header('Content-Type',{'html':'text/html','js':'application/javascript','css':'text/css','jpg':'image/jpeg'}[p.suffix[1:]])
            self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: https://*.scdn.co https://*.spotifycdn.com; connect-src 'self'; frame-ancestors 'none'")
            self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw);return
        if not self.allowed():self.send_json({'error':'Open Play Room to connect.'},403);return
        if path.path=='/api/spotify/search':
            q=urllib.parse.parse_qs(path.query).get('q',[''])[0]
            try:self.send_json({'items':music.search(q) if q.strip() else music.library()})
            except Exception as e:self.send_json({'error':str(e)},400)
            return
        if path.path=='/api/cover':
            try:found=cover()
            except Exception:found=None
            if not found:self.send_error(404);return
            self.send_response(200);self.send_header('Content-Type',found[0]);self.send_header('X-Content-Type-Options','nosniff');self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(found[1])));self.end_headers();self.wfile.write(found[1]);return
        if path.path=='/api/home':self.send_json(load_home())
        elif path.path=='/api/spectrum':
            # The frequency map of what is playing now, for the player's visualizer.
            route=config.get('route') or ''
            try:audio=json.loads(library.REGISTRY.read_text()).get(route)
            except Exception:audio=None
            key=Path(route).stem
            if not key or not audio:self.send_json({'message':'Nothing to show yet.'},404);return
            meta,data=spectra.get(key,audio)
            if meta is None:self.send_json({'message':data,'route':route},202);return
            self.send_response(200);self.send_header('Content-Type','application/octet-stream');self.send_header('Cache-Control','no-store')
            self.send_header('X-Spectrum',json.dumps({**meta,'route':route}));self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
        elif path.path=='/api/state':self.send_json({**state,'queue':queue_rows(),'busy':busy,'download':downloader.status,'preparation':preparation,'video':video.status,'videoOffset':config.get('videoOffset',0),'libraryCount':len(rows),'roots':config['roots'],'spotify':music.status(),**setup_state()})
        elif path.path=='/api/video':
            try:
                snapshot=video_snapshot()
                row=next((r for r in rows if r['id']==snapshot['id'] and r.get('videoPath')),None)
                source=video.source(row,prepare=urllib.parse.parse_qs(path.query).get('prepare')==['1']) if row else {'path':None}
                self.send_json({**snapshot,**source,'id':row['id'] if row else None,'title':row['title'] if row else '', 'offset':config.get('videoOffset',0),'request':video.request,'requestedId':video.requested_id})
            except Exception:self.send_json({'error':'Waiting for Sonos…'},503)
        elif path.path=='/api/library':
            q=urllib.parse.parse_qs(path.query).get('q',[''])[0]
            items=[library.public(r) for r in library.lexical(rows,q)[:100]]
            logging.info('library-search count=%s',len(items))
            self.send_json({'items':items,'musicBox':musicbox.catalogue(),'engine':'local'})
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
            with commands:result=action(a)
            self.send_json(result)
            if operation not in ('nativeVideoStatus','localAudio'):logging.info('request-done operation=%s seconds=%.3f engine=%s',operation,time.monotonic()-started,result.get('engine','local'))
        except (BrokenPipeError,ConnectionResetError):logging.warning('request-disconnected')
        except Exception as e:
            logging.warning('request-error type=%s',type(e).__name__)
            self.send_json({'error':str(e)},400)

if __name__=='__main__':
    def shutdown(signum,frame):
        sys.exit(0)
    signal.signal(signal.SIGTERM,shutdown)
    signal.signal(signal.SIGINT,shutdown)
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

"""This Mac as the speaker when no Sonos is on the network.

The app's own player makes the sound, through whatever output macOS is using (AirPods,
headphones, the built-in speakers). Here it answers the few speaker calls the controller
makes, so play, seek, volume, bookmarks and the visualizer work the same way as on Sonos.
Spotify is the one exception: its own client (spotify.py) makes that sound, and answers here through `radio`."""
import json,time,urllib.parse
from xml.sax.saxutils import escape
from media import REGISTRY
from sonos import seconds,timestamp

DEVICE={'id':'this-mac','name':'This Mac','ip':'this-mac','coordinator':'this-mac','local':True}
FRESH=3   # seconds a report from the app's player stays believable

class Mac:
    def __init__(self):
        self.uri='';self.path='';self.load=0        # load names the track; a new one means start again
        self.playing=False;self.volume=100;self.muted=False
        self.seek=0;self.target=0                    # seek counts jumps; target is where the last one went
        self.radio=None                              # the Spotify client, while it is what plays here
        self.heard={}                                # the player's last report: position, duration, playing

    def position(self):
        heard=self.heard
        if not heard:return self.target
        moving=heard['playing'] and time.time()-heard['sampled']<FRESH
        value=heard['position']+(time.time()-heard['sampled'] if moving else 0)
        return min(value,heard['duration']) if heard['duration'] else value

    def soap(self,action,**args):
        """The speaker calls server.py makes, answered in the shape a Sonos answers them."""
        heard=self.heard
        if self.radio and action!='SetAVTransportURI':
            answer=self.tuned(action,args)
            if answer is not None:return answer
        if action=='SetAVTransportURI':
            route=urllib.parse.urlparse(args['CurrentURI']).path
            try:path=json.loads(REGISTRY.read_text()).get(route)
            except (OSError,ValueError):path=None
            if not path:raise ValueError('This music is not prepared yet. Choose it again.')
            self.tune_out()
            self.uri=args['CurrentURI'];self.path=path;self.load=time.time_ns()//1000
            self.playing=False;self.target=0;self.heard={}
        elif action=='Play':
            if not self.path:raise ValueError('Choose something to play.')
            self.playing=True
        elif action in ('Pause','Stop'):self.playing=False
        elif action=='Seek':
            self.target=seconds(args['Target']);self.seek+=1
            if heard:self.heard={**heard,'position':self.target,'sampled':time.time()}
        elif action=='GetTransportInfo':
            live=bool(heard) and heard['playing'] and time.time()-heard['sampled']<FRESH
            return {'CurrentTransportState':'PLAYING' if live else 'PAUSED_PLAYBACK' if self.path else 'STOPPED'}
        elif action=='GetPositionInfo':
            pos=self.position()
            return {'TrackURI':self.uri,'RelTime':timestamp(pos),'PositionExact':round(pos,3),'TrackDuration':timestamp(heard.get('duration',0)),'TrackMetaData':''}
        elif action in ('GetGroupVolume','GetVolume'):return {'CurrentVolume':str(self.volume)}
        elif action in ('SetGroupVolume','SetVolume'):self.volume=max(0,min(100,int(args['DesiredVolume'])))
        elif action=='GetGroupMute':return {'CurrentMute':'1' if self.muted else '0'}
        elif action=='SetGroupMute':self.muted=bool(int(args['DesiredMute']))
        elif action in ('GetBass','GetTreble'):return {'Current'+action[3:]:'0'}
        elif action=='GetLoudness':return {'CurrentLoudness':'0'}
        elif action!='SnapshotGroupVolume':raise ValueError('That control is for Sonos speakers. This Mac plays through its own sound output.')
        return {}

    def tune_in(self,radio):
        self.radio=radio;self.playing=True;self.uri=self.path='';self.heard={}
    def tune_out(self):
        radio,self.radio=self.radio,None
        if radio:
            try:radio.control('stop')
            except RuntimeError:pass
    def tuned(self,action,args):
        """The same calls, while Spotify plays. None: not about Spotify, answer as usual."""
        radio=self.radio
        if action in ('Play','Pause','Stop','Next','Previous'):
            radio.control({'Play':'resume','Pause':'pause','Stop':'pause','Next':'next','Previous':'prev'}[action]);self.playing=action not in ('Pause','Stop');return {}
        if action=='Seek':radio.control('seek',{'position':seconds(args['Target'])*1000});return {}
        if action in ('GetTransportInfo','GetPositionInfo'):
            now=radio.now()
            if action=='GetTransportInfo':
                self.playing=now['playing'];return {'CurrentTransportState':'PLAYING' if now['playing'] else 'PAUSED_PLAYBACK'}
            art=''.join(f'<{tag}>{escape(value)}</{tag}>' for tag,value in (('dc:title',now['title']),('dc:creator',now['artist']),('upnp:album',now['album']),('upnp:albumArtURI',now['cover'] or '')) if value)
            return {'TrackURI':'x-sonos-spotify:'+now['uri'],'RelTime':timestamp(now['position']),'PositionExact':round(float(now['position'] or 0),3),'TrackDuration':timestamp(now['duration']),
                    'TrackMetaData':f'<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item>{art}</item></DIDL-Lite>'}
        if action in ('SetGroupVolume','SetVolume','SetGroupMute'):
            if action=='SetGroupMute':self.muted=bool(int(args['DesiredMute']))
            else:self.volume=max(0,min(100,int(args['DesiredVolume'])))
            radio.control('volume',{'volume':0 if self.muted else self.volume});return {}

    def tick(self,report,active):
        """The app's player says where it is and hears what it should be doing."""
        if self.radio:
            if active:return {'active':False,'path':'','load':self.load,'seek':self.seek,'target':0,'playing':False,'volume':self.volume,'muted':self.muted}
            self.tune_out()   # Sonos is back
        if not active:self.playing=False
        if active and self.path and report.get('load')==self.load and report.get('seek')==self.seek:
            try:heard={'position':max(0,float(report.get('position') or 0)),'duration':max(0,float(report.get('duration') or 0)),'playing':bool(report.get('playing')),'sampled':time.time()}
            except (TypeError,ValueError):heard=None
            if heard and report.get('ended') and self.playing:
                # The track finished: rest at the start, like a speaker does.
                self.playing=False;self.target=0;self.seek+=1;heard={**heard,'position':0,'playing':False}
            if heard:self.heard=heard
        return {'active':bool(active and self.path),'path':self.path,'load':self.load,'seek':self.seek,'target':self.target,'playing':self.playing,'volume':self.volume,'muted':self.muted}

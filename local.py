"""This Mac as the speaker when no Sonos is on the network.

The app's own player makes the sound, through whatever output macOS is using (AirPods,
headphones, the built-in speakers). Here it answers the few speaker calls the controller
makes, so play, seek, volume, bookmarks and the visualizer work the same way as on Sonos."""
import json,time,urllib.parse
from media import REGISTRY
from sonos import seconds,timestamp

DEVICE={'id':'this-mac','name':'This Mac','ip':'this-mac','coordinator':'this-mac','local':True}
FRESH=3   # seconds a report from the app's player stays believable

class Mac:
    def __init__(self):
        self.uri='';self.path='';self.load=0        # load names the track; a new one means start again
        self.playing=False;self.volume=100;self.muted=False
        self.seek=0;self.target=0                    # seek counts jumps; target is where the last one went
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
        if action=='SetAVTransportURI':
            route=urllib.parse.urlparse(args['CurrentURI']).path
            try:path=json.loads(REGISTRY.read_text()).get(route)
            except (OSError,ValueError):path=None
            if not path:raise ValueError('This music is not prepared yet. Choose it again.')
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
            return {'TrackURI':self.uri,'RelTime':timestamp(self.position()),'TrackDuration':timestamp(heard.get('duration',0)),'TrackMetaData':''}
        elif action in ('GetGroupVolume','GetVolume'):return {'CurrentVolume':str(self.volume)}
        elif action in ('SetGroupVolume','SetVolume'):self.volume=max(0,min(100,int(args['DesiredVolume'])))
        elif action=='GetGroupMute':return {'CurrentMute':'1' if self.muted else '0'}
        elif action=='SetGroupMute':self.muted=bool(int(args['DesiredMute']))
        elif action in ('GetBass','GetTreble'):return {'Current'+action[3:]:'0'}
        elif action=='GetLoudness':return {'CurrentLoudness':'0'}
        elif action!='SnapshotGroupVolume':raise ValueError('That control is for Sonos speakers. This Mac plays through its own sound output.')
        return {}

    def tick(self,report,active):
        """The app's player says where it is and hears what it should be doing."""
        if not active:self.playing=False
        if active and self.path and report.get('load')==self.load and report.get('seek')==self.seek:
            try:heard={'position':max(0,float(report.get('position') or 0)),'duration':max(0,float(report.get('duration') or 0)),'playing':bool(report.get('playing')),'sampled':time.time()}
            except (TypeError,ValueError):heard=None
            if heard and report.get('ended') and self.playing:
                # The track finished: rest at the start, like a speaker does.
                self.playing=False;self.target=0;self.seek+=1;heard={**heard,'position':0,'playing':False}
            if heard:self.heard=heard
        return {'active':bool(active and self.path),'path':self.path,'load':self.load,'seek':self.seek,'target':self.target,'playing':self.playing,'volume':self.volume,'muted':self.muted}

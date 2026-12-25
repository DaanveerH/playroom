import os,atexit,math
import unittest,tempfile,threading,urllib.request,urllib.error,json,subprocess,time
from pathlib import Path
from unittest.mock import patch
from http.server import ThreadingHTTPServer
_data=tempfile.TemporaryDirectory()
os.environ['PLAYROOM_DATA_DIR']=_data.name
atexit.register(_data.cleanup)
import media,library,sonos
import video

class AudioServerTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();root=Path(self.tmp.name)
        self.audio=root/'audio.m4a';self.audio.write_bytes(bytes(range(256))*8)
        registry=root/'media.json';registry.write_text(json.dumps({'/test.m4a':str(self.audio)}))
        self.patch=patch.object(media,'REGISTRY',registry);self.patch.start()
        self.server=ThreadingHTTPServer(('127.0.0.1',0),media.MediaHandler)
        threading.Thread(target=self.server.serve_forever,daemon=True).start()
        self.url='http://127.0.0.1:'+str(self.server.server_port)
    def tearDown(self):
        self.server.shutdown();self.server.server_close();self.patch.stop();self.tmp.cleanup()
    def request(self,path='/test.m4a',headers=None,method='GET'):
        return urllib.request.urlopen(urllib.request.Request(self.url+path,headers=headers or {},method=method))
    def test_ranges_seek_exact_audio_bytes(self):
        with self.request(headers={'Range':'bytes=100-119'}) as r:
            self.assertEqual(r.status,206);self.assertEqual(r.read(),self.audio.read_bytes()[100:120]);self.assertEqual(r.headers['Content-Range'],'bytes 100-119/2048')
    def test_suffix_range(self):
        with self.request(headers={'Range':'bytes=-12'}) as r:self.assertEqual(r.read(),self.audio.read_bytes()[-12:])
    def test_head_does_not_send_audio(self):
        with self.request(method='HEAD') as r:self.assertEqual(r.read(),b'');self.assertEqual(r.headers['Content-Length'],'2048')
    def test_invalid_range_rejected(self):
        for value in ['bytes=2048-','bytes=10-2','bytes=-','bytes=1-2,3-4']:
            with self.assertRaises(urllib.error.HTTPError) as e:self.request(headers={'Range':value})
            self.assertEqual(e.exception.code,416)
    def test_unregistered_files_not_exposed(self):
        for path in ['/../settings.json','/media.json','/etc/passwd']:
            with self.assertRaises(urllib.error.HTTPError) as e:self.request(path)
            self.assertEqual(e.exception.code,404)

class LibraryTests(unittest.TestCase):
    def test_only_selected_folders_and_audio_preferred(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);(root/'Example Artist.mp4').touch();(root/'Example Artist.m4a').touch();(root/'notes.txt').touch();(root/'Screen Recording Test.mov').touch()
            rows=library.scan([temp]);self.assertEqual(len(rows),1);self.assertEqual(rows[0]['format'],'M4A');self.assertNotIn('path',library.public(rows[0]))
            self.assertTrue(library.public(rows[0])['hasVideo']);self.assertNotIn('videoPath',library.public(rows[0]))
    def test_search_typo_accents_word_order_and_exact_first(self):
        rows=[{'id':'1','title':'Example Artist - Summer Festival 2023','folder':'Music'},
              {'id':'2','title':'Example Artist - Summers Festival 2022','folder':'Music'},
              {'id':'3','title':'Café del Mar','folder':'Music'}]
        self.assertEqual([r['id'] for r in library.lexical(rows,'2023 summer artist')],['1'])
        self.assertEqual([r['id'] for r in library.lexical(rows,'summer festval')],['1','2'])
        self.assertEqual([r['id'] for r in library.lexical(rows,'cafe')],['3'])
        self.assertEqual(library.lexical(rows,'xit'),[])
    def test_opus_conversion_reports_progress_and_reuses_audio(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);source=root/'summer.ogg'
            subprocess.run([library.FFMPEG,'-v','error','-f','lavfi','-i','sine=frequency=440:duration=2','-c:a','libopus',str(source)],check=True)
            row={'path':str(source),'title':'test'};progress=[]
            with patch.object(library,'STORE',root),patch.object(library,'REGISTRY',root/'media.json'):
                route=library.prepare(row,progress.append)
                self.assertEqual(progress[-1],100);self.assertTrue((root/'audio'/route[1:]).is_file())
                with patch.object(library.subprocess,'Popen') as convert:self.assertEqual(library.prepare(row),route);convert.assert_not_called()
            probe=json.loads(subprocess.check_output([library.FFPROBE,'-v','error','-show_entries','stream=codec_name,sample_rate,channels','-of','json',str(root/'audio'/route[1:])]))
            self.assertEqual(probe['streams'][0],{'codec_name':'aac','sample_rate':'44100','channels':2})
    def test_regular_search_accepts_prefixes_and_requires_meaningful_terms(self):
        rows=[{'id':'1','title':'Example Artist - Winter Festival 2023','folder':'Music'},
              {'id':'2','title':'Other Artist - Night Session','folder':'Music'}]
        self.assertEqual([r['id'] for r in library.lexical(rows,'artist winter')],['1'])
        self.assertEqual(library.lexical(rows,'artist in desert'),[])
        self.assertEqual(library.lexical(rows,'zzzzzz'),[])
    def test_time_conversion(self):
        self.assertEqual(sonos.seconds('2:14:28'),8068);self.assertEqual(sonos.timestamp(8068),'02:14:28');self.assertEqual(sonos.seconds('NOT_IMPLEMENTED'),0)


class ControlTests(unittest.TestCase):
    def setUp(self):
        import server
        self.server=server
        self.room={'id':'a','ip':'192.0.2.2','coordinator':'a','name':'Test'}
    def test_seek_clamps_and_live_radio_rejects(self):
        with patch.object(self.server,'leader',return_value=self.room),patch.object(self.server,'soap',side_effect=[{'TrackDuration':'00:01:00'},{}]) as call:
            self.server.action({'action':'seek','seconds':900})
            self.assertEqual(call.call_args.kwargs['Target'],'00:00:59')
        with patch.object(self.server,'leader',return_value=self.room),patch.object(self.server,'soap',return_value={'TrackDuration':'NOT_IMPLEMENTED'}):
            with self.assertRaisesRegex(ValueError,'cannot seek'):self.server.action({'action':'seek','seconds':10})
    def test_next_previous_use_local_library(self):
        with patch.object(self.server,'leader',return_value=self.room),patch.object(self.server,'rows',[{'id':'a'},{'id':'b'}]),patch.object(self.server,'state',{'currentId':'a'}),patch.object(self.server,'start_playback',return_value={}) as play:
            self.server.action({'action':'next'});play.assert_called_with('b')
            self.server.action({'action':'previous'});play.assert_called_with('b')
    def test_preparation_returns_immediately_and_rejects_duplicate(self):
        entered=threading.Event();finish=threading.Event();row={'id':'a','title':'Summer'}
        def prepare(*args):entered.set();finish.wait(2)
        with patch.object(self.server,'preparations',threading.Lock()),patch.object(self.server,'rows',[row]),patch.object(self.server,'leader',return_value=self.room),patch.object(self.server,'play_file',side_effect=prepare),patch.object(self.server,'preparation',{'active':False}):
            result=self.server.start_playback('a');self.assertTrue(result['preparing']);self.assertTrue(entered.wait(1))
            with self.assertRaisesRegex(ValueError,'already being prepared'):self.server.start_playback('a')
            finish.set()
            self.assertTrue(self.server.preparations.acquire(timeout=2));self.server.preparations.release()
            self.assertFalse(self.server.preparation['active'])
    def test_preparation_failure_is_visible_and_unlocks_retry(self):
        with patch.object(self.server,'preparations',threading.Lock()),patch.object(self.server,'rows',[{'id':'a','title':'Summer'}]),patch.object(self.server,'leader',return_value=self.room),patch.object(self.server,'play_file',side_effect=ValueError('File unavailable')),patch.object(self.server,'preparation',{'active':False}):
            self.server.start_playback('a')
            self.assertTrue(self.server.preparations.acquire(timeout=2));self.server.preparations.release()
            self.assertEqual(self.server.preparation['error'],'File unavailable');self.assertFalse(self.server.preparation['active'])
    def test_preparation_does_not_move_audio_to_a_different_speaker(self):
        with patch.object(self.server,'rows',[{'id':'a','title':'Summer'}]),patch.object(self.server.library,'prepare',return_value='/audio.m4a'),patch.object(self.server,'leader',return_value=self.room),patch.object(self.server,'soap') as soap:
            with self.assertRaisesRegex(ValueError,'speakers changed'):self.server.play_file('a',{'id':'other','ip':'198.51.100.2'})
            soap.assert_not_called()
    def test_trueplay_cannot_fake_calibration(self):
        with patch.object(self.server,'leader',return_value=self.room),patch.object(self.server,'devices',[self.room]),patch.object(self.server,'soap',return_value={'RoomCalibrationAvailable':'0'}) as call:
            with self.assertRaisesRegex(ValueError,'phone app'):self.server.action({'action':'tune','id':'a','field':'trueplay','value':True})
            self.assertEqual(call.call_count,1)
    def test_volume_updates_state_immediately(self):
        with patch.object(self.server,'leader',return_value=self.room),patch.object(self.server,'soap',return_value={}):
            self.server.action({'action':'volume','value':42})
        self.assertEqual(self.server.state['volume'],42);self.assertGreater(self.server.volume_set_at,0)
    def test_volume_clamped(self):
        with patch.object(self.server,'leader',return_value=self.room),patch.object(self.server,'soap',return_value={}) as call:
            self.server.action({'action':'volume','value':999});self.assertEqual(call.call_args.kwargs['DesiredVolume'],100)

class VideoTests(unittest.TestCase):
    def test_missing_video_does_not_request_window(self):
        controller=video.NativeVideo()
        with self.assertRaisesRegex(ValueError,'No video'):controller.open({'id':'audio'})
        self.assertEqual(controller.request,0)
    def test_native_mp4_is_reused_without_conversion(self):
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'Summer.mp4';source.touch()
            controller=video.NativeVideo();row={'id':'summer','videoPath':str(source)}
            with patch.object(video,'probe',return_value=('h264',1080)),patch.object(video.subprocess,'run') as convert:
                self.assertEqual(controller.source(row)['path'],str(source))
                controller.open(row);self.assertEqual(controller.requested_id,'summer');self.assertEqual(controller.request,1)
                convert.assert_not_called()
    def test_software_decoded_mp4_gets_light_hardware_copy(self):
        for codec,height in (('av1',2160),('vp9',1080),('hevc',2160)):
            with tempfile.TemporaryDirectory() as directory:
                root=Path(directory);source=root/'Set.mp4';source.touch()
                controller=video.NativeVideo();row={'id':'set','videoPath':str(source)}
                with patch.object(video,'STORE',root),patch.object(video,'probe',return_value=(codec,height)),patch.object(video.threading,'Thread') as thread:
                    result=controller.source(row,prepare=True)
                    self.assertIsNone(result['path']);self.assertIn('1080p',result['message'])
                    args=thread.call_args.kwargs['args'];self.assertTrue(args[3]);self.assertTrue(str(args[1]).endswith('-light.mp4'))
    def test_light_copy_uses_hardware_encoder_without_audio(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);controller=video.NativeVideo()
            with patch.object(controller,'run') as convert:controller.remux(root/'in.mp4',root/'out.mp4','k',light=True)
            command=convert.call_args.args[0]
            self.assertIn('h264_videotoolbox',command);self.assertIn('-an',command);self.assertNotIn('copy',command)
    def test_unknown_probe_plays_original(self):
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'Clip.mp4';source.touch()
            with patch.object(video,'probe',return_value=('',0)):
                self.assertEqual(video.NativeVideo().source({'id':'c','videoPath':str(source)})['path'],str(source))
    def test_mkv_prepares_once_without_reencoding_or_audio(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);source=root/'video.mkv'
            subprocess.run([library.FFMPEG,'-v','error','-f','lavfi','-i','color=c=black:s=64x64:d=1','-f','lavfi','-i','sine=duration=1','-c:v','libx264','-c:a','aac','-shortest',str(source)],check=True)
            controller=video.NativeVideo();row={'id':'test','videoPath':str(source)}
            with patch.object(video,'STORE',root):
                self.assertIsNone(controller.source(row)['path']);self.assertFalse(controller.preparing)
                controller.source(row,prepare=True)
                deadline=time.monotonic()+5
                while controller.preparing and time.monotonic()<deadline:time.sleep(.05)
                output=controller.source(row)['path'];self.assertIsNotNone(output)
                with patch.object(video.subprocess,'run') as convert:
                    self.assertEqual(controller.source(row,prepare=True)['path'],output);convert.assert_not_called()
            probe=json.loads(subprocess.check_output([library.FFPROBE,'-v','error','-show_entries','stream=codec_type,codec_name','-of','json',output]))
            self.assertEqual(probe['streams'],[{'codec_name':'h264','codec_type':'video'}])
    def test_native_status_does_not_control_sonos(self):
        import server
        with patch.object(server,'video',video.NativeVideo()),patch.object(server,'soap') as soap:
            server.action({'action':'nativeVideoStatus','active':False,'ready':True,'muted':True,'loads':1,'unexpected':'omit'})
            self.assertTrue(server.video.status['ready']);self.assertNotIn('unexpected',server.video.status);soap.assert_not_called()

class ReconnectionTests(unittest.TestCase):
    def setUp(self):
        import server
        self.s=server
        self.office=[{'id':'office','name':'Office','ip':'192.0.2.52','coordinator':'office'}]
        self.home=[{'id':'home','name':'Bedroom','ip':'198.51.100.156','coordinator':'home'}]
        self.config={'known':['192.0.2.52'],'selected':['office'],'leader':'office','places':{}}
    def test_home_replaces_office_selection_without_playback_commands(self):
        with patch.object(self.s,'config',self.config),patch.object(self.s,'devices',self.office),patch.object(self.s,'soap') as soap:
            self.s.use_household(self.home)
            self.assertEqual(self.config['selected'],['home'])
            self.assertEqual(self.config['leader'],'home')
            self.assertEqual(self.config['places']['office']['selected'],['office'])
            soap.assert_not_called()
    def test_returning_to_a_place_restores_its_room_choice(self):
        office=self.office+[{'id':'office2','name':'Office 2','ip':'192.0.2.42','coordinator':'office'}]
        self.config['selected']=['office2'];self.config['leader']='office2'
        with patch.object(self.s,'config',self.config),patch.object(self.s,'devices',office):
            self.s.use_household(self.home)
            self.s.devices=self.home
            self.s.use_household(office)
            self.assertEqual(self.config['selected'],['office2'])
    def test_new_place_follows_existing_group(self):
        home=self.home+[{'id':'kitchen','name':'Kitchen','ip':'198.51.100.8','coordinator':'home'}]
        with patch.object(self.s,'config',self.config),patch.object(self.s,'devices',self.office):
            self.s.use_household(home)
            self.assertEqual(set(self.config['selected']),{'home','kitchen'})
    def test_failed_cached_addresses_trigger_live_discovery(self):
        def topology(ip):
            if ip=='198.51.100.156':return self.home
            raise TimeoutError()
        with patch.object(self.s,'config',self.config),patch.object(self.s,'devices',self.office),patch.object(self.s,'last_discovery',float('-inf')),patch.object(self.s,'save'),patch.object(self.s,'discover',return_value=['198.51.100.156']) as discover,patch.object(self.s,'topology',side_effect=topology):
            self.s.refresh_devices()
            discover.assert_called_once()
            self.assertEqual(self.s.leader()['name'],'Bedroom')
            self.assertEqual(self.config['known'],['198.51.100.156'])
    def test_no_speakers_clears_stale_devices_and_this_mac_plays(self):
        with patch.object(self.s,'config',self.config),patch.object(self.s,'devices',self.office),patch.object(self.s,'save'),patch.object(self.s,'discover',return_value=[]),patch.object(self.s,'topology',side_effect=TimeoutError()):
            self.s.refresh_devices(force=True)
            self.assertEqual([d['name'] for d in self.s.devices],['This Mac']);self.assertTrue(self.s.leader()['local'])
            self.assertEqual(self.config['known'],['192.0.2.52'])   # Sonos addresses are kept for the way back
            self.assertEqual(self.config['places']['office']['selected'],['office'])
    def test_sonos_replaces_this_mac_when_it_is_found(self):
        import local
        with patch.object(self.s,'config',self.config),patch.object(self.s,'devices',[dict(local.DEVICE)]),patch.object(self.s,'save'),patch.object(self.s,'discover',return_value=['198.51.100.156']),patch.object(self.s,'topology',return_value=self.home):
            self.s.refresh_devices(force=True)
            self.assertEqual(self.s.leader()['name'],'Bedroom');self.assertFalse(self.s.on_mac())
            self.assertFalse(self.s.mac.tick({},self.s.on_mac())['active'])
    def test_missing_optional_tuning_does_not_hide_online_room(self):
        def soap(ip,service,action,**kw):
            if action=='GetRoomCalibrationStatus':raise RuntimeError('unsupported')
            return {'GetVolume':{'CurrentVolume':'20'},'GetBass':{'CurrentBass':'0'},'GetTreble':{'CurrentTreble':'0'},'GetLoudness':{'CurrentLoudness':'1'}}[action]
        with patch.object(self.s,'soap',side_effect=soap):
            room=self.s.read_room(self.home[0])
            self.assertTrue(room['online']);self.assertFalse(room['calibrated'])

class ThisMacTests(unittest.TestCase):
    """With no Sonos, this Mac is the speaker. The app's player is pretend here; nothing plays."""
    def setUp(self):
        import server,local
        self.s=server;self.local=local;self.mac=local.Mac()
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        registry=Path(self.tmp.name)/'media.json';registry.write_text(json.dumps({'/set.m4a':'/prepared/set.m4a'}))
        patcher=patch.object(local,'REGISTRY',registry);patcher.start();self.addCleanup(patcher.stop)
    def start(self,mac):
        mac.soap('SetAVTransportURI',InstanceID=0,CurrentURI='http://127.0.0.1:8775/set.m4a',CurrentURIMetaData='');mac.soap('Play',InstanceID=0,Speed=1)
        return mac.tick({},True)
    def hear(self,mac,want,**report):return mac.tick({'load':want['load'],'seek':want['seek'],'duration':3600,'playing':want['playing'],**report},True)
    def test_only_prepared_registered_audio_plays(self):
        with self.assertRaisesRegex(ValueError,'not prepared'):self.mac.soap('SetAVTransportURI',CurrentURI='http://127.0.0.1:8775/../../etc/passwd')
        with self.assertRaisesRegex(ValueError,'Choose something'):self.mac.soap('Play')
        want=self.start(self.mac)
        self.assertEqual((want['active'],want['path'],want['playing'],want['target']),(True,'/prepared/set.m4a',True,0))
    def test_playback_state_comes_from_the_apps_player(self):
        want=self.start(self.mac)
        self.assertEqual(self.mac.soap('GetTransportInfo')['CurrentTransportState'],'PAUSED_PLAYBACK')   # asked, not yet heard
        self.hear(self.mac,want,position=75.4)
        self.assertEqual(self.mac.soap('GetTransportInfo')['CurrentTransportState'],'PLAYING')
        pos=self.mac.soap('GetPositionInfo')
        self.assertEqual((pos['RelTime'],pos['TrackDuration'],pos['TrackURI']),('00:01:15','01:00:00','http://127.0.0.1:8775/set.m4a'))
        self.mac.soap('Pause');self.assertFalse(self.mac.tick({},True)['playing'])
    def test_a_silent_player_is_not_reported_as_playing(self):
        want=self.start(self.mac);self.hear(self.mac,want,position=10)
        self.mac.heard['sampled']-=self.local.FRESH+1   # the app stopped reporting
        self.assertEqual(self.mac.soap('GetTransportInfo')['CurrentTransportState'],'PAUSED_PLAYBACK')
        self.assertEqual(self.mac.soap('GetPositionInfo')['RelTime'],'00:00:10')
    def test_seek_wins_over_reports_from_before_the_jump(self):
        want=self.start(self.mac);self.hear(self.mac,want,position=12)
        self.mac.soap('Seek',Unit='REL_TIME',Target='00:40:00')
        after=self.hear(self.mac,want,position=13)   # still the old seek count
        self.assertEqual((after['seek'],after['target']),(want['seek']+1,2400))
        self.assertEqual(self.mac.soap('GetPositionInfo')['RelTime'][:5],'00:40')
        self.hear(self.mac,after,position=2401)
        self.assertEqual(self.mac.soap('GetPositionInfo')['RelTime'],'00:40:01')
    def test_a_finished_track_rests_at_the_start(self):
        want=self.start(self.mac)
        after=self.hear(self.mac,want,position=3600,playing=False,ended=True)
        self.assertEqual((after['playing'],after['target'],after['seek']),(False,0,want['seek']+1))
        self.assertEqual(self.mac.soap('GetTransportInfo')['CurrentTransportState'],'PAUSED_PLAYBACK')
        self.assertEqual(self.mac.soap('GetPositionInfo')['RelTime'],'00:00:00')
    def test_a_new_track_ignores_the_last_tracks_reports(self):
        first=self.start(self.mac);self.hear(self.mac,first,position=500)
        second=self.start(self.mac);self.assertNotEqual(first['load'],second['load'])
        self.hear(self.mac,first,position=501)
        self.assertEqual(self.mac.soap('GetPositionInfo')['RelTime'],'00:00:00')
    def test_volume_and_mute_stay_on_this_mac(self):
        self.mac.soap('SetGroupVolume',InstanceID=0,DesiredVolume=140);self.mac.soap('SetGroupMute',InstanceID=0,DesiredMute=1)
        want=self.mac.tick({},True);self.assertEqual((want['volume'],want['muted']),(100,True))
        self.assertEqual(self.mac.soap('GetGroupMute')['CurrentMute'],'1')
        with self.assertRaisesRegex(ValueError,'for Sonos'):self.mac.soap('SetBass',DesiredBass=4)
    def test_leaving_this_mac_stops_its_sound(self):
        want=self.start(self.mac)
        gone=self.hear(self.mac,want,position=5)
        gone=self.mac.tick({'load':want['load'],'seek':want['seek'],'position':6,'playing':True},False)
        self.assertEqual((gone['active'],gone['playing']),(False,False))
    def test_controls_reach_this_mac_and_never_the_network(self):
        room=dict(self.local.DEVICE)
        with patch.object(self.s,'mac',self.mac),patch.object(self.s,'devices',[room]),patch.object(self.s,'config',{'selected':[room['id']],'leader':room['id'],'bookmarks':{}}),patch.object(self.s,'sonos_soap') as network:
            self.s.action({'action':'volume','value':30});self.s.action({'action':'mute','value':True})
            self.assertEqual((self.mac.volume,self.mac.muted),(30,True))
            state=self.s.read_room(room);self.assertTrue(state['online']);self.assertEqual(state['volume'],30)
            with self.assertRaisesRegex(ValueError,'for Sonos'):self.s.action({'action':'tune','id':room['id'],'field':'bass','value':3})
            network.assert_not_called()
    def test_play_starts_this_macs_player_without_a_speaker_address(self):
        room=dict(self.local.DEVICE);stop=threading.Event()
        def app():   # the app's player: does what it is told, half a minute in
            want=self.mac.tick({},True)
            while not stop.wait(.05):want=self.mac.tick({'load':want['load'],'seek':want['seek'],'position':30,'duration':3600,'playing':want['playing']},True)
        with patch.object(self.s,'mac',self.mac),patch.object(self.s,'devices',[room]),patch.object(self.s,'rows',[{'id':'a','title':'Set','path':'/music/set.aac'}]),patch.object(self.s,'config',{'selected':[room['id']],'leader':room['id']}),patch.object(self.s,'save'),patch.object(self.s.library,'prepare',return_value='/set.m4a'),patch.object(self.s,'sonos_soap') as network,patch.object(self.s.socket,'socket') as sock:
            threading.Thread(target=app,daemon=True).start()
            try:self.assertEqual(self.s.play_file('a',room)['message'],'Playing Set')
            finally:stop.set()
            self.assertEqual(self.s.config['route'],'/set.m4a');network.assert_not_called();sock.assert_not_called()

class DistributionTests(unittest.TestCase):
    def test_build_metadata_does_not_install_background_service(self):
        import install
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);app=root/'Play Room.app';(app/'Contents').mkdir(parents=True)
            install.write_metadata(app,root/'home')
            self.assertTrue((app/'Contents/Info.plist').exists())
            self.assertFalse((root/'home').exists())

    def test_first_install_creates_support_and_registered_helper(self):
        import install,plistlib
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);home=root/'new user';app=home/'Applications/Play Room.app'
            (app/'Contents').mkdir(parents=True)
            install.write_metadata(app,home,True)
            job=plistlib.loads((home/'Library/LaunchAgents'/f'{install.LABEL}.plist').read_bytes())
            self.assertEqual(job['ProgramArguments'],['/usr/bin/python3',str(app/'Contents/Resources/service/media.py')])
            self.assertTrue((home/'Library/Application Support/Play Room').is_dir())
            self.assertTrue(job['KeepAlive'])

    def test_controller_rejects_missing_token_and_foreign_origins(self):
        import server
        from types import SimpleNamespace
        cases=[
            ({'Host':'127.0.0.1:8776'},False),
            ({'Host':'127.0.0.1:8776','X-Playroom-Token':'test-only'},True),
            ({'Host':'other.example:8776','X-Playroom-Token':'test-only'},False),
            ({'Host':'127.0.0.1:8776','X-Playroom-Token':'test-only','Origin':'https://other.example'},False),
            ({'Host':'127.0.0.1:8776','X-Playroom-Token':'wrong'},False),
        ]
        with patch.object(server,'token','test-only'):
            for headers,expected in cases:
                self.assertEqual(server.Handler.allowed(SimpleNamespace(headers=headers)),expected)

if __name__=='__main__':unittest.main()

class DownloadTests(unittest.TestCase):
    def setUp(self):
        import downloads;self.d=downloads
        self.tool=patch.object(downloads,'tool',return_value='/bin/yt-dlp');self.tool.start()
    def tearDown(self):self.tool.stop()
    def test_link_always_comes_after_end_of_options(self):
        argv=self.d.command('https://www.youtube.com/watch?v=abc')
        self.assertEqual(argv[-2:],['--','https://www.youtube.com/watch?v=abc']);self.assertIn('--no-playlist',argv)
    def test_rejects_non_links_and_option_injection(self):
        for bad in ('--exec rm','file:///etc/passwd','ftp://x','https://a b'):
            with self.assertRaises(ValueError):self.d.command(bad)
    def test_audio_quality_and_format(self):
        argv=self.d.command('https://x.test/v',kind='audio',fmt='mp3',quality='low')
        self.assertEqual(argv[argv.index('--audio-format')+1],'mp3');self.assertEqual(argv[argv.index('--audio-quality')+1],'7')
        lossless=self.d.command('https://x.test/v',fmt='flac')
        self.assertNotIn('--audio-quality',lossless)
    def test_video_caps_height_and_prefers_h264(self):
        argv=self.d.command('https://x.test/v',kind='video',fmt='mp4',quality='medium')
        self.assertIn('height<=720',argv[argv.index('-f')+1]);self.assertTrue(argv[argv.index('-S')+1].startswith('vcodec:h264'))
    def test_size_limit_and_bad_choices(self):
        argv=self.d.command('https://x.test/v',size='200');self.assertEqual(argv[argv.index('--max-filesize')+1],'200M')
        for opts in ({'quality':'ultra'},{'size':'5'},{'fmt':'exe'},{'kind':'video','fmt':'mp3'},{'kind':'other'}):
            with self.assertRaises(ValueError):self.d.command('https://x.test/v',**opts)
    def test_one_download_at_a_time(self):
        downloader=self.d.Downloader();downloader.status={'active':True}
        with self.assertRaisesRegex(ValueError,'already running'):downloader.start({'url':'https://x.test/v'})

class PairTests(unittest.TestCase):
    def test_stereo_pair_sides(self):
        import sonos
        self.assertEqual(sonos.stereo_pair('RINCON_A:RF,RF;RINCON_B:LF,LF'),{'right':'RINCON_A','left':'RINCON_B'})
        self.assertIsNone(sonos.stereo_pair(None));self.assertIsNone(sonos.stereo_pair('RINCON_A:LF,LF'))
    def test_one_side_mutes_the_other_channel(self):
        import server
        room={'id':'bed','name':'Bedroom','ip':'198.51.100.5','coordinator':'bed','pair':{'left':'a','right':'b'}}
        with patch.object(server,'devices',[room]),patch.object(server,'soap') as soap:
            server.set_side('bed','left')
            volumes={c.kwargs['Channel']:c.kwargs['DesiredVolume'] for c in soap.call_args_list}
            self.assertEqual(volumes,{'LF':100,'RF':0})
            with self.assertRaises(ValueError):server.set_side('bed','up')

class SpectrumTests(unittest.TestCase):
    def test_low_and_high_tones_land_in_the_right_bands(self):
        import spectrum
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);audio=root/'tone.m4a'
            # 2 s of a 60 Hz tone, then 2 s of a 5 kHz tone.
            subprocess.run([library.FFMPEG,'-v','error','-f','lavfi','-i','sine=f=60:d=2','-f','lavfi','-i','sine=f=5000:d=2','-filter_complex','[0][1]concat=n=2:v=0:a=1','-c:a','aac',str(audio)],check=True)
            with patch.object(spectrum,'FOLDER',root/'spectrum'):
                maker=spectrum.Spectrum();maker.get('tone',audio)
                deadline=time.monotonic()+20
                while maker.building and time.monotonic()<deadline:time.sleep(.05)
                meta,data=maker.get('tone',audio)
            B=meta['bands'];self.assertEqual(meta['rate'],10);self.assertEqual(len(data),meta['columns']*B)
            loudest=lambda c:max(range(B),key=lambda b:data[c*B+b])
            self.assertLess(loudest(10),B//3);self.assertGreater(loudest(30),B*2//3)

class BlueprintTests(unittest.TestCase):
    def setUp(self):
        import blueprint;self.b=blueprint
    def test_rect_rooms_get_outlines_and_walls(self):
        plan=self.b.normalize({'rooms':[{'name':'Living Room','rect':[0,0,10,12]},{'name':'Bedroom','rect':[10,0,8,12]}],'speakers':[{'room':'living-room','at':[5,1]}]})
        self.assertEqual(plan['rooms'][0]['id'],'living-room');self.assertEqual(plan['rooms'][0]['poly'][2],[10.0,12.0])
        self.assertEqual(len(plan['walls']),7)   # 8 edges, the shared one drawn once
        self.assertEqual(plan['speakers'][0]['at'],[5.0,1.0,2.5])
    def test_explicit_walls_and_aliases_are_kept(self):
        plan=self.b.normalize({'rooms':[{'id':'den','poly':[[0,0],[4,0],[4,4]]}],'walls':[{'a':[0,0],'b':[4,0],'kind':'window'}],'speakers':[{'place':'den','at':[1,1,3],'role':'window'}]})
        self.assertEqual(plan['walls'],[{'a':[0.0,0.0],'b':[4.0,0.0],'kind':'window'}]);self.assertEqual(plan['speakers'][0]['label'],'window')
    def test_bad_blueprints_are_explained(self):
        for bad,words in (([],'object'),({'rooms':[]},'at least one'),({'rooms':[{'rect':[0,0,'x',1]}]},'number'),
                          ({'rooms':[{'name':'A','rect':[0,0,1,1]}],'speakers':[{'room':'B','at':[0,0]}]},'not one of your rooms'),
                          ({'rooms':[{'name':'A','rect':[0,0,1,1]},{'name':'a','rect':[1,0,1,1]}]},'Two rooms'),
                          ({'rooms':[{'name':'A','rect':[0,0,1e9,1]}]},'out of range')):
            with self.assertRaisesRegex(self.b.BlueprintError,words):self.b.normalize(bad)
    def test_starter_layout_from_sonos_rooms(self):
        plan=self.b.automatic([{'id':'a','name':'Kitchen'},{'id':'b','name':'Bedroom','pair':{'left':'x','right':'y'}}])
        self.assertTrue(plan['automatic']);self.assertEqual([r['id'] for r in plan['rooms']],['kitchen','bedroom'])
        self.assertEqual([s['label'] for s in plan['speakers'] if s['place']=='bedroom'],['left','right'])
        self.assertEqual(self.b.automatic([]),{})
    def test_server_import_validates_before_saving(self):
        import server
        with tempfile.TemporaryDirectory() as directory,patch.object(server,'HOME',Path(directory)/'home.json'),patch.object(server,'save'):
            with self.assertRaisesRegex(ValueError,'not valid JSON'):server.save_blueprint('{nope')
            self.assertFalse(server.HOME.exists())
            server.save_blueprint(json.dumps({'rooms':[{'name':'Den','rect':[0,0,5,5]}]}))
            self.assertEqual(server.load_home()['rooms'][0]['id'],'den')

    def test_a_failed_import_changes_nothing(self):
        import server
        with tempfile.TemporaryDirectory() as directory,patch.object(server,'HOME',Path(directory)/'home.json'),patch.object(server,'config',{'layout':{'A':{'place':'den'}}}):
            server.HOME.write_text('{"rooms":[{"name":"Den","rect":[0,0,5,5]}]}')
            with patch.object(server,'save',side_effect=OSError('disk full')):
                with self.assertRaises(OSError):server.save_blueprint(json.dumps({'rooms':[{'name':'New','rect':[0,0,5,5]}]}))
            self.assertEqual(server.load_home()['rooms'][0]['id'],'den');self.assertEqual(server.config['layout'],{'A':{'place':'den'}})
    def test_walls_that_follow_the_rooms_survive_a_round_trip(self):
        rooms=[{'name':f'R{i}','poly':[[i*40+math.cos(k/16*6.283)*9,math.sin(k/16*6.283)*9] for k in range(16)]} for i in range(40)]
        plan=self.b.normalize({'rooms':rooms});self.assertEqual(len(plan['walls']),640);self.assertTrue(plan['autoWalls'])
        self.assertEqual(len(self.b.normalize(json.loads(json.dumps(plan)))['walls']),640)
        self.assertNotIn('autoWalls',self.b.normalize({'rooms':rooms[:1],'walls':[]}))

class MigrationTests(unittest.TestCase):
    def test_old_roomtone_folder_moves_and_keeps_prepared_audio(self):
        import media
        with tempfile.TemporaryDirectory() as directory:
            old=Path(directory)/'Roomtone';new=Path(directory)/'Play Room';(old/'audio').mkdir(parents=True)
            (old/'audio/a.m4a').write_bytes(b'x');(old/'media.json').write_text(json.dumps({'/a.m4a':str(old/'audio/a.m4a'),'/b.m4a':'/elsewhere/b.m4a'}))
            with patch.dict(os.environ,{},clear=False):
                os.environ.pop('PLAYROOM_DATA_DIR',None)
                try:self.assertTrue(media.migrate(old,new))
                finally:os.environ['PLAYROOM_DATA_DIR']=_data.name
            self.assertFalse(old.exists())
            registry=json.loads((new/'media.json').read_text())
            self.assertEqual(registry['/a.m4a'],str(new/'audio/a.m4a'));self.assertEqual(registry['/b.m4a'],'/elsewhere/b.m4a')
            self.assertFalse(media.migrate(old,new))   # only once

class VideoProgressTests(unittest.TestCase):
    def test_progress_is_reported_while_copying(self):
        controller=video.NativeVideo();seen=[]
        class Fake:
            returncode=0
            def __init__(self,*a,**k):self.stdout=iter(['out_time_us=0\n','out_time_us=30000000\n','out_time_us=75000000\n','progress=end\n'])
            def wait(self):return 0
            def poll(self):return 0
        original=controller.progress.__setitem__
        with patch.object(video.subprocess,'check_output',return_value=b'100.0'),patch.object(video.subprocess,'Popen',Fake),patch.object(controller,'progress',{}) as progress:
            controller.run(['ffmpeg','-i','in','out.mp4'],Path('in.mp4'),'k',60)
            self.assertEqual(progress['k'][0],75)
    def test_copy_survives_a_metadata_only_change(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);source=root/'Set.mp4';source.write_bytes(b'x'*10)
            controller=video.NativeVideo();row={'id':'s','videoPath':str(source)}
            with patch.object(video,'STORE',root),patch.object(video,'probe',return_value=('av1',2160)),patch.object(video.threading,'Thread'):
                import hashlib
                legacy=hashlib.sha256((str(source)+str(source.stat().st_mtime_ns)).encode()).hexdigest()[:24]
                (root/'video').mkdir();(root/'video'/f'{legacy}-light.mp4').write_bytes(b'copy')
                first=controller.source(row)['path'];self.assertIsNotNone(first)   # older naming is adopted
                os.utime(source,(1,1))                                               # only the date changes
                self.assertEqual(controller.source(row)['path'],first)

class FurnitureTests(unittest.TestCase):
    def test_furniture_model_and_validation(self):
        import blueprint as b
        data={'rooms':[{'name':'Den','rect':[0,0,15,15]}],
              'speakers':[{'room':'den','model':'five','at':[7,1]}],
              'furniture':[{'kind':'desk','at':[4,3],'size':[4,2],'turn':-90},{'kind':'lamp','at':[3,4]}]}
        plan=b.normalize(data)
        self.assertEqual(b.normalize(plan),plan)
        self.assertEqual(plan['speakers'][0]['model'],'five')
        self.assertEqual(plan['furniture'][0],data['furniture'][0])
        self.assertEqual(plan['furniture'][1],{'kind':'lamp','at':[3,4],'turn':0})
        for update in ({'kind':'couch'},{'kind':[]},{'at':[1]},{'turn':False},{'turn':float('inf')},
                       {'size':[3]},{'size':[0,1]},{'at':[0,10**400]}):
            with self.assertRaisesRegex(b.BlueprintError,'Furniture'):b.normalize({**data,'furniture':[{**data['furniture'][0],**update}]})
        with self.assertRaisesRegex(b.BlueprintError,'model'):b.normalize({**data,'speakers':[{**data['speakers'][0],'model':'unknown'}]})

    def test_starters_fit_and_leave_each_other_clear(self):
        import blueprint as b
        for room,kind in [('Bedroom','bed'),('Family room','sofa'),('Lounge','sofa'),('Living Room','sofa'),
                          ('Dining','chair'),('Kitchen','table'),('Study','office-chair'),('Office','desk'),('This Mac','armchair')]:
            for pair in (False,True):
                plan=b.automatic([{'name':room,'pair':pair}])
                self.assertEqual(plan['view'],{'turn':-24,'tilt':42})
                self.assertIn(kind,[f['kind'] for f in plan['furniture']])
                used=[]
                for f in plan['furniture']+plan['speakers']:
                    x,y=f['at'][:2];w,d=f['size'][:2]
                    if f.get('turn',0)%180:w,d=d,w
                    if f.get('kind')=='sofa':self.assertEqual(f['turn'],180)
                    self.assertTrue(w/2<x<13-w/2 and d/2<y<15-d/2)
                    for a,c,u,v in used:self.assertTrue(abs(a-x)>(w+u)/2 or abs(c-y)>(d+v)/2,(room,f))
                    used.append((x,y,w,d))

class QueueTests(unittest.TestCase):
    def setUp(self):
        import server as s
        self.s=s
        for key,val in dict(rows=[{'id':'a','title':'One'},{'id':'b','title':'Two'}],
                            config={**s.DEFAULTS,'queue':[]},state={'currentId':'a'},preparations=threading.Lock(),
                            transport_version=0,CONFIG=Path(_data.name)/'queue-settings.json').items():
            p=patch.object(s,key,val);p.start();self.addCleanup(p.stop)
        p=patch.object(s,'leader',return_value={'ip':'mock','id':'room'});p.start();self.addCleanup(p.stop)
    def test_end_is_a_transition_not_a_pause_or_sleep(self):
        before={'currentId':'a','leader':'room','updated':10,'transport':'PLAYING','duration':60,'position':58,'version':3}
        after={**before,'updated':12,'position':0,'transport':'STOPPED'}
        end=self.s.ran_out
        self.assertTrue(end(before,after))
        self.assertTrue(end(before,{**after,'updated':40}))
        self.assertFalse(end(None,after))
        self.assertFalse(end(after,after))
        for change in ({'position':57},{'position':1},{'updated':40.001},{'updated':10},{'updated':9},
                       {'currentId':'b'},{'currentId':None},{'leader':'other'},{'version':4},{'transport':'PLAYING'},
                       {'transport':'PAUSED_PLAYBACK'},{'transport':'TRANSITIONING'}):
            self.assertFalse(end(before,{**after,**change}),change)
        for change in ({'position':23},{'duration':0},{'position':0},{'transport':'PAUSED_PLAYBACK'}):
            self.assertFalse(end({**before,**change},after))
        self.assertTrue(end(before,{**after,'currentId':None,'empty':True}))   # some speakers name no track once stopped
        self.assertFalse(end(before,{**after,'currentId':None,'empty':True,'transport':'PLAYING'}))
        mac={**before,'local':True};rest={**after,'local':True,'transport':'PAUSED_PLAYBACK'}
        self.assertTrue(end(mac,rest))
        self.assertFalse(end(mac,{**rest,'position':59}))
        self.assertFalse(end({**mac,'position':30},rest))
        self.assertFalse(end(mac,{**rest,'version':4}))
    def test_order_duplicates_visible_indices_and_persistence(self):
        s=self.s;s.config['queue']=[{'key':'m','id':'missing'},{'key':'n','id':'a'}]
        with patch.object(s,'start_playback',return_value={'preparing':True}) as play:
            s.action({'action':'queueAdd','id':'a'})
            s.action({'action':'queueAdd','id':'carol-jingle-bells','next':True})
            first=s.queue_rows()[0];self.assertEqual((first['id'],first['title']),('carol-jingle-bells','Jingle Bells'))
            self.assertEqual([q['id'] for q in json.loads(s.CONFIG.read_text())['queue']],['carol-jingle-bells','a','a'])
            keys=[q['key'] for q in s.queue_rows()];self.assertEqual(len(set(keys)),3)   # the same track twice is two entries
            s.action({'action':'queueRemove','key':keys[1]})
            s.action({'action':'queuePlay','key':keys[2]});play.assert_called_once_with('a',entry=keys[2])
            s.action({'action':'next'});play.assert_called_with('carol-jingle-bells',entry=keys[0])
            self.assertEqual(len(s.queue_rows()),2)   # they leave the list when they play, not before
            s.config['queue']=[{'key':'x','id':'gone'}];s.advance();s.advance();self.assertEqual(play.call_count,2)
            s.action({'action':'queueAdd','id':'b'});s.action({'action':'queueClear'})
            self.assertEqual(s.queue_rows(),[])
    def test_busy_or_bad_request_does_not_consume_music(self):
        s=self.s;s.config['queue']=[{'key':'k','id':'a'}];s.preparations.acquire()
        for a in ({'action':'queuePlay','key':'k'},{'action':'next'},{'action':'queueAdd','id':'bad'},
                  {'action':'queueRemove','key':'gone'},{'action':'queuePlay'},{'action':'queuePlay','index':0}):
            with self.assertRaises(ValueError):s.action(a)
            self.assertEqual(s.config['queue'],[{'key':'k','id':'a'}])
    def start(self,entry,during=lambda:None,fail=None):
        """Play one entry with a pretend speaker; `during` runs while the audio is being prepared."""
        s=self.s;sent=[]
        def prepare(row,progress):
            during()
            if fail:raise RuntimeError(fail)
            return '/a.m4a'
        def soap(ip,service,action,**args):
            sent.append(action);return {'CurrentTransportState':'PLAYING','RelTime':'0:00:02'}
        s.config['queue']=[{'key':'k','id':'a'},{'key':'l','id':'a'}]
        with patch.object(s,'commands',threading.Lock()),patch.object(s,'leader',return_value={'ip':'mock','id':'room','local':True}),patch.object(s.library,'prepare',side_effect=prepare),patch.object(s,'soap',side_effect=soap),patch.object(s,'preparation',{'active':False}):
            s.start_playback('a',entry=entry);self.assertTrue(s.preparations.acquire(timeout=3));s.preparations.release()
            return sent,[q['key'] for q in s.config['queue']],s.preparation
    def test_an_entry_leaves_the_list_only_when_it_plays(self):
        sent,left,_=self.start('k');self.assertEqual(sent[:2],['SetAVTransportURI','Play']);self.assertEqual(left,['l'])
        sent,left,status=self.start('k',fail='Unreadable');self.assertEqual((sent,left),([],['k','l']));self.assertEqual(status['error'],'Unreadable')
    def test_stop_during_preparation_wins(self):
        s=self.s
        for name in ('pause','stop'):
            sent,left,status=self.start('k',during=lambda:s.action({'action':name}))
            self.assertEqual(sent,[name.capitalize()]);self.assertEqual(left,['k','l']);self.assertFalse(status.get('error'))
        sent,left,_=self.start('k',during=lambda:s.action({'action':'queueClear'}));self.assertEqual((sent,left),([],[]))
    def test_changing_state_on_the_way_to_stopped_still_advances(self):
        import local
        s=self.s;s.config.update(queue=[{'key':'2','id':'b'}],selected=['room'],route='/song',current={'id':'a','title':'One'})
        speaker={'id':'room','name':'Room','ip':'mock','coordinator':'room'};steps=iter([('PLAYING','0:00:59'),('TRANSITIONING','0:00:59'),('STOPPED','0:00:00')]);now={}
        def soap(ip,service,action,**args):
            return {'CurrentTransportState':now['state'],'RelTime':now['at'],'TrackDuration':'0:01:00','TrackURI':'http://x/song','CurrentVolume':'9','CurrentMute':'0','CurrentBass':'0','CurrentTreble':'0','CurrentLoudness':'1'}
        def step(_=0):now['state'],now['at']=next(steps)
        step()
        with patch.object(s,'leader',return_value=speaker),patch.object(s,'devices',[speaker]),patch.object(s,'refresh_devices'),patch.object(s,'soap',side_effect=soap), \
             patch.object(s,'start_playback') as play,patch.object(s.time,'sleep',side_effect=step):
            with self.assertRaises((StopIteration,RuntimeError)):s.poll()
            play.assert_called_once_with('b',entry='2')
    def test_carols_and_regular_files_have_separate_neighbours(self):
        s=self.s
        with patch.object(s,'start_playback') as play:
            s.state['currentId']='b';s.action({'action':'next'});play.assert_called_with('a')
            s.state['currentId']=s.carols[0]['id'];s.action({'action':'previous'});play.assert_called_with(s.carols[-1]['id'])
            s.action({'action':'next'});play.assert_called_with(s.carols[1]['id'])
    def test_poll_consumes_one_item_only_once(self):
        import local
        s=self.s;s.config.update(queue=[{'key':k,'id':i} for k,i in (('1','gone'),('2','b'),('3','a'))],selected=['room'],route='/song',current={'id':'a','title':'One'})
        speaker={**local.DEVICE,'id':'room','coordinator':'room'}
        player=local.Mac();player.uri='/song';player.path='mock';player.playing=True
        player.heard={'position':59,'sampled':time.time(),'duration':60,'playing':True}
        calls=[]
        def step(seconds):
            calls.append(seconds)
            if len(calls)==3:raise StopIteration
            player.tick({'load':player.load,'seek':player.seek,'ended':True,'duration':60},True)
        with patch.object(s,'leader',return_value=speaker),patch.object(s,'devices',[speaker]),patch.object(s,'mac',player),patch.object(s,'last_discovery',time.monotonic()), \
             patch.object(s,'start_playback',return_value={'preparing':True}) as play,patch.object(s.time,'sleep',side_effect=step), \
             patch.object(s,'refresh_devices') as refresh,patch.object(s,'sonos_soap') as external:
            with self.assertRaises(StopIteration):s.poll()
            refresh.assert_not_called();external.assert_not_called();play.assert_called_once_with('b',entry='2')

class ControllerHTTPTests(unittest.TestCase):
    def test_large_blueprints_only_preserve_layout_and_public_catalogue(self):
        import server as s
        class TestHandler(s.Handler):
            def allowed(self):return self.headers.get('X-Playroom-Token')==s.token
        saved={'speaker':{'place':'den','first':'right'}}
        with tempfile.TemporaryDirectory() as root,patch.object(s,'HOME',Path(root)/'home.json'),patch.object(s,'save'), \
             patch.object(s,'config',{**s.DEFAULTS,'layout':saved,'queue':[{'key':'k','id':'carol-silent-night'}]}),patch.object(s,'state',{}), \
             ThreadingHTTPServer(('127.0.0.1',0),TestHandler) as http:
            threading.Thread(target=http.serve_forever,daemon=True).start()
            def request(path='/api/action',a=None):
                req=urllib.request.Request('http://127.0.0.1:'+str(http.server_port)+path,
                    data=json.dumps(a).encode() if a is not None else None,headers={'X-Playroom-Token':s.token})
                with urllib.request.urlopen(req,timeout=5) as response:return json.load(response)
            try:
                data={'rooms':[{'name':'Den','rect':[0,0,13,15]}],'furniture':[{'kind':'chair','at':[4,3]}]*550}
                raw=json.dumps(data);self.assertGreater(len(raw),16384)
                action={'action':'blueprint','keep':True,'text':raw}
                request(a={**action,'text':raw.ljust(1_000_000)})
                self.assertEqual(len(request('/api/home')['furniture']),550)
                self.assertEqual(s.config['layout'],saved)
                for bad in ({**action,'action':'queueClear'},{**action,'junk':raw},{**action,'text':raw.ljust(1_000_001)}):
                    with self.assertRaises(urllib.error.HTTPError) as e:request(a=bad)
                    self.assertEqual(e.exception.code,400);e.exception.close()
                self.assertEqual(request('/api/state')['queue'],[{'key':'k','id':'carol-silent-night','title':'Silent Night'}])
                carols=request('/api/library?q=unmatched')['musicBox']
                self.assertEqual(len(carols),6)
                for row in carols:self.assertEqual(set(row),{'id','title','folder','format','hasVideo'})
                request(a={**action,'keep':False});self.assertNotIn('layout',s.config)
            finally:http.shutdown()

class MusicBoxTests(unittest.TestCase):
    def test_every_bar_and_duration(self):
        import musicbox as m
        for song in m.BOOK:
            bars=list(m.bars(song))
            self.assertTrue(60<=len(bars)*song[1]*15/song[2]<=117)
    def test_familiar_phrases(self):
        """The parts people would notice, as semitones from the key note."""
        import musicbox as m
        tunes={'Deck the Halls':(16,24,[4,6,7,9,11,12,11,9,7]),'Good King Wenceslas':(0,7,[0,0,0,2,0,0,-5]),'Jingle Bells':(0,11,[4,4,4,4,4,4,4,7,0,2,4]),
               'Silent Night':(0,8,[7,9,7,4,7,9,7,4]),'Joy to the World':(0,8,[12,11,9,7,5,4,2,0])}
        for song in m.BOOK:
            if song[0] not in tunes:continue
            notes=[n-60 for _,_,bar in m.bars(song) for n,_ in bar if n];phrase=tunes[song[0]][2]
            self.assertTrue(any(notes[i:i+len(phrase)]==phrase for i in range(len(notes))),song[0])
    def test_render_cache_and_failed_encoding(self):
        import musicbox as m
        from array import array
        with tempfile.TemporaryDirectory() as root,patch.object(m,'mix',return_value=array('f',[.5]*200)) as mix:
            path=Path(root)/'musicbox/test.m4a';row={**m.catalogue()[0],'path':str(path)}
            with patch.object(subprocess,'run',side_effect=RuntimeError('FFmpeg')):
                with self.assertRaises(RuntimeError):m.render(row,None)
            self.assertEqual(list(path.parent.iterdir()),[])
            m.render(row,None);self.assertTrue(path.is_file());m.render(row,None)
            self.assertEqual(mix.call_count,2)
    def test_carol_playback_uses_registered_audio_and_no_library_row(self):
        import server as s,local
        with tempfile.TemporaryDirectory() as root,patch.object(s,'config',{}),patch.object(s,'save'), \
             patch.object(s,'leader',return_value=local.DEVICE),patch.object(s,'rows',[]), \
             patch.object(library,'REGISTRY',Path(root)/'media.json'),patch.object(s.musicbox,'render') as render, \
             patch.object(s,'soap',side_effect=[{},{},{'CurrentTransportState':'PLAYING'},{'RelTime':'00:00:01'}]):
            path=Path(root)/'musicbox/carol-silent-night.m4a';path.parent.mkdir();path.touch()
            row={**s.carols[1],'path':str(path)}
            with patch.object(s,'carols',[row]):s.play_file(row['id'])
            render.assert_called_once()
            self.assertEqual(json.loads(library.REGISTRY.read_text())[s.config['route']],str(path))
            self.assertEqual(s.config['current']['title'],'Silent Night')
            self.assertNotIn('path',s.config['current'])
    def test_encoded_music_box(self):
        """Measure the final stereo AAC. Compare the opening eight notes to the written part."""
        import musicbox as m,math
        from array import array
        def power(samples,note):
            # Goertzel filter at a piano key's fundamental.
            k=2*math.cos(math.tau*440*2**((note-69)/12)/8000)
            p=q=0.
            for v in samples:p,q=k*p-q+v,p
            return p*p+q*q-k*p*q
        with tempfile.TemporaryDirectory() as root,patch.object(library,'STORE',Path(root)):
            for row in m.catalogue():
                with self.subTest(title=row['title']):
                    path=Path(root)/'musicbox'/(row['id']+'.m4a')
                    m.render({**row,'path':str(path)},lambda n:None)
                    def decode(*extra):
                        return array('f',subprocess.check_output([library.FFMPEG,'-v','error','-i',str(path),*extra,'-f','f32le','-']))
                    audio=decode()
                    self.assertTrue(60<=len(audio)/88200<=120)
                    self.assertTrue(.3<max(max(audio),-min(audio))<1)
                    self.assertLess(max(map(abs,audio[:800]+audio[-800:])),.005)
                    del audio
                    samples=decode('-ac','1','-ar','8000','-t','20')
                    song=m.SONGS[row['id']];tick=15/song[2];at=.06
                    opening=[n for _,_,notes in m.bars(song) for n in notes if n[0]][:8]
                    self.assertEqual(len(opening),8)
                    for pitch,length in opening:
                        x=samples[round((at+.01)*8000):round((at+min(.20,length*tick-.005))*8000)]
                        window=[v*math.sin(math.pi*i/len(x))**2 for i,v in enumerate(x)]
                        self.assertEqual(max(range(30,100),key=lambda n:power(window,n)),pitch)
                        at+=length*tick
            self.assertEqual(library.scan([root]),[])

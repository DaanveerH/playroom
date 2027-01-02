import os,atexit,math
import unittest,tempfile,threading,urllib.request,urllib.error,json,subprocess,time
from pathlib import Path
import unittest.mock,urllib.parse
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

class SpotifyTests(unittest.TestCase):
    """The Spotify client is a stand-in on a local port: tests never reach Spotify or change real speakers."""
    SONG='spotify:track:abcdefghij0123456789AB';ALBUM='spotify:album:abcdefghij0123456789AB'
    def setUp(self):
        import spotify
        from http.server import BaseHTTPRequestHandler
        self.spotify=spotify;self.asked=[];self.answers={};test=self
        class Client(BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def reply(self):
                n=int(self.headers.get('Content-Length',0));body=json.loads(self.rfile.read(n)) if n else None
                path,_,query=self.path.partition('?');test.asked.append((path,body if body is not None else query))
                answer=test.answers.get(path);code=answer if isinstance(answer,int) else 200 if answer is not None else 204
                raw=json.dumps(answer).encode() if code==200 else b''
                self.send_response(code);self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
            do_GET=do_POST=reply
        self.http=ThreadingHTTPServer(('127.0.0.1',0),Client);threading.Thread(target=self.http.serve_forever,daemon=True).start()
        self.dir=tempfile.TemporaryDirectory();self.client=spotify.Spotify(Path(self.dir.name)/'spotify');self.client.port=self.http.server_port
        self.addCleanup(self.dir.cleanup);self.addCleanup(self.http.server_close);self.addCleanup(self.http.shutdown)
    def sign_in(self):
        self.client.folder.mkdir(exist_ok=True);(self.client.folder/'state.json').write_text('{"credentials":{"username":"u","data":"abc"}}');self.client.wanted=True
    def test_sign_in_link_then_connected(self):
        self.client.wanted=True;self.answers={'/auth/code':{'url':'https://spotify.com/pair?code=X','code':'X'},'/':{'playback_ready':False}};self.client.look()
        s=self.client.status();self.assertEqual((s['waiting'],s['connected'],s['url']),(True,False,'https://spotify.com/pair?code=X'))
        self.sign_in();self.answers={'/':{'playback_ready':True},'/status':{'username':'listener'}};self.client.look()
        s=self.client.status();self.assertEqual((s['waiting'],s['connected'],s['url'],s['name']),(False,True,'','listener'))
        for bad in ('https://spotify.com.evil.example/pair','http://spotify.com/pair','https://evilspotify.com/'):
            self.answers={'/auth/code':{'url':bad}};self.client.look();self.assertEqual(self.client.url,'')
    def test_client_is_private_restarted_and_stopped(self):
        """Runs a stand-in program in place of go-librespot."""
        tool=Path(self.dir.name)/'go-librespot';tool.write_text('#!/bin/sh\nexec sleep 60\n');tool.chmod(0o755)
        with patch.object(self.spotify,'find_tool',return_value=str(tool)):
            self.client.launch();process=self.client.process
            self.assertEqual(oct(self.client.folder.stat().st_mode&0o777),'0o700')
            config=(self.client.folder/'config.yml').read_text();self.assertIn('"address": "127.0.0.1"',config);self.assertIn('zeroconf_enabled: false',config)
            self.client.stop();self.assertIsNotNone(process.poll());self.assertFalse((self.client.folder/'pid').exists())
    def test_missing_client_says_what_to_install(self):
        with patch.object(self.spotify,'find_tool',return_value=None):
            with self.assertRaisesRegex(self.spotify.SpotifyError,'brew install go-librespot'):self.client.start()
            self.assertFalse(self.client.status()['installed'])
    def test_disconnect_forgets_the_sign_in(self):
        self.sign_in();self.client.disconnect();self.assertFalse(self.client.signed_in());self.assertFalse(self.client.status()['connected'])
    def test_search_and_library(self):
        with self.assertRaisesRegex(self.spotify.SpotifyError,'Connect'):self.client.search('song')
        self.sign_in();self.answers={'/search/tracks':{'items':[{'uri':self.SONG,'name':'Song','artist_names':['Band'],'album_name':'Record','duration':200000,'image_url':'https://i.scdn.co/image/a'}]},
            '/search/albums':{'items':[{'uri':self.ALBUM,'name':'Record','artist_names':['Band'],'year':2020,'image_url':'https://evil.example/x'}]},'/search/playlists':500,
            '/library/playlists':{'items':[{'uri':'spotify:playlist:abcdefghij0123456789AB','name':'Mine','owner_username':'u','length':12,'image_url':None}]}}
        items=self.client.search('song');self.assertEqual([i['kind'] for i in items],['track','album'])   # one failed kind does not hide the rest
        self.assertEqual((items[0]['meta'],items[0]['duration'],items[0]['image']),('Band · Record',200,'https://i.scdn.co/image/a'));self.assertIsNone(items[1]['image'])
        self.assertEqual([i['title'] for i in self.client.library()],['Liked Songs','Mine'])
        self.answers={k:500 for k in ('/search/tracks','/search/albums','/search/playlists')}
        with self.assertRaisesRegex(self.spotify.SpotifyError,'brew upgrade'):self.client.search('song')
    def test_queue_metadata_uses_linked_account(self):
        uri,didl=self.spotify.queue_metadata(self.ALBUM,2311)
        self.assertTrue(uri.startswith('x-rincon-cpcontainer:1004206c'));self.assertIn('SA_RINCON2311_X_#Svc2311-0-Token',didl)
        with self.assertRaises(ValueError):self.spotify.queue_metadata('https://evil.example',2311)
    def play(self,uri,soap,config=None):
        import server
        room={'id':'a','ip':'192.0.2.2','coordinator':'a','name':'Living Room'}
        with patch.object(server,'leader',return_value=room),patch.object(server,'music',self.client),patch.object(server,'soap',side_effect=soap) as calls,patch.object(server,'save'),patch.object(server,'config',{} if config is None else config):
            try:return server.play_spotify(uri,self.client.liked() if uri==self.spotify.LIKED else None),calls.call_args_list
            finally:
                for t in threading.enumerate():
                    if getattr(t,'_target',None) is server.enqueue_rest:t.join(5)
    def test_sonos_plays_it_without_clearing_your_queue(self):
        config={};_,calls=self.play(self.SONG,lambda ip,service,action,**a:{'FirstTrackNumberEnqueued':'8'} if action=='AddURIToQueue' else {},config)
        self.assertEqual([c.args[2] for c in calls],['AddURIToQueue','SetAVTransportURI','Seek','Play']);self.assertEqual(calls[2].kwargs['Target'],8);self.assertEqual(config['spotifyService'],2311)
    def test_other_region_is_tried_then_connect_then_explained(self):
        def european(ip,service,action,**a):
            if action=='AddURIToQueue' and 'SA_RINCON2311_' in a['EnqueuedURIMetaData']:raise RuntimeError('800')
            return {}
        config={};self.play(self.SONG,european,config);self.assertEqual(config['spotifyService'],3079)
        def refuse(*a,**k):raise RuntimeError('800')
        with self.assertRaisesRegex(RuntimeError,'Sonos app'):self.play(self.SONG,refuse)
        self.sign_in();self.answers={'/connect/devices':{'devices':[{'id':'dev','name':'Living Room','is_self':False,'is_offline':False}]}}
        self.play(self.SONG,refuse);self.assertEqual(self.asked[-1],('/connect/command',{'device_id':'dev','endpoint':'play','uri':self.SONG}))
    def test_liked_songs_play_first_and_fill_in(self):
        self.sign_in();uris=[f'spotify:track:abcdefghij01234567{i:04}' for i in range(5)];self.answers={'/context/tracks':{'ready':True,'tracks':[{'uri':u} for u in uris+['spotify:local:x']]}}
        _,calls=self.play(self.spotify.LIKED,lambda *a,**k:{});self.assertEqual([c.args[2] for c in calls].count('AddURIToQueue'),5)
    def test_this_mac_controls_spotify_and_goes_back_to_files(self):
        import local
        mac=local.Mac();self.sign_in();self.answers={'/status':{'paused':False,'stopped':False,'buffering':False,'track':{'uri':self.SONG,'name':'A & B','artist_names':['Band'],'album_name':'R','album_cover_url':'https://i.scdn.co/image/a','position':3000,'duration':200000}}}
        self.client.play_here(self.SONG,40);mac.tune_in(self.client)
        pos=mac.soap('GetPositionInfo');import server;self.assertEqual(server.playing_now(pos,'this-mac'),{'title':'A & B','artist':'Band','album':'R','cover':'https://i.scdn.co/image/a'})
        self.assertEqual((pos['RelTime'],pos['TrackDuration'],mac.soap('GetTransportInfo')),('00:00:03','00:03:20',{'CurrentTransportState':'PLAYING'}))
        mac.soap('Seek',Target='00:01:00');self.assertEqual(self.asked[-1],('/player/seek',{'position':60000}))
        mac.soap('SetVolume',DesiredVolume=20);self.assertEqual(self.asked[-1],('/player/volume',{'volume':20}))
        self.assertFalse(mac.tick({},True)['active']);self.assertEqual(mac.radio,self.client)
        mac.tick({},False);self.assertIsNone(mac.radio);self.assertEqual(self.asked[-1][0],'/player/stop')
    def test_a_refused_play_on_this_mac_is_explained(self):
        self.sign_in();self.answers={'/status':{'stopped':True,'track':None}}
        import server as s,local
        mac=local.Mac()
        with patch.object(self.spotify.time,'sleep'),patch.object(self.spotify.time,'monotonic',side_effect=__import__('itertools').count(0,2)),patch.object(s,'mac',mac),patch.object(s,'music',self.client), \
             patch.object(s,'spotify_plays',1),patch.object(s,'stop_version',1),patch.object(s,'preparation',{}):
            mac.tune_in(self.client);s.confirm_here(1,0);self.assertIs(mac.radio,self.client)   # paused meanwhile: not a refusal
            s.confirm_here(1,1);self.assertIsNone(mac.radio);self.assertIn('did not let this Mac',s.preparation['error']);self.assertEqual(self.asked[-1][0],'/player/stop')
    def test_cover_is_fetched_from_the_speaker_only_by_the_server(self):
        import server
        pos={'TrackMetaData':'<DIDL-Lite xmlns:u="urn:x"><item><u:albumArtURI>/getaa?s=1</u:albumArtURI></item></DIDL-Lite>'}
        self.assertEqual(server.playing_now(pos,'192.0.2.2')['cover'],'http://192.0.2.2:1400/getaa?s=1')
        self.assertEqual(server.playing_now({'TrackMetaData':'NOT_IMPLEMENTED'},'192.0.2.2')['title'],'')
        self.assertEqual(server.playing_now({'TrackMetaData':pos['TrackMetaData'].replace('/getaa?s=1','file:///etc/passwd')},'192.0.2.2')['cover'],'')

class DownloadTests(unittest.TestCase):
    """yt-dlp is a stand-in script here: tests never reach YouTube or SoundCloud."""
    URL='https://www.youtube.com/watch?v=abc'
    def setUp(self):
        import downloads;self.d=downloads;self.dir=tempfile.TemporaryDirectory();self.addCleanup(self.dir.cleanup);self.root=Path(self.dir.name)
        self.script=self.root/'yt-dlp'
        for p in (patch.object(downloads,'tool',return_value=str(self.script)),patch.object(downloads,'need_ffmpeg'),patch.object(downloads,'FOLDER',self.root/'out')):p.start();self.addCleanup(p.stop)
    def fake(self,body):self.script.write_text('#!'+__import__('sys').executable+'\nimport sys,os,time\nroot=os.path.dirname(os.path.abspath(__file__));a=sys.argv\n'+body);self.script.chmod(0o755)
    def finish(self,downloader):
        end=time.monotonic()+15
        while downloader.status.get('active') and time.monotonic()<end:time.sleep(.02)
        self.assertFalse(downloader.status['active']);return downloader.status
    def option(self,argv,name):return argv[argv.index(name)+1]
    def test_link_always_comes_after_end_of_options(self):
        argv=self.d.command(self.URL);self.assertEqual(argv[-2:],['--',self.URL]);self.assertIn('--no-playlist',argv);self.assertIn('--ignore-config',argv)
    def test_rejects_non_links_option_injection_and_spotify(self):
        for bad in ('--exec rm','file:///etc/passwd','ftp://x','https://a b','',None):
            with self.assertRaises(ValueError):self.d.command(bad)
        with self.assertRaisesRegex(ValueError,'Spotify'):self.d.command('https://open.spotify.com/track/x')
        self.assertTrue(self.d.checked('https://notspotify.com/x'))
    def test_audio_quality_and_format(self):
        argv=self.d.command(self.URL,fmt='mp3',quality='low');self.assertEqual((self.option(argv,'--audio-format'),self.option(argv,'--audio-quality')),('mp3','7'))
        self.assertEqual(self.option(self.d.command(self.URL,quality='low'),'-f').split('/')[0],'ba[ext=m4a][abr<=80]')   # kept as the site has it, not converted
        self.assertNotIn('--audio-quality',self.d.command(self.URL,fmt='flac'));self.assertNotIn('--embed-thumbnail',self.d.command(self.URL,fmt='wav'))
    def test_video_caps_height_and_prefers_h264(self):
        argv=self.d.command(self.URL,kind='video',quality='medium');self.assertIn('height<=720',self.option(argv,'-f'));self.assertTrue(self.option(argv,'-S').startswith('vcodec:h264'))
    def test_only_a_part(self):
        argv=self.d.command(self.URL,start='1:00',end='1:02:30');self.assertEqual(self.option(argv,'--download-sections'),'*60-3750');self.assertIn('(60s-3750s)',self.option(argv,'-o'))
        self.assertEqual(self.option(self.d.command(self.URL,start='90',end=''),'--download-sections'),'*90-inf');self.assertNotIn('--download-sections',self.d.command(self.URL,start='',end=''))
        for bad in ({'start':'abc'},{'start':'1:75'},{'start':'10','end':'5'},{'end':'0'},{'start':'5','items':[1]}):
            with self.assertRaises(ValueError):self.d.command(self.URL,**bad)
    def test_songs_from_a_playlist(self):
        argv=self.d.command(self.URL,items=[5,1,5]);self.assertEqual(self.option(argv,'--playlist-items'),'1,5');self.assertIn('--yes-playlist',argv)
        for bad in ([],['1'],[0],[True],[999],'1',list(range(1,300))):
            with self.assertRaises(ValueError):self.d.command(self.URL,items=bad)
    def test_size_limit_and_bad_choices(self):
        self.assertEqual(self.option(self.d.command(self.URL,size='200'),'--max-filesize'),'200M')
        for opts in ({'quality':'ultra'},{'size':'5'},{'fmt':'exe'},{'kind':'other'}):
            with self.assertRaises(ValueError):self.d.command(self.URL,**opts)
    def test_what_a_link_is(self):
        d=self.d;one=d.describe({'title':'Set','uploader':'Band','duration':100,'extractor_key':'Youtube','thumbnails':[{'url':'https://i.ytimg.com/big.jpg','width':1280},{'url':'https://i.ytimg.com/small.jpg','width':320},{'url':'https://evil.example/x.jpg','width':300}],
            'formats':[{'vcodec':'none','acodec':'mp4a','abr':50},{'vcodec':'none','acodec':'mp4a','abr':130},{'vcodec':'avc1','acodec':'none','height':720,'vbr':1000}]},self.URL+'&list=x')
        self.assertEqual((one['kind'],one['site'],one['duration'],one['image'],one['video'],one['inList'],one['preview']),('one','YouTube',100,'https://i.ytimg.com/small.jpg',True,True,False))
        self.assertEqual(one['sizes']['audio'],{'low':625000,'medium':1625000,'best':1625000});self.assertEqual(sorted(one['sizes']['video']),['best','medium'])
        many=d.describe({'_type':'playlist','title':'Record','extractor_key':'SoundcloudSet','playlist_count':2,'entries':[{'url':'https://soundcloud.com/band/first-song'},{'title':'Two','duration':9.7}]},'https://soundcloud.com/band/sets/record')
        self.assertEqual((many['kind'],many['site'],many['video'],many['items']),('list','SoundCloud',False,[{'n':1,'title':'First song','duration':0},{'n':2,'title':'Two','duration':9}]))
        for bad,words in (({'_type':'playlist','entries':[]},'empty'),({'_type':'playlist','entries':[{'_type':'playlist'}]},'channel'),({'live_status':'is_live'},'live stream'),(None,'no music')):
            with self.assertRaisesRegex(ValueError,words):d.describe(bad,self.URL)
        self.assertTrue(d.describe({'formats':[{'format_id':'hls_preview'}],'extractor_key':'Soundcloud'},'https://soundcloud.com/a/b')['preview'])
    def test_later_songs_in_a_set_get_their_names_afterwards(self):
        d=self.d;first=d.describe({'_type':'playlist','title':'R','extractor_key':'SoundcloudSet','entries':[{'url':'https://soundcloud.com/b/one-song'},{'url':'https://api-v2.soundcloud.com/tracks/295'}]},'https://soundcloud.com/b/sets/r')
        self.assertEqual((first['names'],[i['title'] for i in first['items']]),(True,['One song','Song 2']))
        self.fake("print('1\\t61.5\\tOne Song');print('2\\tNA\\tTwo\\twith tab');print('oops');sys.exit(1)")
        self.assertEqual(d.Finder().names('https://soundcloud.com/b/sets/r')['items'],[{'n':1,'title':'One Song','duration':61},{'n':2,'title':'Two\twith tab','duration':0}])
    def test_errors_are_explained(self):
        for said,words in (('ERROR: [youtube] x: Private video. Sign in','private'),('ERROR: [youtube] abc: Video unavailable','Nothing is there'),('ERROR: Unsupported URL: https://x','no music'),('ERROR: [x] a: weird thing','weird thing.*update yt-dlp'),('','update yt-dlp')):self.assertRegex(self.d.explain(said),words)
    def test_lookup_runs_the_tool_and_a_newer_link_wins(self):
        self.fake("time.sleep(5 if 'slow' in a[-1] else 0);print('{\"title\":\"T\",\"extractor_key\":\"Youtube\"}')")
        finder=self.d.Finder();result=[]
        def slow():
            try:finder.lookup('https://x.test/slow')
            except RuntimeError as e:result.append(str(e))
        t=threading.Thread(target=slow);t.start()
        while not finder.process:time.sleep(.01)
        self.assertEqual(finder.lookup(self.URL)['title'],'T');t.join(3);self.assertEqual(result,['Replaced by a newer link.'])
    SAVE="""
here=a[a.index('-P')+1][5:];open(os.path.join(here,'piece.part'),'w').close();log=open(root+'/log','a');log.write(here+chr(10));log.close()
"""
    def test_a_refused_download_is_tried_again_and_leaves_nothing_behind(self):
        self.fake(self.SAVE+"""
n=len(open(root+'/log').read().split());print('RT-TITLE One');print('RT-PROGRESS 500000 1000000 NA')
if n<2:print('ERROR: unable to download video data: HTTP Error 403: Forbidden');sys.exit(1)
f=a[a.index('-P',a.index('-P')+1)+1]+'/one.m4a';open(f,'w').close();print('RT-FILE '+f)
""")
        with patch.object(self.d.time,'sleep',lambda s,real=time.sleep:real(min(s,.02))):
            done=[];downloader=self.d.Downloader(done=lambda files:done.extend(files) or ['id1']);downloader.start({'url':self.URL,'title':'One'});status=self.finish(downloader)
        self.assertEqual((status['message'],status['error'],status['ids'],len(done)),('Saved to your music.',None,['id1'],1))
        folders=(self.root/'log').read_text().split();self.assertEqual(len(folders),2);self.assertFalse(any(Path(f).exists() for f in folders))
    def test_links_wait_in_line_and_stopping_one_starts_the_next(self):
        self.fake(self.SAVE+"""
print('RT-TITLE x',flush=True)
if 'first' in a[-1]:time.sleep(20)
f=root+'/two.m4a';open(f,'w').close();print('RT-FILE '+f)
""")
        downloader=self.d.Downloader();downloader.start({'url':'https://x.test/first','title':'First'});self.assertIn('next in line',downloader.start({'url':'https://x.test/second','title':'Second'})['message'])
        end=time.monotonic()+5
        while not (self.root/'log').exists() and time.monotonic()<end:time.sleep(.02)
        self.assertEqual((downloader.status['title'],downloader.status['waiting']),('First',['Second']));downloader.cancel()
        status=self.finish(downloader);self.assertEqual((status['title'],status['message']),('Second','Saved to your music.'));downloader.dismiss();self.assertEqual(downloader.status,{'active':False})
    def test_saved_files_join_the_library_with_a_clean_name(self):
        import server as s
        folder=self.root/'Music'/(library.NAME+' Downloads');folder.mkdir(parents=True);song=folder/'Band - Song [a1B2-c3].opus';song.touch();other=self.root/'Music'/'Live [2019].mp3';other.touch()
        with patch.object(s,'config',{'roots':[str(self.root/'Music')]}),patch.object(s,'rows',[]),patch.object(s,'save'),patch.object(s.downloads,'FOLDER',folder):
            ids=s.downloaded([str(song)]);self.assertEqual([r['title'] for r in s.rows if r['id'] in ids],['Band - Song']);self.assertIn('Live [2019]',[r['title'] for r in s.rows])
            self.assertEqual(s.config['roots'],[str(self.root/'Music')])   # already inside a folder on the list
    def test_helpers_come_from_a_fixed_list(self):
        import server as s
        with patch.object(s,'helper',{'busy':False}),patch.object(s.library,'find_tool',side_effect=lambda n:'/opt/homebrew/bin/'+n),patch.object(s.subprocess,'run',return_value=unittest.mock.Mock(returncode=0)) as ran:
            for bad in ('rm','--help',None):
                with self.assertRaises(ValueError):s.get_helper({'name':bad})
            s.get_helper({'name':'yt-dlp'});end=time.monotonic()+3
            while s.helper['busy'] and time.monotonic()<end:time.sleep(.01)
            self.assertEqual(ran.call_args.args[0],['/opt/homebrew/bin/brew','upgrade','yt-dlp']);self.assertEqual(s.helper['done'],'is up to date')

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
        self.assertEqual(b.normalize({**data,'speakers':[{**data['speakers'][0],'model':'era-300'}]})['speakers'][0]['model'],'era-300')
        with self.assertRaisesRegex(b.BlueprintError,'model'):b.normalize({**data,'speakers':[{**data['speakers'][0],'model':5}]})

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
            self.assertEqual([q['id'] for q in json.loads(s.CONFIG.read_text())['queue']],['carol-jingle-bells','missing','a','a'])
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
             patch.object(s,'start_playback') as play,patch.object(s.poked,'wait',side_effect=step):
            with self.assertRaises((StopIteration,RuntimeError)):s.poll()
            play.assert_called_once_with('b',entry='2')
    def test_carols_and_regular_files_have_separate_neighbours(self):
        s=self.s
        with patch.object(s,'start_playback') as play:
            s.state['currentId']='b';s.action({'action':'next'});play.assert_called_with('a')
            s.state['currentId']=s.carols[0]['id'];s.action({'action':'previous'});play.assert_called_with(s.carols[-1]['id'])
            s.action({'action':'next'});play.assert_called_with(s.carols[1]['id'])
    def test_a_press_shows_at_once_and_an_older_read_cannot_undo_it(self):
        import local
        s=self.s;s.config.update(selected=['room'],leader='room');speaker={**local.DEVICE,'id':'room','coordinator':'room'}
        player=local.Mac();player.uri='/song';player.path='mock';player.playing=True
        player.heard={'position':20,'sampled':time.time(),'duration':60,'playing':True};s.state.update(playing=True,position=20,updated=time.time())
        with patch.object(s,'soap',side_effect=lambda ip,service,action,**a:player.soap(action,**a)),patch.object(s,'acted_at',0),patch.object(s,'devices',[speaker]),patch.object(s,'mac',player), \
             patch.object(s,'leader',return_value=speaker),patch.object(s,'last_discovery',time.monotonic()),patch.object(s,'refresh_devices'),patch.object(s.poked,'wait',side_effect=StopIteration):
            s.action({'action':'pause'});self.assertFalse(s.state['playing']);self.assertAlmostEqual(s.state['position'],20,delta=1)
            with self.assertRaises(StopIteration):s.poll()          # the player still reports itself playing
            self.assertFalse(s.state['playing'])
            s.acted_at-=s.SETTLE+1
            with self.assertRaises(StopIteration):s.poll()          # later the player has the last word
            self.assertTrue(s.state['playing'])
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
             patch.object(s,'start_playback',return_value={'preparing':True}) as play,patch.object(s.poked,'wait',side_effect=step), \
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

class FirstRunTests(unittest.TestCase):
    """What someone new meets: no settings, no speakers, no FFmpeg, and rooms of every kind."""
    def import_fresh(self,files=(),path=None):
        with tempfile.TemporaryDirectory() as directory:
            for name in files:(Path(directory)/name).write_text('{}')
            env={**os.environ,'PLAYROOM_DATA_DIR':directory}
            if path is not None:env['PATH']=path
            code="import shutil,json;real=shutil.which;"+("shutil.which=lambda *a,**k:None;" if path is not None else "")+"import server as s;s.save();print(json.dumps([s.setup_state(),json.loads(s.CONFIG.read_text())['setup']]))"
            return json.loads(subprocess.check_output([__import__('sys').executable,'-c',code],env=env,cwd=Path(__file__).parent,stderr=subprocess.DEVNULL))
    def test_setup_shows_only_on_a_first_run_and_survives_the_first_save(self):
        self.assertEqual(self.import_fresh()[1],'new')
        for existing in (['settings.json'],['home.json']):self.assertEqual(self.import_fresh(existing)[1],'done')
    def test_opens_without_ffmpeg_and_explains_it_when_playing(self):
        state,_=self.import_fresh(path='/usr/bin:/bin');self.assertEqual(state['tools'],{'brew':False,'ffmpeg':False,'ytdlp':False})
        import server
        with patch.object(library,'find_tool',return_value=None),patch.object(server,'track',return_value={'title':'A'}):
            with self.assertRaisesRegex(RuntimeError,'brew install ffmpeg'):server.start_playback('a')
    def test_refused_network_falls_back_to_this_mac_and_recovers(self):
        import server as s,errno
        config={'known':[],'selected':[],'leader':None,'places':{}}
        with patch.object(s,'config',config),patch.object(s,'devices',[]),patch.object(s,'save'),patch.object(s,'discovery','searching'):
            for code,expected in ((errno.EHOSTUNREACH,'blocked'),(errno.ENETUNREACH,'offline')):
                with patch.object(s,'discover',side_effect=OSError(code,'refused')):s.refresh_devices(force=True)
                self.assertEqual(s.discovery,expected);self.assertTrue(s.on_mac())
            home=[{'id':'home','name':'Den','ip':'192.0.2.9','coordinator':'home'}]
            with patch.object(s,'discover',return_value=['192.0.2.9']),patch.object(s,'topology',return_value=home):s.refresh_devices(force=True)
            self.assertEqual(s.discovery,'found');self.assertFalse(s.on_mac())
    def test_a_queue_survives_the_first_scan(self):
        import server as s
        with patch.object(s,'config',{'queue':[{'key':'k','id':'later'}]}),patch.object(s,'rows',[]),patch.object(s,'scanning',True),patch.object(s,'save'):
            s.advance();self.assertEqual(len(s.config['queue']),1)
            s.queue_action('queueClear',{});self.assertEqual(s.config['queue'],[])
    def test_same_and_non_latin_names_get_their_own_places(self):
        import server as s,blueprint as b
        rooms=[{'id':'a','name':'Bedroom'},{'id':'b','name':'Bedroom'},{'id':'c','name':'\u5bdd\u5ba4'},{'id':'d','name':'\u53a8\u623f'}];plan=b.automatic(rooms)
        self.assertEqual(len(plan['rooms']),4)
        with patch.object(s,'load_home',return_value=plan),patch.object(s,'config',{}):
            self.assertEqual(len({v['place'] for v in s.layout(rooms).values()}),4)
        with patch.object(s,'load_home',return_value=plan),patch.object(s,'config',{'layout':{'a':{'place':''}}}):self.assertEqual(s.layout(rooms)['a']['place'],'')

class HarmTests(unittest.TestCase):
    """Things that once went wrong, or could: each of these cost someone their map, their music or their pause button."""
    def setUp(self):
        import server;self.s=server;self.dir=tempfile.TemporaryDirectory();self.addCleanup(self.dir.cleanup);self.root=Path(self.dir.name)
    def test_a_room_edit_never_replaces_a_map_with_a_mistake_in_it(self):
        s=self.s;home=self.root/'home.json';home.write_text(json.dumps({'name':'Mine','rooms':[{'name':'Den','rect':[0,0,9,9]}],'furniture':[{'kind':'soffa','at':[1,1]}]}));before=home.read_bytes()
        with patch.object(s,'HOME',home),patch.object(s,'save'),patch.object(s,'config',{}),patch.object(s,'devices',[{'id':'a','name':'Den'}]):
            with self.assertRaisesRegex(ValueError,'could not be used'):s.edit_rooms({'op':'add','type':'bedroom'})
            self.assertEqual(home.read_bytes(),before)
            s.draw_home([{'type':'living'}]);self.assertEqual((self.root/'home.json.bak').read_bytes(),before)
    def test_choosing_spotify_wins_over_a_file_being_prepared(self):
        s=self.s;room={'id':'a','ip':'192.0.2.2','coordinator':'a','name':'Den'}
        with patch.object(s,'leader',return_value=room),patch.object(s,'soap',return_value={}),patch.object(s,'save'),patch.object(s,'config',{'queue':[]}),patch.object(s,'transport_version',4),patch.object(s,'stop_version',2):
            s.play_spotify('spotify:track:abcdefghij0123456789AB');self.assertEqual(s.transport_version,5)
            with self.assertRaises(s.Cancelled):s.begin({'title':'f'},'/f.m4a',None,2,None)
    def test_pause_does_not_wait_for_slow_requests(self):
        s=self.s;started=threading.Event();release=threading.Event()
        def slow(*a):started.set();release.wait(5);return []
        for patches,request in (((patch.object(s.library,'scan',side_effect=slow),),{'action':'scan'}),((patch.object(s.music,'liked',side_effect=slow),),{'action':'spotifyPlay','uri':s.spotify.LIKED})):
            started.clear();release.clear()
            with patches[0],patch.object(s,'leader',return_value={'id':'a','ip':'192.0.2.2'}),patch.object(s,'soap',return_value={}) as soap,patch.object(s,'state',{}),patch.object(s,'rows',[]):
                def run():
                    try:s.perform(dict(request))
                    except ValueError:pass
                t=threading.Thread(target=run);t.start();self.assertTrue(started.wait(2));at=time.monotonic();s.perform({'action':'pause'})
                self.assertLess(time.monotonic()-at,1);self.assertEqual(soap.call_args.args[2],'Pause');release.set();t.join()
    def test_one_lost_reply_keeps_your_rooms(self):
        s=self.s;home=[{'id':'a','name':'Den','ip':'192.0.2.9','coordinator':'a'}]
        with patch.object(s,'config',{'known':['192.0.2.9'],'selected':['a'],'leader':'a','places':{}}),patch.object(s,'devices',home),patch.object(s,'misses',0),patch.object(s,'save'),patch.object(s,'discover',return_value=[]),patch.object(s,'topology',side_effect=TimeoutError()):
            for _ in range(3):s.refresh_devices();self.assertFalse(s.on_mac())
            s.refresh_devices();self.assertTrue(s.on_mac())
    def test_a_speaker_that_blinks_out_stays_your_choice(self):
        s=self.s;a={'id':'a','name':'Living','ip':'192.0.2.1','coordinator':'a'};b={'id':'b','name':'Bedroom','ip':'192.0.2.2','coordinator':'b'}
        with patch.object(s,'config',{'known':[],'selected':['b'],'leader':'b','places':{'a':{'rooms':['a','b'],'selected':['b'],'leader':'b'}},'place':'a'}),patch.object(s,'devices',[a,b]):
            for found,expected in (([a],'a'),([a,b],'b')):
                s.use_household(found);s.devices=found;s.remember_rooms();self.assertEqual(s.config['selected'],[expected])
    def test_up_next_keeps_tracks_on_a_missing_drive(self):
        s=self.s
        with patch.object(s,'config',{'queue':[{'key':'1','id':'usb'}]}),patch.object(s,'rows',[{'id':'f','title':'F'}]),patch.object(s,'save'):
            s.queue_action('queueAdd',{'id':'f'});self.assertEqual([q['id'] for q in s.config['queue']],['usb','f']);self.assertEqual([q['id'] for q in s.queue_rows()],['f'])
    def test_damaged_settings_are_set_aside(self):
        s=self.s;path=self.root/'settings.json'
        for bad in ('','[1]','{"a":'):
            path.write_text(bad)
            with patch.object(s,'CONFIG',path):self.assertEqual(s.read_config(),s.DEFAULTS)
            self.assertEqual((self.root/'settings.json.bad').read_text(),bad);self.assertFalse(path.exists())
    def test_long_sets_remember_where_you_stopped(self):
        s=self.s;sample={'currentId':'set','duration':7200,'position':2530,'playing':True}
        with patch.object(s,'config',{}),patch.object(s,'save'),patch.object(s,'place_saved',0.0):
            s.remember_place(sample,now=True);self.assertEqual(s.config['resume'],{'set':2530})
            s.remember_place({**sample,'position':7190},now=True);self.assertEqual(s.config['resume'],{})
            s.remember_place({**sample,'duration':200,'position':100},now=True);self.assertEqual(s.config['resume'],{})
    def test_previous_returns_to_the_start_before_leaving_the_track(self):
        s=self.s
        with patch.object(s,'leader',return_value={'id':'a','ip':'192.0.2.2'}),patch.object(s,'soap',return_value={}) as soap,patch.object(s,'rows',[{'id':'x'},{'id':'y'}]),patch.object(s,'start_playback') as start,patch.object(s,'state',{'currentId':'y','position':900}):
            s.action({'action':'previous'});self.assertEqual(soap.call_args.args[2],'Seek');start.assert_not_called()
            s.state={'currentId':'y','position':2};s.action({'action':'previous'});start.assert_called_once_with('x')
    def test_folders_can_be_taken_off_the_list_without_touching_files(self):
        s=self.s;music=self.root/'m';music.mkdir();song=music/'a.mp3';song.touch()
        with patch.object(s,'config',{'roots':[str(music)]}),patch.object(s,'save'),patch.object(s,'rows',[]):
            with self.assertRaises(ValueError):s.action({'action':'folderRemove','path':'/'})
            self.assertEqual(s.action({'action':'folderRemove','path':str(music)}),{'count':0});self.assertEqual(s.config['roots'],[]);self.assertTrue(song.exists())
    def test_clearing_copies_keeps_what_is_playing_and_everything_else(self):
        s=self.s
        for name in ('audio/old.m4a','audio/now.m4a','spectrum/now.bin','video/old.mp4','home.json'):f=self.root/name;f.parent.mkdir(exist_ok=True);f.write_bytes(b'x'*10)
        with patch.object(s,'STORE',self.root),patch.object(s,'config',{'route':'/now.m4a'}):s.action({'action':'clearCopies'})
        self.assertEqual(sorted(str(f.relative_to(self.root)) for f in self.root.rglob('*') if f.is_file()),['audio/now.m4a','home.json','spectrum/now.bin'])
    def test_disconnect_never_waits_for_a_failing_client(self):
        import spotify
        tool=self.root/'go-librespot';tool.write_text('#!/bin/sh\nexit 1\n');tool.chmod(0o755);client=spotify.Spotify(self.root/'spotify')
        with patch.object(spotify,'find_tool',return_value=str(tool)):
            client.start();time.sleep(1.5);at=time.monotonic();client.disconnect();self.assertLess(time.monotonic()-at,1)
            for _ in range(20):
                if client.watcher is None:break
                time.sleep(.05)
            self.assertIsNone(client.watcher);client.start();self.assertIsNotNone(client.watcher);client.stop()
    def test_presets_match_the_page(self):
        import re
        page=re.search(r"const PROFILES=\{(.*?)\};",(Path(__file__).parent/'web/sound.js').read_text()).group(1)
        self.assertEqual({k:(int(b),int(t),l=='true') for k,b,t,l in re.findall(r'(\w+):\[(-?\d+),(-?\d+),(\w+)\]',page)},self.s.PRESETS)

class DemoTests(unittest.TestCase):
    def test_demo_runs_the_real_server_with_pretend_speakers(self):
        """In a process of its own, because the demo replaces parts of the server."""
        code="""
import sys,time,json;sys.path.insert(0,'scripts');import demo_server as d;s=d.s
d.build('two',open('examples/blueprints/loft.json').read())
def until(check):
    end=time.monotonic()+9
    while time.monotonic()<end:
        if check(s.state):return
        time.sleep(.1)
    raise SystemExit('timed out: '+str(s.state)[:400])
until(lambda t:t.get('playing') and t['title']=='Sunset Session (Live)')
s.perform({'action':'preset','preset':'warm'});until(lambda t:t['rooms'][0]['bass']==2)
s.perform({'action':'group','ids':['R1']});assert s.state['leader']=='R1';until(lambda t:t['playing'] and t['position']>1300)
s.perform({'action':'spotifyPlay','uri':d.SONGS[0]['uri']});until(lambda t:t['source']=='spotify' and t['cover'] and t['artist']=='The Example Band')
s.perform({'action':'playFile','id':'b','resume':True});until(lambda t:t['currentId']=='b' and t['position']>=2530)
print(json.dumps(str(s.STORE)))
"""
        store=json.loads(subprocess.check_output([__import__('sys').executable,'-c',code],cwd=Path(__file__).parent,stderr=subprocess.PIPE,timeout=60));self.assertIn('playroom-demo-',store);self.assertFalse(Path(store).exists())

class DrawHomeTests(unittest.TestCase):
    def setUp(self):
        import blueprint;self.b=blueprint
    def test_every_type_size_and_shape_fits_and_leaves_furniture_clear(self):
        b=self.b
        for kind in b.TYPES:
            for size in b.SIZES:
                for shape in b.SHAPES:
                    for speakers in (0,1,2):
                        plan=b.compose([{'type':kind,'size':size,'shape':shape,'speakers':speakers}]);poly=plan['rooms'][0]['poly'];used=[]
                        self.assertEqual(len(plan['speakers']),speakers)
                        for f in plan['furniture']+plan['speakers']:
                            x,y=f['at'][:2];w,d=f['size'][:2]
                            if f.get('turn',0)%180:w,d=d,w
                            for i,j in ((-1,-1),(1,-1),(1,1),(-1,1)):self.assertTrue(b.inside(x+i*w/2,y+j*d/2,poly),(kind,size,shape,f))
                            for a,c,u,v in used:self.assertTrue(abs(a-x)>=(w+u)/2 or abs(c-y)>=(d+v)/2,(kind,size,shape,f))
                            used.append((x,y,w,d))
    def test_rooms_wrap_into_rows_without_overlapping(self):
        plan=self.b.compose([{'type':'bedroom','shape':s} for s in ('regular','corner','long','regular','long','corner')])
        boxes=[(min(p[0] for p in r['poly']),min(p[1] for p in r['poly']),max(p[0] for p in r['poly']),max(p[1] for p in r['poly'])) for r in plan['rooms']]
        self.assertEqual(len({r['id'] for r in plan['rooms']}),6);self.assertGreater(len({v[1] for v in boxes}),1)
        for i,a in enumerate(boxes):
            for c in boxes[:i]:self.assertTrue(a[0]>=c[2] or c[0]>=a[2] or a[1]>=c[3] or c[1]>=a[3])
    def test_bad_answers_are_refused(self):
        for bad in (None,[],[{}]*41,[{'type':'cave'}],[{'size':'huge'}],[{'shape':'star'}],[{'speakers':3}],[{'speakers':True}],['x']):
            with self.assertRaises(self.b.BlueprintError):self.b.compose(bad)
    def test_metres(self):
        feet=self.b.normalize({'units':'m','wall':1,'view':{'turn':18},'rooms':[{'name':'Den','rect':[0,0,3.048,6.096]}],'furniture':[{'kind':'sofa','at':[1.524,1.524],'turn':90}]})
        self.assertEqual(feet['rooms'][0]['poly'][2],[10.0,20.0]);self.assertEqual(feet['furniture'][0]['turn'],90);self.assertEqual(feet['view']['turn'],18);self.assertEqual(feet['furniture'][0]['at'],[5.0,5.0])
        with self.assertRaisesRegex(self.b.BlueprintError,'Units'):self.b.normalize({'units':'cm','rooms':[{'rect':[0,0,1,1]}]})
    def test_growing_a_room_moves_its_neighbours_and_their_things(self):
        b=self.b;plan=b.compose([{'type':'living','speakers':1},{'type':'bedroom','speakers':2}]);grown=b.edit(plan,{'op':'resize','id':'living-room','axis':'width','value':20})
        self.assertEqual(max(p[0] for p in grown['rooms'][0]['poly']),20);self.assertEqual(min(p[0] for p in grown['rooms'][1]['poly']),20)
        for key in ('furniture','speakers'):
            for before,after in zip(plan[key],grown[key]):
                room=next(i for i,r in enumerate(plan['rooms']) if b.inside(*before['at'][:2],r['poly']))
                self.assertTrue(b.inside(*after['at'][:2],grown['rooms'][room]['poly']))
        with self.assertRaises(b.BlueprintError):b.edit(plan,{'op':'resize','id':'living-room','axis':'width','value':1})
    def test_adding_and_removing_a_room(self):
        b=self.b;plan=b.compose([{'type':'living','speakers':1}]);more=b.edit(plan,{'op':'add','type':'bedroom','name':'Guest','speakers':2})
        self.assertEqual([r['id'] for r in more['rooms']],['living-room','guest']);self.assertEqual(len(more['speakers']),3)
        self.assertEqual(b.edit(more,{'op':'add','type':'bedroom','name':'Guest'})['rooms'][-1]['name'],'Guest 2')
        less=b.edit(more,{'op':'remove','id':'guest'});self.assertEqual(less['furniture'],plan['furniture']);self.assertEqual(less['speakers'],plan['speakers'])
        with self.assertRaisesRegex(b.BlueprintError,'at least one'):b.edit(less,{'op':'remove','id':'living-room'})
        with self.assertRaisesRegex(b.BlueprintError,'own walls'):b.edit(b.normalize({'rooms':[{'rect':[0,0,5,5]}],'walls':[]}),{'op':'remove','id':'room-1'})
    def test_drawing_matches_sonos_rooms_and_a_failure_changes_nothing(self):
        import server as s
        with tempfile.TemporaryDirectory() as directory,patch.object(s,'HOME',Path(directory)/'home.json'),patch.object(s,'config',{'layout':{'a':{'place':'old'}}}),patch.object(s,'devices',[{'id':'a'},{'id':'b'}]):
            rooms=[{'name':'Bedroom','type':'bedroom','sonos':'a'},{'name':'Bedroom','type':'bedroom','sonos':'b'},{'name':'Hall','type':'hallway','sonos':'unknown'}]
            with patch.object(s,'save',side_effect=OSError('disk full')):
                with self.assertRaises(OSError):s.draw_home([{'type':'cave'}] and rooms)
            with patch.object(s,'save'):
                s.config['layout']={'a':{'place':'old'}};s.HOME.unlink(missing_ok=True)
                with self.assertRaises(ValueError):s.draw_home([{'type':'cave'}])
                self.assertEqual(s.config['layout'],{'a':{'place':'old'}});self.assertFalse(s.HOME.exists())
                s.draw_home(rooms);self.assertEqual({k:v['place'] for k,v in s.config['layout'].items()},{'a':'bedroom','b':'bedroom-2'})
    def test_examples_are_valid(self):
        for path in (Path(__file__).parent/'examples/blueprints').glob('*.json'):self.assertTrue(self.b.normalize(json.loads(path.read_text()))['rooms'],path)

class IdentityTests(unittest.TestCase):
    def test_a_fork_changes_one_file(self):
        """Everything that could collide with the original app follows app.json."""
        import shutil
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);here=Path(__file__).parent
            for f in here.glob('*.py'):shutil.copy(f,root)
            (root/'app.json').write_text(json.dumps({'name':'Fork Box','id':'com.example.forkbox','author':'A','version':'1.2.3','control_port':9001,'audio_port':9002}))
            env={k:v for k,v in os.environ.items() if k!='PLAYROOM_DATA_DIR'};env['HOME']=directory
            out=json.loads(subprocess.check_output([__import__('sys').executable,'-c',"import json,install,media,downloads;i=install.bundle_info();print(json.dumps([str(media.STORE),str(downloads.FOLDER),install.LABEL,i['CFBundleName'],i['CFBundleIdentifier'],i['ControlPort'],media.AUDIO_PORT]))"],env=env,cwd=root))
            self.assertEqual(out,[directory+'/Library/Application Support/Fork Box',directory+'/Music/Fork Box Downloads','com.example.forkbox.media','Fork Box','com.example.forkbox',9001,9002])
    def test_bad_identity_is_refused(self):
        import identity
        for change in ({'name':'../x'},{'name':'a/b'},{'id':'nope'},{'control_port':80},{'control_port':8775},{'version':'one'}):
            with self.assertRaises(ValueError):identity.check({**identity.APP,**change})
    def test_page_scripts_are_served_by_app_and_demo(self):
        import re
        here=Path(__file__).parent;scripts=re.findall(r'src="(/[a-z]+\.js)"',(here/'web/index.html').read_text());self.assertIn('/app.js',scripts)
        import server as s
        for name in scripts+['/','/index.html','/style.css']:self.assertIn(name,s.PAGES)
        for name in ('/../server.py','/server.py','/app.json'):self.assertNotIn(name,s.PAGES)
        with ThreadingHTTPServer(('127.0.0.1',0),s.Handler) as http:
            threading.Thread(target=http.serve_forever,daemon=True).start()
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{http.server_port}/') as r:
                    self.assertIn("frame-ancestors 'none'",r.headers['Content-Security-Policy']);self.assertIn(b'<!doctype html>',r.read())
                with self.assertRaises(urllib.error.HTTPError) as e:urllib.request.urlopen(f'http://127.0.0.1:{http.server_port}/api/state')
                self.assertEqual(e.exception.code,403);e.exception.close()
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
    def check_encoded(self,row):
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
    def test_every_carol_is_measured(self):
        import musicbox as m
        self.assertEqual({'test_encoded_'+r['id'].replace('-','_') for r in m.catalogue()},{n for n in dir(self) if n.startswith('test_encoded_')})

def _measured(row):return lambda self:self.check_encoded(row)
import musicbox as _box
for _row in _box.catalogue():setattr(MusicBoxTests,'test_encoded_'+_row['id'].replace('-','_'),_measured(_row))   # one test each, so they can run side by side


class TrackIDTests(unittest.TestCase):
    def setUp(self):
        import trackid,server
        self.ids,self.s=trackid,server
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        self.audio=self.root/'audio'/'example.m4a'
        self.audio.parent.mkdir()
        self.audio.touch()
        self.registry=self.root/'registry.json'
        self.registry.write_text(json.dumps({'/example.m4a':str(self.audio)}))
        self.current={'id':'example','title':'Set'}
        self.song={'artist':'Artist','title':'Tune (Extended Mix)','apple':'123456789','isrc':'XXABC2601234'}
        for ctx in (patch.object(trackid,'ROOT',self.root/'Track ID'),patch.object(server,'STORE',self.root),
                    patch.object(library,'REGISTRY',self.registry),patch.object(server,'save'),
                    patch.object(server,'config',{'current':self.current,'route':'/example.m4a','bookmarks':{}}),
                    patch.object(server,'state',{'connected':True,'source':'local','currentId':'example','duration':300,'position':5})):
            ctx.start();self.addCleanup(ctx.stop)
        self.ask={'action':'trackId','id':'example','seconds':150,'provider':'shazam'}

    def test_time_window_stays_in_file(self):
        start=self.ids.start_at
        self.assertEqual([start(x,300) for x in (0,1,20,299)],[0,0,14,288])
        self.assertEqual(start(6,8),0)
        self.assertEqual(start(130,300,24),118)

    def test_selected_moment_only_uses_current_registered_audio(self):
        s=self.s
        with patch.object(self.ids,'run',return_value={'ok':True}) as run:
            for bad in ({'seconds':True},{'seconds':-.5},{'seconds':300},{'seconds':'12'},{'id':'old'},
                        {'provider':'other'},{'provider':'audd'},{'provider':'audd','shareAudio':1}):
                with self.assertRaises(ValueError):s.perform({**self.ask,**bad})
            for change in ({'source':'spotify'},{'connected':False},{'currentId':None}):
                with patch.dict(s.state,change),self.assertRaises(ValueError):s.perform(self.ask)
            with patch.dict(s.config,{'current':{'id':'other'}}),self.assertRaises(ValueError):s.perform(self.ask)
            with patch.dict(s.config,{'route':'/absent.m4a'}),self.assertRaises(ValueError):s.perform(self.ask)
            run.assert_not_called()
            s.perform({**self.ask,'path':'/untrusted/source','provider':'audd','shareAudio':True})
            run.assert_called_once_with(self.audio.resolve(),150,300,'audd',None)
            self.registry.write_text(json.dumps({'/example.m4a':str(self.root/'example.m4a')}))
            (self.root/'example.m4a').touch()
            with self.assertRaises(ValueError):s.perform(self.ask)
            self.assertEqual(run.call_count,1)

    def test_lookup_does_not_lock_transport_or_move_playback(self):
        def network(*args):
            self.assertFalse(self.s.commands.locked())
            self.assertEqual(self.s.state['position'],5)
            return {'attempts':[]}
        with patch.object(self.ids,'run',side_effect=network),patch.object(self.s,'soap') as speakers:
            self.assertEqual(self.s.perform(self.ask),{'attempts':[]})
            speakers.assert_not_called()
        lock=self.ids.LOCKS['shazam']
        with lock,self.assertRaisesRegex(ValueError,'already'):self.s.perform(self.ask)

    def test_pitch_retry_and_second_sample_are_the_same_speed(self):
        ids=self.ids
        with patch.object(ids,'sample',return_value=b'sample') as sample,patch.object(ids,'wav',return_value=b'wav'), \
             patch.object(ids,'tuning',return_value=[.977,1.035]),patch.object(ids,'tempo',return_value=116.2), \
             patch.object(ids,'audd') as audd,patch.object(ids,'shazam',side_effect=[None,self.song,self.song]):
            r=self.s.perform(self.ask)
            self.assertEqual(r['verifySpeed'],1.035)
            second=self.s.perform({**self.ask,'verifySpeed':r['verifySpeed']})
            self.assertEqual([(t['start'],t['speed']) for t in r['attempts']+second['attempts']],[(144,1),(144,1.035),(154,1.035)])
            self.assertEqual(len(sample.call_args_list),2)
            audd.assert_not_called()

    def test_cap_and_cooldown_on_public_fingerprint_requests(self):
        ids=self.ids
        with patch.object(ids,'sample',return_value=b'x'),patch.object(ids,'wav',return_value=b'w'), \
             patch.object(ids,'tuning',return_value=[.98,1.03]),patch.object(ids,'shazam',side_effect=[None,None,self.song]):
            result=self.s.perform(self.ask)
            self.assertEqual(len(result['attempts']),3)
            self.assertNotIn('verifySpeed',result)
        with patch.object(ids,'client',return_value='ShazamIO'),patch.object(ids,'next_fingerprint',0), \
             patch.object(ids.subprocess,'run') as run:
            run.return_value.stdout=b'{"limited":true}'
            for _ in range(2):
                with self.assertRaisesRegex(ValueError,'request limit'):ids.shazam(b'bytes')
            run.assert_called_once()

    def test_pulse_estimate_requires_a_repeating_beat(self):
        import array
        ids=self.ids
        self.assertIsNone(ids.tempo(bytes(12*ids.RATE*2)))
        tone=array.array('h',[int(20000*math.sin(i*.35)) if i%8000<790 else 0 for i in range(12*ids.RATE)])
        self.assertAlmostEqual(ids.tempo(tone.tobytes()),120,delta=.5)

    def test_second_opinion_never_retries_or_sends_metadata(self):
        import io
        ids=self.ids
        opener=unittest.mock.MagicMock()
        opener.open.return_value=io.BytesIO(b'{"status":"success","result":null}')
        pcm=b'\x01\x00'*ids.RATE*12
        with patch.object(ids,'sample',return_value=pcm),patch.object(ids.urllib.request,'build_opener',return_value=opener), \
             patch.object(ids,'tuning') as tune,patch.object(ids,'shazam') as shazam,patch.dict(os.environ,{'AUDD_API_TOKEN':''}):
            r=self.s.perform({**self.ask,'provider':'audd','shareAudio':True})
            self.assertEqual(r['attempts'],[{'start':144,'speed':1,'match':None}])
            opener.open.assert_called_once()
            req=opener.open.call_args.args[0]
            self.assertEqual(req.full_url,'https://api.audd.io/')
            self.assertIn(ids.wav(pcm),req.data)
            self.assertNotIn(b'example',req.data)
            self.assertNotIn(str(self.root).encode(),req.data)
            tune.assert_not_called();shazam.assert_not_called()

    def test_service_results_only_expose_music_metadata(self):
        ids=self.ids
        hit=ids.shazam_match({'matches':[{'offset':80.21}],'track':{'title':self.song['title'],'subtitle':'Artist',
            'isrc':self.song['isrc'],'hub':{'actions':[{'type':'applemusicplay','id':'123456789'}]},'url':'https://example.org'}})
        self.assertEqual(hit,{**self.song,'spotify':'','offset':80.21})
        spotify='A'*22
        other=ids.audd_match({'status':'success','result':{'title':self.song['title'],'artist':'Artist','timecode':'01:20',
            'apple_music':{'id':'123456789'},'spotify':{'id':spotify,'external_ids':{'isrc':self.song['isrc']}}}})
        self.assertEqual(other,{**self.song,'spotify':spotify,'offset':80})
        self.assertEqual(ids.recording('A','B','fake','/unsafe','url')['apple'],'')
        self.assertIsNone(ids.shazam_match({'matches':[]}))
        with self.assertRaises(ValueError):ids.shazam_match({'error':True})
        with self.assertRaises(ValueError):ids.audd_match({'status':'error','error':{'error_code':901}})

    def test_verification_failure_keeps_first_match(self):
        ids=self.ids
        with patch.object(ids,'sample',return_value=b'x'),patch.object(ids,'wav',return_value=b'w'), \
             patch.object(ids,'shazam',side_effect=[self.song,ValueError('Timeout')]),patch.object(ids,'tuning') as tune:
            result=self.s.perform({**self.ask,'seconds':299})
            self.assertEqual(result['attempts'][0]['match'],self.song)
            with self.assertRaisesRegex(ValueError,'Timeout'):
                self.s.perform({**self.ask,'seconds':299,'verifySpeed':result['verifySpeed']})
            tune.assert_not_called()

    def test_cannot_redirect_verification_to_audio_upload_or_unbounded_speed(self):
        with patch.object(self.ids,'sample') as sample:
            for verify in ('1',True,0,-1,50,float('nan')):
                with self.assertRaises(ValueError):self.s.perform({**self.ask,'verifySpeed':verify})
            with self.assertRaises(ValueError):
                self.s.perform({**self.ask,'provider':'audd','shareAudio':True,'verifySpeed':1})
            sample.assert_not_called()

    def test_named_moment_keeps_recording_at_selection(self):
        a={**self.ask,'action':'bookmark','recording':{**self.song,'path':'/bad'}}
        with patch.object(self.s,'leader',return_value={}),patch.object(self.s,'soap') as soap:
            self.s.perform(a)
            marks=self.s.config['bookmarks']['example']
            self.assertEqual(len(marks),1)
            self.assertEqual((marks[0]['time'],marks[0]['name']),(150,'Artist — Tune (Extended Mix)'))
            self.assertEqual(marks[0]['recording'],{**self.song,'spotify':'','offset':None})
            with self.assertRaises(ValueError):self.s.perform(a)
            with self.assertRaises(ValueError):self.s.perform({**a,'id':'other'})
            soap.assert_not_called()

    def test_keyless_local_export_and_cleanup(self):
        import wave
        ids=self.ids
        ids.ROOT.mkdir()
        (ids.ROOT/'brief.txt').write_text('Additional context.')
        with patch.object(ids,'sample',return_value=b'\x01\x00'*ids.RATE*24),patch.object(ids,'audd') as audd,patch.object(ids,'shazam') as shazam:
            result=self.s.perform({**self.ask,'provider':'clip'})
            self.assertEqual((result['start'],result['length'],result['extra']),(138,24,'Additional context.'))
            clip=Path(result['path'])
            self.assertEqual(clip.stat().st_mode&0o777,0o600)
            with wave.open(str(clip)) as wav:self.assertEqual(wav.getnframes(),24*ids.RATE)
            self.assertNotIn(clip.name,self.registry.read_text())
            other=clip.with_name('keep.wav');other.touch()
            for path in [other,clip]:os.utime(path,(1,1))
            ids.prune_clips();self.assertFalse(clip.exists());self.assertTrue(other.exists())
            audd.assert_not_called();shazam.assert_not_called()

    @unittest.skipUnless(library.find_tool('ffmpeg'),'FFmpeg required')
    def test_spectral_tuning_on_off_pitch_test_tone(self):
        ids=self.ids
        subprocess.run([library.FFMPEG,'-v','error','-y','-f','lavfi','-i','sine=frequency=851.8:duration=13','-c:a','aac',str(self.audio)],check=True)
        pcm=ids.sample(self.audio,1,12)
        self.assertAlmostEqual(len(pcm)/(ids.RATE*2),12,delta=.05)
        self.assertTrue(any(abs(v-880/851.8)<.003 for v in ids.tuning(pcm)))
        self.assertEqual(ids.tuning(bytes(len(pcm))),[])

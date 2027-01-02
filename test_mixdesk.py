"""Tests use a temporary library and non-musical impulses only."""
import array
import importlib.util
import json
import math
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import wave

import library
import mixdesk
import spotify


class Sources(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.wav = self.root/'sample.wav'
        self.row = {'id':'library-1', 'title':'Pulse', 'folder':'Jams', 'path':str(self.wav),
                    'videoPath':'private', 'extra':'private'}
        self.cache = self.root/'pcm'
        folders = patch.multiple(mixdesk, MIX=self.root, CACHE=self.cache)
        folders.start()
        self.addCleanup(folders.stop)

    def pulses(self, seconds=15):
        rate = 11025
        f = array.array('h', [0])*(seconds*rate)
        for j in range(2*seconds):
            start = round(j*rate/2)
            for i in range(800):
                f[start+i] = int((1-i/800)*24000*math.cos(2*math.pi*69*i/rate))
        if sys.byteorder != 'little':
            f.byteswap()
        with wave.open(str(self.wav),'wb') as stream:
            stream.setparams((1,2,rate,0,'NONE',''))
            stream.writeframes(f.tobytes())

    def test_catalogue_redacts_files_and_invalid_cues(self):
        cues = [{'id':'library-1','start':20,'path':'private'},
                {'id':'library-1','start':True},{'id':[], 'start':2},
                {'id':'missing','start':1},None]
        (self.root/'cues.json').write_text(json.dumps(cues))
        profile = dict(bpm=121,sets=4,windows=22,flatMae=.8,labels='private')
        (self.root/'profiles.json').write_text(json.dumps({'me':profile,'km':{},'private':profile}))
        data = mixdesk.catalogue([self.row])
        self.assertNotIn('private',json.dumps(data))
        self.assertNotIn(str(self.root),json.dumps(data))
        self.assertEqual(data['cues'],[dict(id='library-1',title='Pulse',folder='Jams',start=20)])
        self.assertEqual(set(data['profiles']),{'me'})

    def test_private_config_is_optional(self):
        for raw in ('null','invalid','42','{}','"foo"'):
            for name in ('cues','profiles'):
                (self.root/(name+'.json')).write_text(raw)
            data = mixdesk.catalogue([self.row])
            self.assertEqual(data['profiles'],{})
            self.assertEqual(data['cues'],[])
            self.assertEqual(data['demo'],[])

    def test_unregistered_files_and_links_are_refused(self):
        self.wav.touch()
        symlink = self.root/'alias'
        symlink.symlink_to(self.wav)
        with patch.object(mixdesk,'run') as run:
            for row, request in ((self.row,{'id':str(self.wav)}),
                                 ({'id':'library-1'},{'id':'library-1','path':str(self.wav)}),
                                 (dict(self.row,path=str(symlink)),{'id':'library-1'}),
                                 (self.row,{'id':'spotify:track:abcdefghijklmnop'})):
                with self.assertRaises(ValueError):
                    mixdesk.prepare([row],request)
            run.assert_not_called()

    def test_cue_is_a_bounded_integer(self):
        self.wav.touch()
        for start in (-1, False, .5, '0', 86400, []):
            with self.assertRaisesRegex(ValueError,'whole number'):
                mixdesk.prepare([self.row],{'id':'library-1','start':start})

    def test_invalid_file_limits(self):
        self.wav.touch()
        with patch.object(library,'need_ffmpeg'),patch.object(mixdesk,'duration',return_value=900):
            with self.assertRaisesRegex(ValueError,'10 minutes'):
                mixdesk.prepare([self.row],{'id':'library-1','full':True})
            with self.assertRaisesRegex(ValueError,'after the cue'):
                mixdesk.prepare([self.row],{'id':'library-1','start':895})
        self.assertFalse(self.cache.exists())

    def test_duration_uses_local_file_protocol(self):
        with patch.object(mixdesk,'run',return_value=b'14.003') as run:
            self.assertAlmostEqual(mixdesk.duration(self.wav),14.003)
            cmd = run.call_args.args[0]
            self.assertEqual(cmd[cmd.index('-protocol_whitelist')+1],'file')
        for invalid in (b'NaN',b'inf',b'N/A',b'11.9'):
            with patch.object(mixdesk,'run',return_value=invalid),self.assertRaises(ValueError):
                mixdesk.duration(self.wav)

    @unittest.skipUnless(shutil.which(library.FFMPEG) and shutil.which(library.FFPROBE),
                         'FFmpeg needed for the local audio conversion')
    def test_pcm_cache_and_beat_estimate(self):
        self.pulses()
        request = {'id':self.row['id'],'start':1}
        result = mixdesk.prepare([self.row],request)
        self.assertAlmostEqual(result['duration'],14,places=2)
        self.assertAlmostEqual(result['bpm'],120,delta=.2)
        self.assertRegex(result['key'],r'^[0-9a-f]{32}$')
        self.assertNotIn(str(self.root),json.dumps(result))
        self.assertAlmostEqual(len(result['wave']),1800,delta=10)
        self.assertTrue(0 < max(result['wave']) <= 1)
        with wave.open(str(self.cache/(result['key']+'.wav')),'rb') as f:
            self.assertEqual((f.getnchannels(),f.getsampwidth(),f.getframerate()),(2,2,44100))
        self.assertEqual(len(result['colours']),2)
        self.assertTrue(all(len(s['tones'])==12 for s in result['colours']))
        with patch.object(mixdesk,'run') as decode:
            self.assertEqual(result,mixdesk.prepare([self.row],request))
            decode.assert_not_called()

    def test_cache_failure_does_not_publish_partial_files(self):
        self.wav.touch()
        with patch.object(library,'need_ffmpeg'),patch.object(mixdesk,'duration',return_value=20), \
                patch.object(mixdesk,'run',side_effect=ValueError('unreadable')):
            with self.assertRaisesRegex(ValueError,'unreadable'):
                mixdesk.prepare([self.row],{'id':self.row['id']})
        self.assertEqual(list(self.cache.glob('*')),[])


class Playlist(unittest.TestCase):
    def test_metadata_only_in_playlist_order(self):
        client = Mock()
        tracks = [{'uri':'spotify:track:abcdefghijk','track':{'name':title,'artist_names':['D'],
                  'audio':'private','album':'private'}} for title in ('Stone','Leaf','Stone')]
        client.ask.return_value = {'tracks':tracks,'ready':True,'cached':3,'length':3}
        for uri in ('spotify:playlist:0123456789abcdef',spotify.LIKED):
            client.reset_mock()
            result = mixdesk.playlist(client,uri)
            self.assertEqual([i['title'] for i in result['items']],['Stone','Leaf','Stone'])
            self.assertNotIn('private',json.dumps(result))
            client.ask.assert_called_once_with('/context/tracks',{'uri':uri})

    def test_only_playlist_references_are_accepted(self):
        client = Mock()
        for uri in ('spotify:track:abcdefghijk','spotify:album:abcdefghijk','../song','',None):
            with self.assertRaises(ValueError):
                mixdesk.playlist(client,uri)
        client.ask.assert_not_called()


class Fitting(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('fit_mix', Path(__file__).parent/'scripts/fit-mix.py')
        cls.model = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.model)

    def test_equal_show_weight_and_held_out_error(self):
        def show(bpm,n):
            return [((j+.5)/n,bpm) for j in range(n)]
        fit = self.model.fit([show(119,4),show(120,12),show(121,6),show(130,3)])
        self.assertEqual(fit,dict(sets=3,windows=22,bpm=120,slope=0,mae=1,flatMae=1))

    def test_credited_slots_cannot_overlap_or_leak_across_holdouts(self):
        resolve = self.model.resolve_labels
        rows = {'show': {'path': 'local'}, 'whole': {'path': 'other'}}
        a = dict(id='show',start=30,end=730)
        b = dict(id='show',start=730,end=1450)
        self.assertEqual(resolve({'adam':[a], 'me':[b,'whole']},rows), {
            'adam':[(rows['show'],30,730)], 'me':[(rows['show'],730,1450),(rows['whole'],0,None)]})
        for labels in ({'km':[a,b]}, {'adam':[a], 'me':[dict(b,start=729)]},
                       {'adam':['show'], 'me':[b]}, {'km':['show','show']},
                       {'me':['missing']}, {'other':['whole']}, {'rampa':[{}]}, {'me':[]}):
            with self.subTest(labels=labels), self.assertRaises(ValueError):
                resolve(labels,rows)
        for start,end in ((-1,750),(False,750),(None,750),(5,float('inf')),
                          (1,float('nan')),(0,599),(0,'1440')):
            with self.subTest(start=start,end=end), self.assertRaises(ValueError):
                resolve({'adam':[dict(a,start=start,end=end)]},rows)

    def test_samples_stay_inside_the_credited_slot(self):
        with patch.object(self.model.subprocess,'check_output',
                          side_effect=[b'7200'] + [b'']*12 + [b'7200']) as probe:
            self.assertEqual(self.model.measure({'path':'test'},3600,4200),[])
            commands = [call.args[0] for call in probe.call_args_list[1:]]
            self.assertEqual([float(c[c.index('-ss')+1]) for c in commands],
                             [3609+i*50 for i in range(12)])
            with self.assertRaises(ValueError):
                self.model.measure({'path':'test'},3600,7201)

    def test_few_shows_keep_preset(self):
        self.assertIsNone(self.model.fit([[(0,120)]*10]*2 + [[(.2,121)]]))


if __name__=='__main__':
    unittest.main()


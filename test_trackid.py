"""Track ID bounds: offline mocks only, no service calls and no real speakers."""
import io
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch


class FakeClock:
    def __init__(self, t=1000.0):
        self.t, self.sleeps = t, []

    def monotonic(self):
        return self.t

    def sleep(self, seconds):
        self.sleeps.append(seconds)
        self.t += seconds


class TrackIDReviewTests(unittest.TestCase):
    def setUp(self):
        import trackid,library
        self.ids,self.library=trackid,library
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        ctx=patch.object(trackid,'ROOT',self.root/'Track ID')
        ctx.start();self.addCleanup(ctx.stop)
        ctx=patch.object(trackid,'next_fingerprint',0.0)
        ctx.start();self.addCleanup(ctx.stop)
        self.song={'artist':'Artist','title':'Tune (Extended Mix)','apple':'123456789','isrc':'XXABC2601234'}

    def test_client_requires_executable_helper_then_songrec(self):
        ids=self.ids
        helper=ids.ROOT/'shazamio'
        (helper/'bin').mkdir(parents=True)
        (helper/'recognize.py').write_text('')
        python=helper/'bin'/'python';python.write_text('')
        os.chmod(python,0o600)
        with patch.object(self.library,'find_tool',return_value=None):
            self.assertEqual(ids.client(),'')
            os.chmod(python,0o700)
            self.assertEqual(ids.client(),'ShazamIO')
        os.chmod(python,0o600)
        with patch.object(self.library,'find_tool',return_value='/opt/homebrew/bin/songrec'):
            self.assertEqual(ids.client(),'SongRec')

    def test_recording_bounds_and_sanitizes_service_fields(self):
        ids=self.ids
        hit=ids.recording(' A\nB\tC ','  Artist  ',' usabc2601234 ',' 123456789 ','A'*22,offset=80.214)
        self.assertEqual(hit,{'title':'A B C','artist':'Artist','isrc':'USABC2601234',
                              'apple':'123456789','spotify':'A'*22,'offset':80.21})
        self.assertEqual(ids.recording('T','A',offset=0)['offset'],0)
        for bad in (True,float('nan'),float('inf'),-1,86400,'12',None):
            self.assertIsNone(ids.recording('T','A',offset=bad)['offset'])
        unsafe=ids.recording('T','A','us abc','/etc/passwd','short')
        self.assertEqual((unsafe['isrc'],unsafe['apple'],unsafe['spotify']),('','',''))
        self.assertEqual(ids.recording('T','A',apple='12 34')['apple'],'')
        for title,artist in (('','A'),('   ','A'),('T',''),(None,'A'),('T',['A'])):
            with self.assertRaises(ValueError):ids.recording(title,artist)

    def test_malformed_service_replies_are_value_errors(self):
        ids=self.ids
        for bad in ([],{'matches':'x'},{'matches':['x']},{'matches':[{}],'track':['x']},
                    {'matches':[{'offset':1}]}):
            with self.assertRaises(ValueError):ids.shazam_match(bad)
        for odd in ({'matches':[{'offset':1}],'track':{'title':'T','subtitle':'A','hub':['x']}},
                    {'matches':[{'offset':1}],'track':{'title':'T','subtitle':'A','hub':{'actions':'x'}}}):
            self.assertEqual(ids.shazam_match(odd)['apple'],'')
        hit=ids.shazam_match({'matches':[{'offset':5}],'track':{'title':'T','subtitle':'A',
            'hub':{'actions':['bad',{'type':'applemusicplay','id':'123456789'}]},'url':'https://example.org'}})
        self.assertEqual(hit,{'title':'T','artist':'A','isrc':'','apple':'123456789','spotify':'','offset':5})
        for bad in ([],{'status':'error','error':'x'},{'status':'error','error':{'error_code':900}},
                    {'status':'success'},{'status':'success','result':['x']}):
            with self.assertRaises(ValueError):ids.audd_match(bad)
        with self.assertRaisesRegex(ValueError,'out of requests'):
            ids.audd_match({'status':'error','error':{'error_code':'902'}})
        with self.assertRaisesRegex(ValueError,'could not check'):
            ids.audd_match({'status':'error','error':{'error_code':7}})
        loose=ids.audd_match({'status':'success','result':{'title':'T','artist':'A',
            'spotify':'x','apple_music':'x','timecode':'bad'}})
        self.assertEqual(loose,{'title':'T','artist':'A','isrc':'','apple':'','spotify':'','offset':None})

    def test_audd_token_validated_before_upload(self):
        ids=self.ids
        sound=ids.wav(b'\x00\x00'*10)
        self.assertIsNone(ids.NoRedirect().redirect_request())
        with patch.object(ids.urllib.request,'build_opener') as opener, \
             patch.dict(os.environ,{'AUDD_API_TOKEN':'bad\r\nX: 1'}):
            with self.assertRaisesRegex(ValueError,'token'):ids.audd(sound)
            opener.assert_not_called()
        opener=MagicMock()
        opener.open.return_value=io.BytesIO(b'{"status":"success","result":null}')
        with patch.object(ids.urllib.request,'build_opener',return_value=opener), \
             patch.dict(os.environ,{'AUDD_API_TOKEN':'  secret-token  '}):
            self.assertIsNone(ids.audd(sound))
            req=opener.open.call_args.args[0]
            self.assertEqual(req.full_url,'https://api.audd.io/')
            self.assertIn(b'secret-token',req.data)
            self.assertNotIn(b'bad',req.data)
            self.assertIn(sound,req.data)

    def test_shazam_spacing_cooldown_and_bad_output(self):
        ids=self.ids
        clock=FakeClock()
        with patch.object(ids,'time',SimpleNamespace(monotonic=clock.monotonic,sleep=clock.sleep)), \
             patch.object(ids,'client',return_value='ShazamIO'),patch.object(ids.subprocess,'run') as run:
            run.return_value.stdout=b'{"matches":[]}'
            self.assertIsNone(ids.shazam(b'wav'))
            self.assertEqual(clock.sleeps,[])
            self.assertIsNone(ids.shazam(b'wav'))
            self.assertEqual(clock.sleeps,[2.5])
            self.assertEqual(run.call_count,2)
            self.assertEqual(run.call_args.kwargs['timeout'],16)
            run.return_value.stdout=b'\xff'
            with self.assertRaisesRegex(ValueError,'did not respond'):ids.shazam(b'wav')
            run.return_value.stdout=b'{"limited":true}'
            with self.assertRaisesRegex(ValueError,'request limit'):ids.shazam(b'wav')
            calls=run.call_count
            with self.assertRaisesRegex(ValueError,'request limit'):ids.shazam(b'wav')
            self.assertEqual(run.call_count,calls)
            clock.t+=61
            run.return_value.stdout=b'{"matches":[]}'
            self.assertIsNone(ids.shazam(b'wav'))

    def test_songrec_gets_only_a_temporary_wav(self):
        ids=self.ids
        clock=FakeClock()
        seen={}
        def fake_run(args,**kwargs):
            path=Path(args[2])
            seen.update(args=args,path=path,data=path.read_bytes(),kwargs=kwargs)
            out=MagicMock()
            out.stdout=b'{"matches":[{"offset":2}],"track":{"title":"T","subtitle":"A","url":"https://example.org"}}'
            return out
        with patch.object(ids,'time',SimpleNamespace(monotonic=clock.monotonic,sleep=clock.sleep)), \
             patch.object(self.library,'find_tool',side_effect=lambda n:'/opt/homebrew/bin/songrec' if n=='songrec' else None), \
             patch.object(ids.subprocess,'run',side_effect=fake_run):
            hit=ids.shazam(b'RIFFdata')
        self.assertEqual(seen['args'][:2],['/opt/homebrew/bin/songrec','audio-file-to-recognized-song'])
        self.assertEqual(seen['path'].name,'sample.wav')
        self.assertEqual(seen['data'],b'RIFFdata')
        self.assertIsNone(seen['kwargs']['input'])
        self.assertFalse(seen['path'].exists())
        self.assertEqual(hit,{'title':'T','artist':'A','isrc':'','apple':'','spotify':'','offset':2})
        self.assertNotIn('url',hit)

    def test_verification_window_boundaries(self):
        ids=self.ids
        with patch.object(ids,'sample',return_value=b's') as sample,patch.object(ids,'wav',return_value=b'w'), \
             patch.object(ids,'shazam',return_value=self.song) as shazam:
            for verify in (0.93,1.07):
                r=ids.identify(Path('/x'),150,300,'shazam',verify)
                self.assertEqual([(a['start'],a['speed']) for a in r['attempts']],[(154,verify)])
            for verify in (0.9299,1.0701,-1,True,'1'):
                with self.assertRaises(ValueError):ids.identify(Path('/x'),150,300,'shazam',verify)
            with self.assertRaises(ValueError):ids.identify(Path('/x'),150,300,'audd',1)
        self.assertEqual(sample.call_count,2)
        self.assertEqual(shazam.call_count,2)

    def test_miss_without_clear_tuning_returns_one_attempt(self):
        ids=self.ids
        with patch.object(ids,'sample',return_value=b's'),patch.object(ids,'wav',return_value=b'w'), \
             patch.object(ids,'tempo',return_value=None),patch.object(ids,'tuning',return_value=[]), \
             patch.object(ids,'shazam',return_value=None) as shazam:
            r=ids.identify(Path('/x'),150,300,'shazam')
        self.assertEqual(r['attempts'],[{'start':144,'speed':1,'match':None}])
        self.assertNotIn('verifySpeed',r)
        self.assertNotIn('warning',r)
        shazam.assert_called_once()

    def test_run_locks_each_provider_and_rejects_unknown(self):
        ids=self.ids
        self.assertEqual(set(ids.LOCKS),{'shazam','audd','clip'})
        with self.assertRaisesRegex(ValueError,'Unknown'):ids.run(Path('/x'),0,300,'other')
        with ids.LOCKS['shazam']:
            with self.assertRaisesRegex(ValueError,'already'):ids.run(Path('/x'),0,300,'shazam')
            with patch.object(ids,'clip',return_value={'path':'p'}) as clip:
                self.assertEqual(ids.run(Path('/x'),0,300,'clip'),{'path':'p'})
                clip.assert_called_once()
        with patch.object(ids,'identify',return_value={'attempts':[]}) as identify:
            self.assertEqual(ids.run(Path('/x'),0,300,'audd'),{'attempts':[]})
            identify.assert_called_once_with(Path('/x'),0,300,'audd',None)

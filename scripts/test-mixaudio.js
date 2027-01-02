'use strict';
// Deterministic offline checks that manual deck controls reach the real audio
// paths: Web Audio node parameters in the portable engine and mixControl
// messages on the native bridge. No browser or native app is launched.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const MixPlan=require('../web/mixplan.js');
const root=path.join(__dirname,'..');
const src=fs.readFileSync(path.join(root,'web/mixaudio.js'),'utf8')+'\n;this.MixAudio=MixAudio;';
function track(i,duration=54,bpm=120){
  const s={tones:Array.from({length:12},(_,j)=>+(i%12===j)),bass:.4+(i%5)*.1,bright:.1+i*.019,level:-26+i};
  return {key:'k'+i,id:i,title:'Track '+i,duration,bpm,offset:.12,trim:1,wave:[.5,.8,.4],colours:[s,s],buffer:{duration}};
}
const plan=MixPlan.make([track(0),track(1)],MixPlan.style('km'),true);
class FakeParam{
  constructor(value=0){this.value=value;this.calls=[]}
  _call(method,...args){this.calls.push({method,args});return this}
  cancelAndHoldAtTime(t){return this._call('cancelAndHoldAtTime',t)}
  cancelScheduledValues(t){return this._call('cancelScheduledValues',t)}
  setValueAtTime(v,t){return this._call('setValueAtTime',v,t)}
  setTargetAtTime(v,t,tc){return this._call('setTargetAtTime',v,t,tc)}
  linearRampToValueAtTime(v,t){return this._call('linearRampToValueAtTime',v,t)}
}
class FakeCtx{
  constructor(){this.currentTime=1;this.sampleRate=44100;this.state='running';this.destination={};this.gains=[];this.sources=[]}
  createGain(){const g={gain:new FakeParam(1),connect(){}};this.gains.push(g);return g}
  createIIRFilter(){return {connect(){}}}
  createBufferSource(){const s={buffer:null,playbackRate:new FakeParam(1),connect(){},start(){this.started=true},stop(){this.stopped=true}};this.sources.push(s);return s}
  async resume(){this.state='running'}
}
(async()=>{
  // ---- portable Web Audio path
  const ctx=new FakeCtx();
  const sandbox={window:{MIX_PORTABLE:{},AudioContext:function(){return ctx}},performance:{now:()=>0},MixPlan,console};
  sandbox.globalThis=sandbox;vm.createContext(sandbox);vm.runInContext(src,sandbox,{filename:'mixaudio.js'});
  const M=sandbox.MixAudio;
  assert.equal(M.portable,true);assert.ok(!M.native);
  assert.equal(M.setControl(0,'gain',.25),true);
  assert.equal(M.setControl(0,'cut',.5),true);
  assert.equal(M.setControl(0,'mid',.4),true);
  assert.equal(M.setControl(0,'high',.6),true);
  assert.equal(M.setControl(0,'tempo',1.05),true);
  assert.equal(M.setControl(1,'gain',.6),true);
  assert.equal(M.setControl(0,'gain',NaN),false);
  assert.equal(M.setControl(0,'nope',.5),false);
  for(const bad of [2,-1,0.5,'0','1',NaN,null,undefined])assert.equal(M.setControl(bad,'gain',.9),false,'bad channel '+bad);
  await M.play(plan,0);
  assert.equal(ctx.sources.length,2);
  assert.equal(ctx.gains.length,17);                 // output + 8 nodes per voice
  const v0=MixPlan.voices(plan,0)[0],v1=MixPlan.voices(plan,0)[1];
  const g0=ctx.gains[1].gain,c0=ctx.gains[2].gain,m0=ctx.gains[3].gain,h0=ctx.gains[4].gain;
  const g1=ctx.gains[9].gain,c1=ctx.gains[10].gain,m1=ctx.gains[11].gain,h1=ctx.gains[12].gain;
  const last=p=>p.calls[p.calls.length-1];
  // manual values replace the scheduled envelope on the real nodes
  assert.equal(last(g0).method,'setTargetAtTime');assert.ok(Math.abs(last(g0).args[0]-.68*.25)<1e-6);
  assert.equal(last(c0).method,'setTargetAtTime');assert.ok(Math.abs(last(c0).args[0]-(-.937*.5))<1e-6);
  assert.equal(last(m0).method,'setTargetAtTime');assert.ok(Math.abs(last(m0).args[0]-(-.937*.4))<1e-6);
  assert.equal(last(h0).method,'setTargetAtTime');assert.ok(Math.abs(last(h0).args[0]-(-.937*.6))<1e-6);
  assert.equal(m1.calls.length,0);assert.equal(h1.calls.length,0);   // channel B mid/high flat
  assert.equal(last(ctx.sources[0].playbackRate).method,'setTargetAtTime');
  assert.ok(Math.abs(last(ctx.sources[0].playbackRate).args[0]-v0.rate*1.05)<1e-6);
  assert.ok(Math.abs(last(g1).args[0]-.68*.6)<1e-6);
  assert.equal(c1.calls.some(c=>c.method==='setTargetAtTime'),false);   // channel B cut still on automation
  // live changes hit the same nodes
  assert.equal(M.setControl(0,'gain',.8),true);
  assert.ok(Math.abs(last(g0).args[0]-.68*.8)<1e-6);
  // releasing hands back to the planned envelope with future ramps restored
  const before=g0.calls.length;
  assert.equal(M.setControl(0,'gain',null),true);
  const after=g0.calls.slice(before);
  assert.equal(after[0].method,'cancelAndHoldAtTime');
  assert.equal(after[1].method,'setTargetAtTime');
  const ramps=after.filter(c=>c.method==='linearRampToValueAtTime');
  assert.ok(ramps.length>0);
  assert.ok(ramps.every(c=>{const pt=v0.auto.find(p=>Math.abs(p[0]-(c.args[1]-1.05))<1e-6);return pt&&Math.abs(c.args[0]-.68*pt[1])<1e-6}));
  // releasing cut hands back to the planned cut envelope (index 2), not gain
  const c0Before=c0.calls.length;
  assert.equal(M.setControl(0,'cut',null),true);
  const cutAfter=c0.calls.slice(c0Before);
  assert.equal(cutAfter[0].method,'cancelAndHoldAtTime');
  const cutRamps=cutAfter.filter(c=>c.method==='linearRampToValueAtTime');
  assert.ok(cutRamps.length>0);
  assert.ok(cutRamps.every(c=>{const pt=v0.auto.find(p=>Math.abs(p[0]-(c.args[1]-1.05))<1e-6);return pt&&Math.abs(c.args[0]-(-.937)*pt[2])<1e-6}));
  assert.ok(cutAfter.every(c=>Number.isFinite(c.args[0])));
  // mid/high release returns to flat with no envelope ramps
  assert.equal(M.setControl(0,'mid',.8),true);
  assert.ok(Math.abs(last(m0).args[0]-(-.937*.8))<1e-6);
  const m0Before=m0.calls.length;
  assert.equal(M.setControl(0,'mid',null),true);
  const midAfter=m0.calls.slice(m0Before);
  assert.equal(midAfter[0].method,'cancelAndHoldAtTime');
  assert.equal(midAfter[midAfter.length-1].method,'setTargetAtTime');
  assert.equal(midAfter[midAfter.length-1].args[0],-0);
  assert.equal(midAfter.some(c=>c.method==='linearRampToValueAtTime'),false);
  // tempo release goes back to the base rate
  assert.equal(M.setControl(0,'tempo',null),true);
  assert.ok(Math.abs(last(ctx.sources[0].playbackRate).args[0]-v0.rate)<1e-6);
  // reset clears every manual override on both decks
  M.setControl(0,'gain',.4);M.setControl(0,'high',.5);M.setControl(1,'cut',.7);
  const g0Before=g0.calls.length,g1Before=g1.calls.length,c1Before=c1.calls.length;
  M.resetControls();
  assert.equal(g1.calls[g1Before].method,'cancelAndHoldAtTime');
  assert.equal(c1.calls[c1Before].method,'cancelAndHoldAtTime');
  assert.equal(last(h0).args[0],-0);
  assert.equal(g0.calls[g0Before].method,'cancelAndHoldAtTime');
  assert.equal(g0.calls[g0Before+1].method,'setTargetAtTime');
  const envAt=(auto,t)=>{
    if(t<=auto[0][0])return auto[0][1];
    const lastPt=auto[auto.length-1];if(t>=lastPt[0])return lastPt[1];
    let lo=0,hi=auto.length-1;
    while(hi-lo>1){const m=(lo+hi)>>1;if(auto[m][0]>t)hi=m;else lo=m}
    const a=auto[lo],b=auto[hi],u=(t-a[0])/(b[0]-a[0]||1);
    return a[1]+(b[1]-a[1])*u;
  };
  const envGain=envAt(v0.auto,ctx.currentTime-1.05);
  const resumed=g0.calls[g0Before+1].args[0];
  assert.ok(Math.abs(resumed-.68*envGain)<1e-6);   // back on the planned envelope
  assert.ok(Math.abs(resumed-.68*.4)>1e-6);        // not the manual .4
  M.halt();
  assert.ok(ctx.sources.every(s=>s.stopped));

  // ---- native bridge path
  const messages=[];const plain=o=>JSON.parse(JSON.stringify(o));
  const win={webkit:{messageHandlers:{native:{postMessage:m=>messages.push(m)}}},MixPlan};
  const sandbox2={window:win,performance:{now:()=>0},MixPlan,console,setTimeout:()=>0,clearTimeout(){}};
  sandbox2.globalThis=sandbox2;vm.createContext(sandbox2);vm.runInContext(src,sandbox2,{filename:'mixaudio.js'});
  const N=sandbox2.MixAudio;
  assert.ok(N.native);assert.equal(N.portable,false);
  assert.equal(typeof win.mixClock,'function');
  assert.equal(N.setControl(0,'gain',.25),true);
  assert.deepEqual(plain(messages.pop()),{action:'mixControl',channel:0,control:'gain',value:.25});
  assert.equal(N.setControl(0,'cut',.5),true);
  assert.deepEqual(plain(messages.pop()),{action:'mixControl',channel:0,control:'cut',value:.5});
  assert.equal(N.setControl(0,'mid',.4),true);
  assert.deepEqual(plain(messages.pop()),{action:'mixControl',channel:0,control:'mid',value:.4});
  assert.equal(N.setControl(0,'high',.6),true);
  assert.deepEqual(plain(messages.pop()),{action:'mixControl',channel:0,control:'high',value:.6});
  assert.equal(N.setControl(0,'tempo',2),true);         // clamped to the allowed trim
  assert.deepEqual(plain(messages.pop()),{action:'mixControl',channel:0,control:'tempo',value:1.08});
  assert.equal(N.setControl(0,'tempo',1.05),true);messages.pop();
  assert.equal(N.setControl(0,'gain',NaN),false);
  for(const bad of [2,-1,0.5,'0','1',NaN,null,undefined])assert.equal(N.setControl(bad,'gain',.9),false,'bad channel '+bad);
  assert.equal(messages.length,0);
  messages.length=0;
  await N.play(plan,0);
  const kinds=messages.map(m=>m.action+':'+(m.control||''));
  assert.equal(kinds[0],'mixStop:');                   // play starts with halt
  assert.equal(kinds[1],'mixStart:');
  assert.deepEqual(plain(messages.slice(2)),[
    {action:'mixControl',channel:0,control:'gain',value:.25},
    {action:'mixControl',channel:0,control:'cut',value:.5},
    {action:'mixControl',channel:0,control:'mid',value:.4},
    {action:'mixControl',channel:0,control:'high',value:.6},
    {action:'mixControl',channel:0,control:'tempo',value:1.05}
  ]);
  messages.length=0;
  assert.equal(N.setControl(0,'gain',null),true);
  assert.deepEqual(plain(messages.pop()),{action:'mixControl',channel:0,control:'gain',value:null});
  N.resetControls();
  const cleared=messages.filter(m=>m.action==='mixControl'&&m.value===null).map(m=>m.control).sort();
  assert.deepEqual(cleared,['cut','high','mid','tempo']);   // gain was already released above
  N.halt();
  assert.equal(messages[messages.length-1].action,'mixStop');
  console.log('mix audio: Web Audio node targets, envelope resume and native mixControl bridge passed');
})().catch(e=>{console.error(e);process.exitCode=1});

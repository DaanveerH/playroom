'use strict';
// Deterministic offline checks of the manual override state and signal model.
const assert=require('node:assert/strict');
const MixPlan=require('../web/mixplan.js');
const MixControl=require('../web/mixcontrol.js');
const near=(a,b,eps=1e-6)=>assert.ok(Math.abs(a-b)<eps,`${a} vs ${b}`);
function track(i,duration=54,bpm=120){
  const s={tones:Array.from({length:12},(_,j)=>+(i%12===j)),bass:.4+(i%5)*.1,bright:.1+i*.019,level:-26+i};
  return {key:'k'+i,id:i,title:'Track '+i,duration,bpm,offset:.12,trim:1,
    wave:Array.from({length:100},(_,j)=>.3+.5*Math.abs(Math.sin(j/9+i))),colours:[s,s]};
}
const plan=MixPlan.make([track(0),track(1)],MixPlan.style('km'),true);
const t0=plan.transitions[0],mid=(t0.start+t0.end)/2;
const raw=MixPlan.frame(plan,mid,true);

// ---- validation and clamping
assert.equal(MixControl.normalize('gain',1.4),1);
assert.equal(MixControl.normalize('gain',-2),0);
assert.equal(MixControl.normalize('cut',.25),.25);
assert.equal(MixControl.normalize('mid',1.5),1);
assert.equal(MixControl.normalize('high',-.5),0);
assert.equal(MixControl.normalize('tempo',2),1.08);
assert.equal(MixControl.normalize('tempo',.5),.92);
assert.equal(MixControl.normalize('tempo',null),null);
assert.equal(MixControl.normalize('gain',undefined),null);
assert.equal(MixControl.normalize('gain',NaN),undefined);
assert.equal(MixControl.normalize('gain','0.5'),undefined);
assert.equal(MixControl.normalize('nope',.5),undefined);
const c=MixControl.create();
assert.equal(c.set(0,'gain',.4),true);
assert.equal(c.set('B','cut',.5),true);
assert.equal(c.set(2,'gain',.5),false);
assert.equal(c.set(0,'nope',.5),false);
assert.equal(c.set(0,'gain',NaN),false);
assert.deepEqual(c.get(),{A:{gain:.4,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:.5,mid:null,high:null,tempo:null}});
assert.equal(c.active('A'),true);assert.equal(c.any(),true);
assert.deepEqual(c.overrides().map(o=>[o.key,o.value]),[['gainA',.4],['cutB',.5]]);

// ---- effective frame: manual gain, bass cut and tempo replace the plan
const m=MixControl.create();
m.set(0,'gain',.25);m.set(0,'cut',.5);m.set(0,'mid',.6);m.set(0,'high',.7);m.set(0,'tempo',1.05);
const first=m.effective(raw,10,true);
assert.equal(first.left.gain,.25);
assert.equal(first.left.cut,.5);
assert.equal(first.left.mid,.6);
assert.equal(first.left.high,.7);
assert.equal(first.right.mid,0);assert.equal(first.right.high,0);
near(first.left.tempoTrim,1.05);
near(first.left.rate,raw.left.item.rate*1.05);
near(first.left.pitch,(raw.left.item.rate*1.05-1)*6);
assert.equal(first.right.gain,raw.right.gain);
assert.equal(first.right.cut,raw.right.cut);
assert.equal(first.right.tempoTrim,1);
near(first.right.rate,raw.right.item.rate);
// the meter is an estimate that follows the manual gain and cut
assert.ok(first.left.meter>0);
assert.notEqual(first.left.meter,raw.left.meter);
near(first.master,Math.min(1,Math.hypot(first.left.meter,first.right.meter)));
const paused=MixControl.create().effective(raw,10,false);
assert.equal(paused.left.meter,0);

// ---- tempo offset: actual source position advances at base rate * trim
{
  const s=MixControl.create();
  s.effective(raw,0,true);                 // establish clock, no override
  s.set(0,'tempo',1.08);
  s.effective(raw,.1,true);                // first frame after takeover snaps blend
  const rate=raw.left.item.rate;
  near(s.offsets.A,.08*rate*.1,1e-4);
  const moved=s.effective(raw,.2,true);
  near(s.offsets.A,.08*rate*.2,1e-4);
  near(moved.left.sec,raw.left.sec+.08*rate*.2,1e-4);
  assert.equal(s.offsets.B,0);
  s.resetOffsets();
  assert.equal(s.offsets.A,0);
  const back=s.effective(raw,.2,true);     // same instant: offset stays reset
  near(back.left.sec,raw.left.sec,1e-6);
  assert.equal(s.get().A.tempo,1.08);      // offsets reset, override stays
  // suspended-render continuity: a 5s gap must accumulate the full tempo delta without capping at 0.5s
  const afterGap=s.effective(raw,5.2,true);
  near(s.offsets.A,.08*rate*5,1e-4);
  near(afterGap.left.sec,raw.left.sec+.08*rate*5,1e-4);
}

// ---- smooth takeover and resume on the display blend
{
  const s=MixControl.create();
  s.effective(raw,0,true);
  const planGain=raw.left.gain;
  s.set(0,'gain',0);
  const a=s.effective(raw,.06,true);
  assert.ok(a.left.gain>0&&a.left.gain<planGain);   // eased away from the plan
  const b=s.effective(raw,.12,true);
  assert.ok(b.left.gain<a.left.gain);
  const settled=s.effective(raw,.5,true);
  near(settled.left.gain,0,1e-4);
  s.set(0,'gain',null);
  const r1=s.effective(raw,.56,true);
  assert.ok(r1.left.gain>0&&r1.left.gain<planGain);
  const r2=s.effective(raw,1.5,true);
  near(r2.left.gain,planGain,1e-4);
  assert.equal(s.active('A'),false);
}

// ---- mid and high ease back to flat on release and lower the estimated meter
{
  const s=MixControl.create();
  s.effective(raw,0,true);
  s.set(0,'mid',1);s.set(0,'high',1);
  const on=s.effective(raw,.06,true);
  assert.ok(on.left.mid>0&&on.left.mid<1);
  const settled=s.effective(raw,.6,true);
  near(settled.left.mid,1,1e-4);near(settled.left.high,1,1e-4);
  assert.ok(settled.left.meter<raw.left.meter);
  s.set(0,'mid',null);s.set(0,'high',null);
  const r=s.effective(raw,.66,true);
  assert.ok(r.left.mid>0&&r.left.mid<1);
  const off=s.effective(raw,2,true);
  near(off.left.mid,0,1e-4);near(off.left.high,0,1e-4);
}
// ---- setAll, reset and copy isolation
{
  const s=MixControl.create();
  assert.equal(s.setAll('B',{gain:.6,cut:.2,tempo:1.02}),true);
  assert.deepEqual(s.get().B,{gain:.6,cut:.2,mid:null,high:null,tempo:1.02});
  const copy=s.get();copy.B.gain=.9;
  assert.equal(s.get().B.gain,.6);
  s.reset();
  assert.equal(s.any(),false);
  assert.deepEqual(s.get(),{A:{gain:null,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}});
}
console.log('mix control: validation, effective gain/cut/tempo, meter estimate, tempo offset and smooth takeover passed');

'use strict';
// Offline checks of the 3D hit targets and value mapping for the live mixer
// controls, using the same physical millimetre coordinates as the meshes.
const assert=require('node:assert/strict');
const MixRig=require('../web/mixrig.js');
const MixControl=require('../web/mixcontrol.js');
const ddj={clear:false,cross:24,travel:46,width:708,depth:361.4};
const clear={clear:true,cross:39,travel:60,width:1629,depth:414.4};
const planeAt=(x,y)=>z=>[x,y,z];
const hitAt=(rig,x,y)=>MixRig.hit(planeAt(x,y),rig);
const near=(a,b,eps=1e-4)=>assert.ok(Math.abs(a-b)<eps,`${a} vs ${b}`);

// ---- existing controls keep their meaning
{
  const f=hitAt(ddj,354,340.7);
  assert.equal(f.kind,'fader');assert.equal(f.control,undefined);assert.equal(f.cross,24);
  near(MixRig.input(f,planeAt(354+12,340.7)),.75);
  assert.equal(hitAt(ddj,31.4,328.5).kind,'play');
  assert.equal(hitAt(ddj,31.4,281.4).kind,'cue');
  assert.equal(hitAt(ddj,75.3,300).kind,'pad');
  assert.equal(hitAt(ddj,122.6+60,146.6).kind,'jog');
  const cf=hitAt(clear,797,392);assert.equal(cf.kind,'fader');assert.equal(cf.control,undefined);
  assert.equal(hitAt(clear,324+34,376).kind,'play');
  assert.equal(hitAt(clear,985+34,325).kind,'cue');
  assert.equal(hitAt(clear,324+155+60,268).kind,'jog');
}

// ---- DDJ-1000-OW: channel faders, EQ knobs and tempo faders for both decks
{
  const a=hitAt(ddj,336,253.8),b=hitAt(ddj,372,253.8);
  assert.deepEqual([a.kind,a.control,a.i],[ 'fader','gain',0]);
  assert.deepEqual([b.kind,b.control,b.i],[ 'fader','gain',1]);
  near(MixRig.input(a,planeAt(336,253.8-23)),1);
  near(MixRig.input(a,planeAt(336,253.8)),.5);
  near(MixRig.input(a,planeAt(336,253.8+23)),0);
  near(MixRig.input(a,planeAt(336,253.8+99)),0);        // clamped
  const ta=hitAt(ddj,223.8,284.5),tb=hitAt(ddj,686.5,284.5);
  assert.deepEqual([ta.kind,ta.control,ta.i],[ 'fader','tempo',0]);
  assert.deepEqual([tb.kind,tb.control,tb.i],[ 'fader','tempo',1]);
  near(MixRig.input(ta,planeAt(223.8,284.5)),0);
  near(MixRig.input(ta,planeAt(223.8,284.5+40)),1);
  near(MixRig.input(ta,planeAt(223.8,284.5-20)),-.5);
  const eqs=[[79.12,'high'],[108.64,'mid'],[138.16,'cut']];
  for(const [y,control] of eqs){
    const A=hitAt(ddj,336,y),B=hitAt(ddj,372,y);
    assert.deepEqual([A.kind,A.control,A.i],['jog',control,0],`DDJ ${control} A`);
    assert.deepEqual([B.kind,B.control,B.i],['jog',control,1],`DDJ ${control} B`);
    assert.ok(A.hint.startsWith('Deck A'));
  }
  // Just outside a knob does not grab it.
  const miss=hitAt(ddj,336,138.16+13);
  assert.ok(!miss||miss.control!=='cut');
}

// ---- Transparent CDJ/DJM: inner active players (A left, B right) and mixer
{
  const a=hitAt(clear,774,308),b=hitAt(clear,819,308);
  assert.deepEqual([a.kind,a.control,a.i],[ 'fader','gain',0]);
  assert.deepEqual([b.kind,b.control,b.i],[ 'fader','gain',1]);
  near(MixRig.input(a,planeAt(774,308-30)),1);
  near(MixRig.input(a,planeAt(774,308+30)),0);
  const ta=hitAt(clear,612,307),tb=hitAt(clear,1273,307);
  assert.deepEqual([ta.kind,ta.control,ta.i],[ 'fader','tempo',0]);
  assert.deepEqual([tb.kind,tb.control,tb.i],[ 'fader','tempo',1]);
  for(const [y,control] of [[75,'high'],[118,'mid'],[161,'cut']]){
    const A=hitAt(clear,774,y),B=hitAt(clear,819,y);
    assert.deepEqual([A.kind,A.control,A.i],['jog',control,0],`clear ${control} A`);
    assert.deepEqual([B.kind,B.control,B.i],['jog',control,1],`clear ${control} B`);
  }
}

// ---- kinds stay in the two gesture kinds W1's pointermove accepts
for(const rig of [ddj,clear]){
  for(const [x,y] of [[336,253.8],[223.8,284.5],[336,138.16]]){
    const h=MixRig.hit(planeAt(x,y),rig);
    if(h&&h.control)assert.ok(['fader','jog'].includes(h.kind),'W1 gesture kind '+h.kind);
  }
}

// ---- tempo fader position maps back to the trim it shows
{
  const baseRate=121/120,cy=284.5;
  const item=hitAt(ddj,223.8,cy);
  const pitchAt=trim=>((baseRate*trim)-1)*6;
  near(MixRig.input(item,planeAt(223.8,cy+pitchAt(1)*40)),pitchAt(1));
  const trim=(pitch,rate)=>Math.min(1.08,Math.max(.92,(pitch/6+1)/rate));
  near(trim(MixRig.input(item,planeAt(223.8,cy+pitchAt(1)*40)),baseRate),1);
  near(trim(MixRig.input(item,planeAt(223.8,cy+pitchAt(1.08)*40)),baseRate),1.08);
  near(trim(MixRig.input(item,planeAt(223.8,cy+pitchAt(.92)*40)),baseRate),.92);
}

// ---- pointer cancellation restores the pre-gesture override
{
  const c=MixControl.create();
  c.set(0,'gain',.2);
  const before=c.get().A.gain;
  c.set(0,'gain',.8);assert.equal(c.get().A.gain,.8);
  c.set(0,'gain',before);assert.equal(c.get().A.gain,.2);
  const d=MixControl.create();
  const none=d.get().A.gain;
  d.set(0,'gain',.6);d.set(0,'gain',none);assert.equal(d.get().A.gain,null);
}

// ---- shader part IDs for Mid/High EQ never collide with inactive meter part 14 or cross-wire decks
{
  const fs=require('node:fs'),path=require('node:path');
  const hw=fs.readFileSync(path.join(__dirname,'../web/mixhardware.js'),'utf8');
  const rig=fs.readFileSync(path.join(__dirname,'../web/mixrig.js'),'utf8');
  assert.ok(hw.includes('part===2?15:17')&&hw.includes('part===2?16:18'),'Mid/High part IDs must map A=15/16, B=17/18');
  assert.ok(rig.includes('if(part>=15 && part<=18)')&&rig.includes('part==15?live[4].x:part==16?live[4].y:part==17?live[5].x:live[5].y'),
    'Shader must bind 15=A.mid, 16=A.high, 17=B.mid, 18=B.high without colliding with part 14');
}
console.log('mix rig controls: 3D hit targets, input mapping, W1 gesture kinds, part IDs and cancellation passed');

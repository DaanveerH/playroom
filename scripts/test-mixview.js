'use strict';
// Optional check of the automix view model, using only Node built-ins.
const assert=require('node:assert/strict');
const MixPlan=require('../web/mixplan.js');
const MixView=require('../web/mixview.js');
const near=(a,b,eps=1e-5)=>assert.ok(Math.abs(a-b)<eps,`${a} vs ${b}`);
function track(i,duration=54,bpm=120){
  const signature={tones:Array.from({length:12},(_,j)=>+(i%12===j)),bass:.4+(i%5)*.1,bright:.1+i*.019,level:-26+i};
  return {key:'k'+i,id:i,title:'Track '+i,duration,bpm,offset:.12,trim:1,wave:[.5,.8,.4],colours:[signature,signature]};
}
const style=MixPlan.style('km');
const two=MixPlan.make([track(0),track(1)],style,true);
const three=MixPlan.make([track(0),track(1),track(2)],style,true);
const idle={t:0,beat:0,bpm:121,cross:.5,left:{sec:0,cut:0,meter:0,gain:0,pitch:0,track:{duration:1,title:'Play Room',wave:[]}},right:{sec:0,cut:0,meter:0,gain:0,pitch:0,track:{duration:1,title:'Play Room',wave:[]}},master:0,playing:false,transition:null,blending:false,bass:0,index:0,bar:1};

// ---- status text mirrors the transport line
const t0=three.transitions[0],t1=three.transitions[1],mid0=(t0.start+t0.end)/2,mid1=(t1.start+t1.end)/2;
assert.equal(MixView.status(MixPlan.frame(three,0,true),three),'8-bar blend in 4 bars');
assert.equal(MixView.status(MixPlan.frame(three,mid0,true),three),'A → B  ·  Bass swap');
assert.equal(MixView.status(MixPlan.frame(three,mid1,true),three),'B → A  ·  Bass swap');
assert.equal(MixView.status(MixPlan.frame(three,three.duration,true),three),'Set complete');
assert.equal(MixView.status(MixPlan.frame(two,(two.transitions[0].end+two.duration)/2,true),two),'Final track');
// Singular copy at the end of a blend and before one.
assert.equal(MixView.status(MixPlan.frame(three,t0.end-.8,true),three),'A → B  ·  1 bar left');
assert.equal(MixView.status(MixPlan.frame(three,t0.end-2.8,true),three),'A → B  ·  2 bars left');
assert.equal(MixView.status(MixPlan.frame(three,t0.start-1.5,true),three),'8-bar blend in 1 bar');
assert.equal(MixView.status(MixPlan.frame(two,28,true),null,{loading:true}),'Preparing the decks…');

// ---- deck mapping is fixed: left is channel A, right is channel B
for(const t of [0,10,16,30,36]){
  const f=MixPlan.frame(three,t,true);
  assert.equal(f.left.item.channel,0);
  assert.equal(f.right.item.channel,1);
}
{
  const v=MixView.create();
  const m=v.update(MixPlan.frame(three,mid0,true),three,{playing:true,now:1});
  assert.equal(m.ready,true);
  assert.equal(m.left.letter,'A');assert.equal(m.right.letter,'B');
  assert.equal(m.left.live,true);assert.equal(m.right.live,true);
  assert.equal(m.left.state,'On air');
  assert.equal(m.blending,true);
  assert.deepEqual(m,MixView.create().update(MixPlan.frame(three,mid0,true),three,{playing:true,now:1}));
}
// meters are estimates and stop when paused; gains stay at the planned value
{
  const v=MixView.create();
  const on=v.update(MixPlan.frame(three,mid0,true),three,{playing:true,now:1});
  const off=v.update(MixPlan.frame(three,mid0,false),three,{playing:false,now:1.04});
  assert.ok(on.left.meter>0&&on.right.meter>0);
  assert.equal(off.left.meter,0);assert.equal(off.right.meter,0);
  assert.equal(off.left.gain,on.left.gain);
  assert.equal(off.playing,false);
}
// unsupported controls are read-only: only cross, channel faders and bass exist
{
  const m=MixView.create().update(MixPlan.frame(three,mid0,true),three,{playing:true,now:1});
  assert.deepEqual(m.controls.map(c=>c.key),['cross','channelA','channelB','bass']);
  assert.ok(m.controls.every(c=>c.automated));
  assert.equal(m.controls.find(c=>c.key==='bass').label,'Bass handoff A → B');
}
// ---- focus and glow follow real movement, not a timer
{
  const v=MixView.create();
  v.update(MixPlan.frame(three,mid0,true),three,{playing:true,now:10});
  const m=v.update(MixPlan.frame(three,mid0+.05,true),three,{playing:true,now:10.05});
  assert.equal(m.mode,'automix');
  assert.ok(m.label.startsWith('Automating · Crossfader'));
  assert.ok(m.label.includes('Fader A')&&m.label.includes('Fader B')&&m.label.includes('Bass → B'));
  assert.ok(m.controls.every(c=>c.moving&&c.strength>0));
  assert.equal(m.controls.find(c=>c.key==='bass').label,'Bass handoff A → B');
  // Bass is outside the handoff window at the very start of a blend.
  const early=v.update(MixPlan.frame(three,t0.start+.05,true),three,{playing:true,now:10.2});
  assert.equal(early.controls.some(c=>c.key==='bass'),false);
}
{
  const v=MixView.create();
  v.update(MixPlan.frame(three,mid0,false),three,{playing:false,now:10});
  const m=v.update(MixPlan.frame(three,mid0+.05,false),three,{playing:false,now:10.05});
  assert.equal(m.mode,'automix');
  assert.equal(m.label,'Paused · Blend A → B');
  assert.ok(m.controls.every(c=>!c.moving&&c.strength===0));
}
// ---- manual override pauses automation and says so once
{
  const v=MixView.create();
  v.update(MixPlan.frame(three,mid0,true),three,{playing:true,now:1});
  const m=v.update(MixPlan.frame(three,16,true),three,{playing:false,manual:'cross',now:1.02});
  assert.equal(m.mode,'manual');
  assert.equal(m.label,'Manual · Crossfader');
  assert.equal(m.announcement,'Manual · Crossfader');
  assert.equal(m.controls.length,1);
  assert.equal(m.controls[0].key,'cross');assert.equal(m.controls[0].manual,true);
  const jog=v.update(MixPlan.frame(three,mid0,true),three,{playing:false,manual:'jogA',now:1.03});
  assert.equal(jog.label,'Manual · Deck A jog');
  assert.equal(jog.announcement,'Manual · Deck A jog');
  const end=v.update(MixPlan.frame(three,mid0,true),three,{playing:true,manual:null,now:1.04});
  assert.equal(end.announcement,'Automix resumed');
}
// ---- announcements happen on changes only
{
  const v=MixView.create(),heard=[];
  const step=(f,state,plan=three)=>{const m=v.update(f,plan,state);if(m.announcement)heard.push(m.announcement);return m};
  step(idle,{loading:true,now:0},null);
  step(MixPlan.frame(three,0,false),{playing:false,now:.1});
  step(MixPlan.frame(three,0.1,true),{playing:true,now:.2});
  for(let t=.5;t<three.duration;t+=.25)step(MixPlan.frame(three,t,t<three.duration-.3),{playing:t<three.duration-.3,now:t});
  step(MixPlan.frame(three,three.duration,false),{playing:false,now:three.duration+1});
  assert.deepEqual(heard,[
    'Preparing the decks…','Mix ready · 3 tracks','Playing',
    'Blending Track 0 into Track 1, 8 bars','Bass on Track 1','Blend complete · Track 1',
    'Blending Track 1 into Track 2, 8 bars','Bass on Track 2','Blend complete · Track 2',
    'Paused','Set complete'
  ]);
}
// A gap after a blend gives one completion message.
{
  const v=MixView.create(),heard=[];
  const step=(f,state)=>{const m=v.update(f,two,state);if(m.announcement)heard.push(m.announcement)};
  step(MixPlan.frame(two,0,true),{playing:true,now:1});
  for(let t=.5;t<two.duration;t+=.25)step(MixPlan.frame(two,t,t<two.duration-.3),{playing:t<two.duration-.3,now:t});
  step(MixPlan.frame(two,two.duration,false),{playing:false,now:two.duration+1});
  assert.deepEqual(heard,[
    'Blending Track 0 into Track 1, 8 bars','Bass on Track 1','Blend complete · Track 1','Paused','Set complete'
  ]);
}
// Jumping back out of a blend is a seek, not a completed blend.
{
  const v=MixView.create(),heard=[];
  const step=(f,state)=>{const m=v.update(f,two,state);if(m.announcement)heard.push(m.announcement)};
  step(MixPlan.frame(two,(two.transitions[0].start+two.transitions[0].end)/2,true),{playing:true,now:1});
  step(MixPlan.frame(two,2,true),{playing:true,now:1.1});
  assert.equal(heard.includes('Blend complete · Track 1'),false);
}
// ---- pads and the crossfader match MixPlan
{
  const item=two.items[0];
  assert.equal(MixView.padAt(item,0.1,two),0);
  assert.equal(MixView.padAt(item,2.1,two),1);   // bar 1 -> pad 2 (floor(1*12/8)=1)
  assert.equal(MixView.padAt(item,6.1,two),2);   // bar 3 -> pad 3
  assert.equal(MixView.padAt(item,22.1,two),7);
  assert.equal(MixView.padAt(item,25,two),-1);
  for(const x of [0,.1,.4,.5,.9,1]){
    const t=MixPlan.timeForCross(two,two.transitions[0],x);
    const f=MixPlan.frame(two,t,true);
    const m=MixView.create().update(f,two,{playing:true,now:1});
    near(m.cross,f.cross);near(m.cross,x,1e-3);
    const cross=m.controls.find(c=>c.key==='cross');
    if(x>0&&x<1){assert.ok(cross);near(cross.value,x,1e-3)}
  }
}
// ---- reduced motion and provenance
assert.deepEqual(MixView.PROVENANCE.map(s=>s.id),['live','planned','estimated','illustrative']);
assert.deepEqual(MixView.cadence(true),{interval:400,glow:false,follow:false});
assert.deepEqual(MixView.cadence(false),{interval:33,glow:true,follow:true});
{
  const m=MixView.create().update(idle,null,{loading:false,reducedMotion:true,now:1});
  assert.equal(m.ready,false);assert.equal(m.reducedMotion,true);
  assert.equal(m.label,'No mix loaded');assert.equal(m.controls.length,0);
  const p=MixView.create().update(idle,null,{loading:true,now:1});
  assert.equal(p.label,'Preparing the decks…');
}
// ---- deck buttons, jog ranges and the crossfader map to real transport moves
{
  const f0=MixPlan.frame(three,mid0,true);
  assert.deepEqual(MixView.deckIntent('play',0,undefined,f0,three),{action:'toggle'});
  const early=MixPlan.frame(three,1,true);   // Deck B has not started yet
  assert.deepEqual(MixView.deckIntent('play',1,undefined,early,three),{action:'move',t:three.items[1].start,running:true});
  assert.deepEqual(MixView.deckIntent('cue',0,undefined,f0,three),{action:'move',t:three.items[0].start,running:false});
  for(let k=0;k<8;k++){
    const target=MixView.padTarget(three.items[0],k,three);
    assert.equal(target,three.items[0].start+Math.floor(k*Math.round((three.items[0].end-three.items[0].start)/three.bar)/8)*three.bar);
    assert.deepEqual(MixView.deckIntent('pad',0,k,f0,three),{action:'move',t:target,running:true});
  }
  near(MixView.deckIntent('jog',0,0,f0,three).t,three.items[0].start);
  near(MixView.deckIntent('jog',0,.5,f0,three).t,(three.items[0].start+three.items[0].end)/2);
  near(MixView.deckIntent('jog',0,1,f0,three).t,three.items[0].end);
  assert.equal(MixView.deckIntent('unknown',0,0,f0,three),null);
  assert.equal(MixView.deckIntent('play',0,undefined,idle,null),null);
  for(const x of [0,.25,.5,.75,1]){
    const it=MixView.crossIntent(x,MixPlan.frame(three,mid0,true),three);
    assert.equal(it.action,'scrub');
    near(it.t,MixPlan.timeForCross(three,three.transitions[0],x));
  }
  // Outside a blend the crossfader addresses the last transition.
  const fin=MixPlan.frame(two,(two.transitions[0].end+two.duration)/2,true);
  near(MixView.crossIntent(.3,fin,two).t,MixPlan.timeForCross(two,two.transitions[0],.3));
  assert.equal(MixView.crossIntent(.3,fin,null),null);
}
// ---- manual gain, bass and tempo overrides: named, announced, and resumed
{
  const v=MixView.create(),frame=t=>MixPlan.frame(three,t,true);
  v.update(frame(mid0),three,{playing:true,now:1});
  const a=v.update(frame(mid0+.05),three,{playing:true,now:1.05,overrides:{A:{gain:.3,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
  assert.equal(a.mode,'manual');assert.equal(a.label,'Manual · Fader A');
  assert.equal(a.announcement,'Deck A gain · manual');
  assert.deepEqual(a.controls.map(c=>c.key),['gainA']);
  assert.equal(a.controls[0].manual,true);
  assert.deepEqual(a.overrides,{A:{gain:.3,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}});
  const b=v.update(frame(mid0+.1),three,{playing:true,now:1.1,overrides:{A:{gain:.3,cut:.4,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:1.03}}});
  assert.ok(b.label.includes('Bass A')&&b.label.includes('Tempo B'));
  assert.equal(b.announcement,'Deck A bass · manual · Deck B tempo · manual');
  const c=v.update(frame(mid0+.15),three,{playing:true,now:1.15,overrides:{A:{gain:.3,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
  assert.equal(c.announcement,'Deck A bass · automix · Deck B tempo · automix');
  const d=v.update(frame(mid0+.2),three,{playing:true,now:1.2,overrides:{A:{gain:null,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
  assert.equal(d.announcement,'Deck A gain · automix');
  assert.notEqual(d.mode,'manual');
  // Releasing two controls on one deck in one step is one message.
  v.update(frame(mid0+.25),three,{playing:true,now:1.25,overrides:{A:{gain:.5,cut:.2,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
  const e=v.update(frame(mid0+.3),three,{playing:true,now:1.3,overrides:{A:{gain:null,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
  assert.equal(e.announcement,'Deck A · back on automix');
}
// Mid and high are named and announced like the other manual overrides.
{
  const v=MixView.create(),frame=t=>MixPlan.frame(three,t,true);
  v.update(frame(mid0),three,{playing:true,now:2});
  const m=v.update(frame(mid0+.05),three,{playing:true,now:2.05,overrides:{A:{gain:null,cut:null,mid:.5,high:.25,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
  assert.equal(m.mode,'manual');
  assert.equal(m.label,'Manual · Mid A · High A');
  assert.equal(m.announcement,'Deck A mid · manual · Deck A high · manual');
  assert.deepEqual(m.controls.map(c=>c.key),['midA','highA']);
  const off=v.update(frame(mid0+.1),three,{playing:true,now:2.1,overrides:{A:{gain:null,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
  assert.equal(off.announcement,'Deck A · back on automix');
}
// ---- style change and override reset in one step announce both, and effective rate is reported
{
  const v=MixView.create(),frame=t=>MixPlan.frame(three,t,true);
  v.update(frame(mid0),three,{playing:true,now:3,styleId:'km',styleName:'Keinemusik',overrides:{A:{gain:.4,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
  const m=v.update(frame(mid0),three,{playing:true,now:3.1,styleId:'adam',styleName:'Adam Port',overrides:{A:{gain:null,cut:null,mid:null,high:null,tempo:null},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
  assert.ok(m.announcement.includes('Style · Adam Port'),m.announcement);
  assert.ok(m.announcement.includes('Deck A gain · automix'),m.announcement);
  const eff={...frame(mid0),left:{...frame(mid0).left,rate:1.089,tempoTrim:1.08}};
  const view=MixView.create().update(eff,three,{playing:true,now:4});
  near(view.left.rate,1.089);
  assert.notEqual(view.left.rate,three.items[0].rate);
}
console.log('automix view: truth, focus, manual override, announcements and reduced motion passed');

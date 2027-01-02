'use strict';
// Optional DOM check of the automix panel and its deck controls, with a tiny
// stand-in document and no browser. Node built-ins only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const MixPlan=require('../web/mixplan.js');
const root=path.join(__dirname,'..');
const byId=new Map();
function ctxStub(){return new Proxy({},{get:(t,k)=>k in t?t[k]:()=>{},set:(t,k,v)=>{t[k]=v;return true}})}
function reg(el){if(!el)return;if(el.id)byId.set(el.id,el);for(const c of el.children||[])reg(c)}
class El{
  constructor(tag){
    this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this.listeners={};this.style={};this.dataset={};
    this._text='';this.className='';this.value='';this.disabled=false;this.id='';this.parent=null;
    this.clientWidth=0;this.clientHeight=0;this.width=0;this.height=0;
  }
  get textContent(){return this._text+this.children.map(c=>c.textContent).join('')}
  set textContent(v){this._text=String(v);this.children=[]}
  get childElementCount(){return this.children.length}
  setAttribute(k,v){this.attrs[k]=String(v);if(k==='id'){this.id=String(v);byId.set(this.id,this)}else if(k==='class')this.className=String(v);else if(k.startsWith('data-'))this.dataset[k.slice(5).replace(/-([a-z])/g,(m,c)=>c.toUpperCase())]=String(v)}
  getAttribute(k){return k in this.attrs?this.attrs[k]:null}
  removeAttribute(k){delete this.attrs[k]}
  append(...kids){for(const k of kids){if(k==null)continue;if(k instanceof El){this.children.push(k);k.parent=this;reg(k)}else this._text+=String(k.textContent!=null?k.textContent:k)}}
  addEventListener(type,fn){(this.listeners[type]||(this.listeners[type]=[])).push(fn)}
  emit(type,event={}){const e={target:this,currentTarget:this,preventDefault(){},...event};for(const fn of this.listeners[type]||[])fn(e)}
  click(){if(this.disabled)return;this.emit('click')}
}
function rootEl(id,tag='div',w=0,h=0){const e=new El(tag);e.setAttribute('id',id);e.clientWidth=w;e.clientHeight=h;if(tag==='canvas')e.getContext=()=>ctxStub();return e}
const document={
  createElement(tag){const e=new El(tag);if(tag==='canvas')e.getContext=()=>ctxStub();return e},
  createTextNode:t=>({textContent:String(t)}),
  querySelector(sel){return sel.startsWith('#')?byId.get(sel.slice(1))||null:null}
};
const sandbox={document,window:{devicePixelRatio:1},console,Math,Number,String,Object,Array,JSON,Infinity,NaN,isFinite};
sandbox.globalThis=sandbox;vm.createContext(sandbox);
function load(file,name){
  let src=fs.readFileSync(path.join(root,file),'utf8');
  if(name)src+='\n;this.'+name+'='+name+';';
  vm.runInContext(src,sandbox,{filename:file});
}
load('web/mixplan.js','MixPlan');load('web/mixview.js','MixView');load('web/mixpanel.js','MixPanel');
const MixPanel=sandbox.MixPanel;
for(const id of ['automixStrip','automixStageCanvas'])rootEl(id,'canvas',id==='automixStrip'?420:800,id==='automixStrip'?96:400);
for(const id of ['automixReadout','deckControls','automixSources','automixMode','automixStatus','automixFocus','automixDetail','automixLive',
  'automixTitleA','automixTitleB','automixStateA','automixStateB','automixTimeA','automixTimeB',
  'gainBarA','gainBarB','gainValA','gainValB','bassBarA','bassBarB','bassValA','bassValB',
  'tempoValA','tempoValB','meterBarA','meterBarB','meterValA','meterValB'])rootEl(id);
const $=id=>byId.get(id);
const calls=[];
const actions={deck:(...a)=>calls.push(['deck',...a]),cross:(...a)=>calls.push(['cross',...a]),control:(...a)=>calls.push(['control',...a])};
MixPanel.init({actions});
const pct=v=>Math.round(Math.min(1,Math.max(0,v||0))*100)+'%';
function track(i,duration=54,bpm=120){const s={tones:Array.from({length:12},(_,j)=>+(i%12===j)),bass:.4+(i%5)*.1,bright:.1+i*.019,level:-26+i};return{key:'k'+i,id:i,title:'Track '+i,duration,bpm,offset:.12,trim:1,wave:[.5,.8,.4],colours:[s,s]}}
const style=MixPlan.style('km'),three=MixPlan.make([track(0),track(1),track(2)],style,true);
const t0=three.transitions[0],mid0=(t0.start+t0.end)/2;
const idle={t:0,beat:0,bpm:121,cross:.5,left:{sec:0,cut:0,meter:0,gain:0,pitch:0,track:{duration:1,title:'Play Room',wave:[]}},right:{sec:0,cut:0,meter:0,gain:0,pitch:0,track:{duration:1,title:'Play Room',wave:[]}},master:0,playing:false,transition:null,blending:false,bass:0,index:0,bar:1};

// ---- built structure and truthful disabled state while loading
assert.equal($('automixSources').children.length,4);
assert.equal($('automixSources').children[0].children[0].textContent,'Live. ');
assert.ok($('automixSources').children[2].textContent.includes('not measured output'));
assert.equal($('deckControls').children.length,2);          // deck row + crossfader
for(const id of ['deckPlayA','deckCueA','jogA','padA0','padA7','deckPlayB','deckCueB','jogB','padB0','padB7','crossfader'])assert.ok($(id),id);
assert.ok($('deckControls').children[0].children.length===2);
MixPanel.update(idle,null,{loading:true,now:1});
assert.equal($('automixMode').textContent,'Loading');
assert.equal($('automixFocus').textContent,'Preparing the decks…');
for(const id of ['deckPlayA','deckCueA','jogA','padA0','padA7','deckPlayB','crossfader'])assert.equal($(id).disabled,true,id);
calls.length=0;$('deckPlayA').click();assert.equal(calls.length,0);   // nothing happens while disabled

// ---- a real blend: readouts, focus, current pad, labels
const f=MixPlan.frame(three,mid0,true);
MixPanel.update(f,three,{playing:true,now:10,styleId:'km',styleName:'Keinemusik'});
const model=MixPanel.update(MixPlan.frame(three,mid0+.05,true),three,{playing:true,now:10.05,styleId:'km',styleName:'Keinemusik'});
assert.equal(model.ready,true);
assert.equal($('automixMode').textContent,'Live');
assert.equal($('automixFocus').textContent,model.label);
assert.ok($('automixFocus').textContent.startsWith('Automating · Crossfader'));
assert.ok($('automixFocus').textContent.includes('Bass → B'));
assert.equal($('automixStatus').textContent,model.status);
assert.equal($('automixLive').textContent,'Mix ready · 3 tracks · Playing');
assert.equal($('automixTitleA').textContent,'Track 0');
assert.equal($('automixTitleB').textContent,'Track 1');
assert.equal($('automixStateA').textContent,'On air');
assert.equal($('gainValA').textContent,pct(model.left.gain));
assert.equal($('gainBarA').style.width,pct(model.left.gain));
assert.equal($('bassValA').textContent,'−'+Math.round(model.left.cut*24)+' dB');
assert.equal($('bassBarA').style.width,pct(1-model.left.cut));
assert.equal($('tempoValA').textContent,(model.left.rate>=1?'+':'')+((model.left.rate-1)*100).toFixed(1)+'%');
assert.equal($('meterValA').textContent,pct(model.left.meter));
assert.equal($('meterBarB').style.width,pct(model.right.meter));
assert.equal($('deckPlayA').textContent,'Pause');
assert.equal($('deckPlayA').getAttribute('aria-label'),'Deck A: Pause');
assert.equal($('deckPlayA').disabled,false);
assert.equal($('crossfader').disabled,false);
assert.equal($('crossfader').value,String(model.cross));
assert.ok($('crossfader').getAttribute('aria-valuetext').includes('% A'));
const jogA=$('jogA');assert.ok(Math.abs(Number(jogA.value)-model.left.progress)<1e-6);
assert.ok(jogA.getAttribute('aria-valuetext').startsWith('Deck A at '));
assert.ok($('padA5').getAttribute('aria-current')==='true'||$('padA6').getAttribute('aria-current')==='true');
assert.equal($('padA0').getAttribute('aria-current'),null);
// Paused: meters stop, label says so, play becomes Play
const paused=MixPanel.update(MixPlan.frame(three,mid0,false),three,{playing:false,now:10.5});
assert.equal($('automixMode').textContent,'Paused');
assert.equal($('automixFocus').textContent,'Paused · Blend A → B');
assert.equal($('meterValA').textContent,'0%');
assert.equal($('deckPlayA').textContent,'Play');
assert.equal($('automixLive').textContent,'Paused');
MixPanel.update(MixPlan.frame(three,mid0,true),three,{playing:true,now:11});

// ---- buttons, jog range and crossfader send real moves (keyboard/touch paths)
calls.length=0;
$('deckPlayA').click();$('deckCueB').click();$('padA2').click();
assert.deepEqual(calls,[['deck','play',0],['deck','cue',1],['deck','pad',0,2]]);
calls.length=0;
jogA.emit('pointerdown');jogA.value='0.5';jogA.emit('input');
assert.deepEqual(calls,[['deck','jog',0,0.5,'move']]);
MixPanel.update(MixPlan.frame(three,mid0+2,true),three,{playing:true,now:11.5});
assert.equal(jogA.value,'0.5');                    // a held control is not pulled back
jogA.emit('change');
assert.deepEqual(calls[1],['deck','jog',0,0.5,'end']);
const cross=$('crossfader');calls.length=0;
cross.emit('pointerdown');cross.value='0.2';cross.emit('input');
assert.deepEqual(calls,[['cross',0.2,'move']]);
MixPanel.update(MixPlan.frame(three,mid0+2,true),three,{playing:true,now:12});
assert.equal(cross.value,'0.2');
cross.emit('change');
assert.deepEqual(calls[1],['cross',0.2,'end']);
MixPanel.update(MixPlan.frame(three,mid0+2,true),three,{playing:true,now:12.1});
assert.notEqual(cross.value,'0.2');                // released: follows the plan again
// blur releases a held range too
calls.length=0;cross.emit('pointerdown');cross.value='0.4';cross.emit('input');cross.emit('blur');
assert.deepEqual(calls.map(c=>c[2]),['move','end']);

// ---- manual override is named, and automix resumes truthfully
const manual=MixPanel.update(MixPlan.frame(three,mid0,true),three,{playing:false,manual:'cross',now:13});
assert.equal(manual.mode,'manual');
assert.equal($('automixMode').textContent,'Manual');
assert.equal($('automixFocus').textContent,'Manual · Crossfader');
assert.equal($('automixLive').textContent,'Manual · Crossfader');
const resumed=MixPanel.update(MixPlan.frame(three,mid0,true),three,{playing:true,manual:null,now:13.2});
assert.equal(resumed.mode,'automix');
assert.equal($('automixLive').textContent,'Automix resumed');

// ---- reduced motion keeps the same truthful text and still draws without animation
const calm=MixPanel.update(MixPlan.frame(three,mid0,true),three,{playing:true,reducedMotion:true,now:14});
assert.equal(calm.reducedMotion,true);
assert.equal($('automixFocus').textContent,calm.label);
assert.ok($('automixFocus').textContent.startsWith('Automating ·'));
// ---- manual gain, bass and tempo sliders: real control calls, tags, resume
MixPanel.update(MixPlan.frame(three,mid0,true),three,{playing:true,now:14.5,styleId:'km'});
const ctrlGainA=$('ctrlGainA'),ctrlCutA=$('ctrlCutA'),ctrlTempoA=$('ctrlTempoA'),resumeA=$('resumeA');
assert.ok(ctrlGainA&&ctrlCutA&&ctrlTempoA&&resumeA);
assert.equal(resumeA.disabled,true);
assert.equal($('gainTagA').textContent,'auto');
calls.length=0;
ctrlGainA.value='0.3';ctrlGainA.emit('input');
ctrlCutA.value='0.4';ctrlCutA.emit('input');
ctrlTempoA.value='1.04';ctrlTempoA.emit('input');
assert.deepEqual(calls,[['control',0,'gain',0.3],['control',0,'cut',0.4],['control',0,'tempo',1.04]]);
const base=MixPlan.frame(three,mid0,true);
const adjusted={...base,left:{...base.left,gain:.3,cut:.4,rate:base.left.item.rate*1.04,tempoTrim:1.04}};
const over={A:{gain:.3,cut:.4,tempo:1.04},B:{gain:null,cut:null,tempo:null}};
MixPanel.update(adjusted,three,{playing:true,now:15,styleId:'km',overrides:over});
assert.equal($('gainValA').textContent,'30%');
assert.equal($('gainTagA').textContent,'manual');assert.equal($('bassTagA').textContent,'manual');assert.equal($('tempoTagA').textContent,'manual');
assert.equal($('gainTagB').textContent,'auto');
assert.equal(resumeA.disabled,false);assert.equal($('resumeB').disabled,true);
assert.equal(ctrlGainA.value,'0.3');assert.equal(ctrlCutA.value,'0.4');assert.equal(ctrlTempoA.value,'1.04');
assert.equal($('automixMode').textContent,'Manual');
assert.equal($('automixFocus').textContent,'Manual · Fader A · Bass A · Tempo A');
assert.ok($('automixLive').textContent.includes('Deck A tempo · manual'));
calls.length=0;resumeA.click();
assert.deepEqual(calls,[['control',0,null]]);
MixPanel.update(adjusted,three,{playing:true,now:15.1,styleId:'km',overrides:{A:{gain:null,cut:null,tempo:null},B:{gain:null,cut:null,tempo:null}}});
assert.equal($('gainTagA').textContent,'auto');assert.equal(resumeA.disabled,true);
assert.equal(ctrlGainA.value,String(adjusted.left.gain));
assert.ok($('automixLive').textContent.includes('Deck A · back on automix'));
// ---- mid and high EQ sliders and readouts
const ctrlMidA=$('ctrlMidA'),ctrlHighA=$('ctrlHighA');
assert.ok(ctrlMidA&&ctrlHighA);
calls.length=0;
ctrlMidA.value='0.5';ctrlMidA.emit('input');
ctrlHighA.value='0.25';ctrlHighA.emit('input');
assert.deepEqual(calls,[['control',0,'mid',0.5],['control',0,'high',0.25]]);
const eqFrame={...adjusted,left:{...adjusted.left,mid:.5,high:.25}};
MixPanel.update(eqFrame,three,{playing:true,now:15.2,styleId:'km',overrides:{A:{gain:.3,cut:.4,mid:.5,high:.25,tempo:1.04},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
assert.equal($('midValA').textContent,'−12 dB');
assert.equal($('highValA').textContent,'−6 dB');
assert.equal($('midTagA').textContent,'manual');assert.equal($('highTagA').textContent,'manual');
assert.equal(ctrlMidA.value,'0.5');assert.equal(ctrlHighA.value,'0.25');
assert.ok($('automixFocus').textContent.includes('Mid A')&&$('automixFocus').textContent.includes('High A'));
// QA tempo case: the readout reports the effective playback rate, the slider its trim.
const qaFrame={...base,left:{...base.left,rate:1.089,tempoTrim:1.08}};
MixPanel.update(qaFrame,three,{playing:true,now:15.3,styleId:'km',overrides:{A:{gain:null,cut:null,mid:null,high:null,tempo:1.08},B:{gain:null,cut:null,mid:null,high:null,tempo:null}}});
assert.equal($('tempoValA').textContent,'+8.9%');
assert.equal(ctrlTempoA.value,'1.08');
assert.equal(ctrlTempoA.getAttribute('aria-valuetext'),'+8.0%');
// loading again disables every deck control
MixPanel.update(idle,null,{loading:true,now:16});
assert.equal($('deckPlayA').disabled,true);assert.equal($('padB7').disabled,true);
assert.equal(ctrlGainA.disabled,true);assert.equal(ctrlCutA.disabled,true);assert.equal(ctrlMidA.disabled,true);assert.equal(ctrlHighA.disabled,true);assert.equal(ctrlTempoA.disabled,true);assert.equal(resumeA.disabled,true);
console.log('automix panel: readouts, focus, keyboard/touch moves, disabled state, manual override and reduced motion passed');

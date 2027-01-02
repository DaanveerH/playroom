'use strict';
// Manual per-deck overrides on top of the automix plan. Pure state and signal
// model: no DOM, no timers. mixaudio.js and LocalAudio.swift apply the same
// values to the sound; mixpanel.js and mixrig.js show the returned frame.
const MixControl=(()=>{
  const CONTROLS=['gain','cut','mid','high','tempo'];
  const LIMITS={gain:[0,1],cut:[0,1],mid:[0,1],high:[0,1],tempo:[.92,1.08]};
  const SMOOTH={gain:.06,cut:.06,mid:.06,high:.06,tempo:.05};   // seconds, display blend; engines smooth audio too
  const LABELS={gain:'Fader',cut:'Bass',mid:'Mid',high:'High',tempo:'Tempo'};
  const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
  const keyOf=channel=>channel===0||channel==='A'?'A':channel===1||channel==='B'?'B':null;
  const indexOf=channel=>channel===1||channel==='B'?1:0;
  function normalize(control,value){
    const range=LIMITS[control];if(!range)return undefined;
    if(value===null||value===undefined)return null;
    if(typeof value!=='number'||!Number.isFinite(value))return undefined;
    return clamp(value,range[0],range[1]);
  }
  function empty(){const o={};for(const c of CONTROLS)o[c]=null;return o}
  function blendSet(){const o={};for(const c of CONTROLS)o[c]=0;return o}
  function create(){
    const state={A:empty(),B:empty()},fade={A:empty(),B:empty()},blend={A:blendSet(),B:blendSet()},offsets={A:0,B:0};
    let last=null;
    function apply(key,control,value){
      const clean=normalize(control,value);if(clean===undefined)return false;
      if(clean===null){
        if(state[key][control]!==null)fade[key][control]=state[key][control];
        state[key][control]=null;
      }else{fade[key][control]=null;state[key][control]=clean}
      return true;
    }
    function set(channel,control,value){
      const key=keyOf(channel);if(!key)return false;
      return apply(key,control,value);
    }
    function setAll(channel,values){
      const key=keyOf(channel);if(!key||!values||typeof values!=='object')return false;
      let ok=false;
      for(const c of CONTROLS)if(c in values)ok=apply(key,c,values[c])||ok;
      return ok;
    }
    function get(){return {A:{...state.A},B:{...state.B}}}
    function active(channel){const key=keyOf(channel);return !!key&&CONTROLS.some(c=>state[key][c]!==null)}
    function any(){return active('A')||active('B')}
    function reset(){state.A=empty();state.B=empty();fade.A=empty();fade.B=empty();offsets.A=0;offsets.B=0;blend.A=blendSet();blend.B=blendSet();last=null}
    function resetOffsets(){offsets.A=0;offsets.B=0}
    function advance(frame,now,playing){
      const first=last===null,elapsed=first?0:(now>last?now-last:0),dt=Math.min(.5,elapsed);last=now;
      for(const [letter,d] of [['A',frame&&frame.left],['B',frame&&frame.right]]){
        const live=!!(d&&d.item&&d.item.start<=frame.t&&frame.t<d.item.end);
        if(playing&&live&&state[letter].tempo!==null&&elapsed>0)
          offsets[letter]+=(state[letter].tempo-1)*(d.item.rate||1)*elapsed;
        for(const c of CONTROLS){
          const target=state[letter][c]!==null?1:0;
          if(dt>0){
            const k=1-Math.exp(-dt/SMOOTH[c]);
            blend[letter][c]+=(target-blend[letter][c])*k;
            if(Math.abs(target-blend[letter][c])<.002)blend[letter][c]=target;
          }else if(first)blend[letter][c]=target;
        }
      }
      return elapsed;
    }
    function meterEstimate(d,sec,gain,cut,mid,high){
      const wave=d.track&&d.track.wave;
      if(!wave||!wave.length)return 0;
      const k=(sec+(d.track.offset||0))/d.track.duration*(wave.length-1);
      let v=wave[Math.floor(k)]||0;v+=((wave[Math.ceil(k)]||v)-v)*(k%1);
      return clamp(v*gain*(1-.34*cut)*(1-.34*mid)*(1-.34*high)*1.24,0,1);
    }
    // Returns a copy of frame with manual values blended in, the actual
    // playback speed and source position, and the current override table.
    function effective(frame,now,playing){
      if(!frame)return frame;
      advance(frame,now,playing);
      const out={...frame};
      for(const [letter,side] of [['A','left'],['B','right']]){
        const d=frame[side];if(!d){continue}
        const o=state[letter],b=blend[letter],f=fade[letter];
        const item=d.item,t=frame.t;
        const live=!!(item&&item.start<=t&&t<item.end);
        const baseRate=item?item.rate||1:1;
        const band=(key,planValue)=>{
          if(o[key]!==null)return o[key]*b[key]+planValue*(1-b[key]);
          return b[key]>0&&f[key]!==null?planValue+(f[key]-planValue)*b[key]:planValue;
        };
        const gain=band('gain',d.gain),cut=band('cut',d.cut);
        const mid=band('mid',d.mid||0),high=band('high',d.high||0);
        const trim=o.tempo!==null?o.tempo*b.tempo+1*(1-b.tempo)
          :(b.tempo>0&&f.tempo!==null?1+(f.tempo-1)*b.tempo:1);
        const rate=baseRate*trim;
        const pitch=o.tempo!==null?(rate-1)*6:d.pitch;
        const duration=d.track&&d.track.duration||0;
        const sec=clamp((d.sec||0)+offsets[letter],0,duration||d.sec||0);
        const meter=live&&playing?meterEstimate(d,sec,gain,cut,mid,high):0;
        out[side]={...d,gain,cut,mid,high,pitch,sec,rate,tempoTrim:trim,tempoOffset:offsets[letter],meter};
      }
      out.master=clamp(Math.hypot(out.left?out.left.meter:0,out.right?out.right.meter:0),0,1);
      out.controls=get();
      return out;
    }
    // Active overrides as view controls, with stable keys for the 2D/3D views.
    function overrides(){
      const list=[];
      for(const letter of ['A','B']){
        const o=state[letter];
        for(const c of CONTROLS)if(o[c]!==null)list.push({key:c+letter,channel:letter,control:c,label:LABELS[c]+' '+letter,value:o[c]});
      }
      return list;
    }
    return {set,setAll,get,active,any,reset,resetOffsets,advance,effective,overrides,
      get offsets(){return {...offsets}},get blend(){return {A:{...blend.A},B:{...blend.B}}}};
  }
  return {create,normalize,LIMITS,CONTROLS,SMOOTH,LABELS,keyOf,indexOf};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=MixControl;

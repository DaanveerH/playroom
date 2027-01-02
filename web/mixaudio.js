'use strict';
// This Mac runs DeckAudio in LocalAudio.swift. A standalone browser copy uses
// Web Audio with the same beat schedule, gain ramps and one-pole bass split.
const MixAudio = (()=>{
  const native=window.webkit?.messageHandlers?.native;
  const portable=!!window.MIX_PORTABLE;
  const post=body=>native?.postMessage(body);
  let context=null,output=null,voices=[],generation=0,active=false,level=.55,paused=0,
      epoch=0,nativeAt=0,nativeSample=0,awaiting=false,lastPlan=null,failure=()=>{};
  const CONTROLS=['gain','cut','mid','high','tempo'],manual=[{gain:null,cut:null,mid:null,high:null,tempo:null},{gain:null,cut:null,mid:null,high:null,tempo:null}];
  const cleanControl=(control,value)=>{
    if(!CONTROLS.includes(control))return undefined;
    if(value===null||value===undefined)return null;
    if(typeof value!=='number'||!Number.isFinite(value))return undefined;
    const [lo,hi]=control==='tempo'?[.92,1.08]:[0,1];
    return Math.min(hi,Math.max(lo,value));
  };
  const msg=(action,body={})=>post({action,...body});
  function audioContext(){
    if(!context) {
      context=new (window.AudioContext||window.webkitAudioContext)({latencyHint:'interactive'});
      output=context.createGain();output.gain.value=level;output.connect(context.destination);
    }
    return context;
  }
  function volume(value) {
    level=MixPlan.clamp(value);
    if(native)msg('mixVolume',{volume:level});
    else if(output)output.gain.setTargetAtTime(level,context.currentTime,.012);
  }
  function clock(){
    if(!active)return paused;
    if(native)return awaiting?paused:Math.min(lastPlan.duration,nativeSample+Math.min(.15,(performance.now()-nativeAt)/1000));
    return Math.max(paused,Math.min(lastPlan.duration,context.currentTime-epoch));
  }
  function halt(t=clock()){
    generation++;paused=t;active=false;awaiting=false;
    if(native)msg('mixStop');
    for(let {source,gain} of voices) {
      try{
        const time=context.currentTime;
        gain.gain.cancelScheduledValues(time);gain.gain.setTargetAtTime(0,time,.004);
        source.stop(time+.018);
      }catch{}
    }
    voices=[];
  }
  window.mixClock=(gen,t,ended)=>{
    if(gen!==generation||!active)return;
    awaiting=false;nativeAt=performance.now();nativeSample=t;
    if(ended){paused=lastPlan.duration;active=false}
  };
  window.mixFailed=gen=>{
    if(gen!==generation)return;
    halt(paused);failure('Could not start the local decks. Pause playback on this Mac or reload the queue.');
  };
  // Manual overrides replace the scheduled envelope on the low path or gain
  // node, and hand back to the envelope on release. Same values as LocalAudio.
  function envAt(auto,t){
    if(!auto.length)return [0,0];
    if(t<=auto[0][0])return [auto[0][1],auto[0][2]];
    const last=auto[auto.length-1];
    if(t>=last[0])return [last[1],last[2]];
    let lo=0,hi=auto.length-1;
    while(hi-lo>1){const m=(lo+hi)>>1;if(auto[m][0]>t)hi=m;else lo=m}
    const a=auto[lo],b=auto[hi],u=(t-a[0])/(b[0]-a[0]||1);
    return [a[1]+(b[1]-a[1])*u,a[2]+(b[2]-a[2])*u];
  }
  function hold(param,now){
    if(typeof param.cancelAndHoldAtTime==='function')param.cancelAndHoldAtTime(now);
    else param.cancelScheduledValues(now);
  }
  function applyControl(ctx,v,control,value){
    const now=ctx.currentTime;
    if(control==='tempo'){
      hold(v.source.playbackRate,now);
      v.source.playbackRate.setTargetAtTime(v.rate*(value===null?1:value),now,.02);
      return;
    }
    const param=control==='gain'?v.gain.gain:control==='cut'?v.cut.gain:control==='mid'?v.midCut.gain:v.highCut.gain;
    const scale=control==='gain'?.68:-.937;
    hold(param,now);
    if(control==='mid'||control==='high'){
      // Mid and high are manual-only bands; releasing returns them to flat.
      param.setTargetAtTime(scale*(value===null?0:value),now,.02);
      return;
    }
    const pointIdx=control==='gain'?1:2,envIdx=control==='gain'?0:1;
    if(value!==null){param.setTargetAtTime(scale*value,now,.02);return}
    const env=envAt(v.auto,now-v.origin)[envIdx];
    param.setTargetAtTime(scale*env,now,.02);
    for(const pt of v.auto){
      const at=pt[0]+v.origin;
      if(at>now+.12)param.linearRampToValueAtTime(scale*pt[pointIdx],at);
    }
  }
  function setControl(channel,control,value){
    if(channel!==0&&channel!==1)return false;
    const ch=channel,clean=cleanControl(control,value);
    if(clean===undefined)return false;
    manual[ch][control]=clean;
    if(native){msg('mixControl',{channel:ch,control,value:clean});return true}
    if(context)for(const v of voices)if(v.channel===ch)applyControl(context,v,control,clean);
    return true;
  }
  function resetControls(){
    for(let ch=0;ch<2;ch++)for(const c of CONTROLS){
      if(manual[ch][c]===null)continue;
      manual[ch][c]=null;
      if(native)msg('mixControl',{channel:ch,control:c,value:null});
      else if(context)for(const v of voices)if(v.channel===ch)applyControl(context,v,c,null);
    }
  }
  function webVoice(ctx,destination,v,origin){
    const s=ctx.createBufferSource(),gain=ctx.createGain(),cut=ctx.createGain();
    const midCut=ctx.createGain(),highCut=ctx.createGain();
    const invLow=ctx.createGain(),invLowMid=ctx.createGain(),midSum=ctx.createGain(),highSum=ctx.createGain();
    s.buffer=v.track.buffer;s.playbackRate.value=v.rate;
    const k=1-Math.exp(-2*Math.PI*180/ctx.sampleRate),kTop=1-Math.exp(-2*Math.PI*2500/ctx.sampleRate);
    const low=ctx.createIIRFilter([k],[1,k-1]);
    const lowMid=ctx.createIIRFilter([kTop],[1,kTop-1]);
    // x + low*(-.937*cLow) + mid*(-.937*cMid) + high*(-.937*cHigh),
    // with low = LP180, mid = LP2500-LP180, high = x-LP2500.
    invLow.gain.value=-1;invLowMid.gain.value=-1;midSum.gain.value=1;highSum.gain.value=1;
    midCut.gain.value=0;highCut.gain.value=0;
    s.connect(gain);s.connect(low);low.connect(cut);cut.connect(gain);
    s.connect(lowMid);
    low.connect(invLow);invLow.connect(midSum);lowMid.connect(midSum);
    s.connect(highSum);lowMid.connect(invLowMid);invLowMid.connect(highSum);
    midSum.connect(midCut);midCut.connect(gain);highSum.connect(highCut);highCut.connect(gain);
    gain.connect(destination);
    gain.gain.value=0;cut.gain.value=0;
    for(let i=0;i<v.auto.length;i++) {
      const [t,g,c]=v.auto[i],method=i?'linearRampToValueAtTime':'setValueAtTime';
      gain.gain[method](.68*g,t+origin);
      cut.gain[method](-.937*c,t+origin);
    }
    s.start(origin+v.start,v.offset);
    s.stop(origin+v.end);
    return {source:s,gain,cut,midCut,highCut,channel:v.channel,auto:v.auto,origin,rate:v.rate};
  }
  async function play(plan,t) {
    halt(t);
    const gen=generation;
    lastPlan=plan;
    const batch=MixPlan.voices(plan,t);
    if(!batch.length)return;
    if(native){
      active=true;awaiting=true;nativeSample=t;nativeAt=performance.now();
      msg('mixStart',{voices:batch.map(({track,...row})=>row),generation:gen,at:t,volume:level,
        title:plan.style.name+' · Mix',duration:plan.duration});
      for(let ch=0;ch<2;ch++)for(const c of CONTROLS)
        if(manual[ch][c]!==null)msg('mixControl',{channel:ch,control:c,value:manual[ch][c]});
      setTimeout(()=>{if(active&&generation===gen&&awaiting)window.mixFailed(gen)},3500);
      return;
    }
    if(!portable)throw Error('Open Mix in the Mac app or the standalone demo for audio.');
    const ctx=audioContext();
    await ctx.resume();
    if(gen!==generation)return;
    if(ctx.state!=='running')throw Error('Playback is paused by the browser. Press play to resume.');
    epoch=ctx.currentTime+.05-t;
    try{
      for(let v of batch){
        const voice=webVoice(ctx,output,v,epoch);voices.push(voice);
        for(const c of CONTROLS)if(manual[v.channel][c]!==null)applyControl(ctx,voice,c,manual[v.channel][c]);
      }
    }
    catch(e){halt(t);throw e}
    active=true;
  }
  function trackFeatures(buffer) {
    // File-only fallback for the standalone demo. Search kick periodicity at
    // 200 Hz, then refine by folding onset strength over fractional beats.
    const a=buffer.getChannelData(0),rate=buffer.sampleRate,step=Math.max(1,Math.round(rate/200));
    const n=Math.min(a.length,55*rate),f=rate/step,energy=[],onset=[];
    let low=0,power=0,sum=0;
    const alpha=1-Math.exp(-2*Math.PI*145/rate);
    for(let j=0;j<n;j++){
      low+=alpha*(a[j]-low);power+=low*low;sum+=a[j]*a[j];
      if((j+1)%step===0){energy.push(Math.sqrt(power/step));power=0}
    }
    if(sum/n<1e-8||buffer.duration<12)throw Error('Choose tracks with at least 12 seconds of sound.');
    let norm=0;
    for(let j=0;j<energy.length;j++){
      let v=Math.max(0,energy[j]-(energy[j-5]||0));onset.push(v);norm+=v*v;
    }
    let best=0,lag=0;
    for(let i=Math.round(f*60/136);i<=Math.floor(f*60/100);i++){
      let s=0;for(let j=i;j<onset.length;j++)s+=onset[j]*onset[j-i];
      if(s>best){best=s;lag=i}
    }
    if(!lag||best/norm<.1)throw Error('Could not establish a steady house beat in this file.');
    // A strong offbeat can move the largest single-lag correlation by a
    // few BPM. Score the folded onsets across the full supported range, then
    // refine the best period. Adjacent bins wrap around the end of a beat.
    let bpm=0,peak=-1,offset=0;
    const bins=new Float64Array(128);
    function score(speed){
      if(speed<100||speed>136)return;
      const period=60*f/speed,count=Math.round(period);
      bins.fill(0);
      let phase=0;
      for(let k=0;k<onset.length;k++){
        const x=phase*count/period,j=Math.floor(x),u=x-j;
        bins[j]+=onset[k]*(1-u);
        bins[j+1===count?0:j+1]+=onset[k]*u;
        phase++;if(phase>=period)phase-=period;
      }
      for(let k=0;k<count;k++){
        const s=(bins[(k+count-1)%count]+2*bins[k]+bins[(k+1)%count])*period;
        if(s>peak){peak=s;bpm=speed;offset=k/count*60/speed}
      }
    }
    for(let j=0;j<=720;j++)score(100+j*.05);
    const coarse=bpm;
    for(let j=-12;j<=12;j++)score(coarse+j*.005);
    const wave=[],jump=Math.max(1,Math.round(a.length/1800));
    for(let i=0;i<a.length;i+=jump){
      let rms=0,lim=Math.min(i+jump,a.length),skip=Math.max(1,Math.floor(jump/200));
      for(let j=i;j<lim;j+=skip)rms+=a[j]*a[j];
      wave.push(Math.sqrt(rms*skip/(lim-i)));
    }
    let ceiling=wave.slice().sort((x,y)=>y-x)[Math.floor(wave.length*.01)]||1;
    return {bpm:Math.round(bpm*100)/100,offset,confidence:Math.min(1,best/norm),duration:buffer.duration,
      wave:wave.map(x=>Math.min(1,x/ceiling)),trim:Math.min(1,.2/Math.sqrt(sum/n))};
  }
  function colours(buffer){
    const size=4096,rate=buffer.sampleRate/11025,left=buffer.getChannelData(0);
    const right=buffer.numberOfChannels>1?buffer.getChannelData(1):left;
    const frame=new Float64Array(size),alpha=1-Math.exp(-2*Math.PI*155/11025);
    return [false,true].map(reverse=>{
      let tones=new Array(12).fill(0),power=0,bass=0,high=0;
      for(let sec of [1.85,5.45,8.75,12.3]){
        let at=Math.min(Math.floor(sec*buffer.sampleRate),left.length-Math.ceil(size*rate));
        if(reverse)at=left.length-at-Math.ceil(size*rate);
        let low=0,last=0;
        for(let i=0;i<size;i++){
          let v=0;
          for(let k=0;k<4;k++){
            const index=at+Math.floor((i+k/4)*rate);
            v+=(left[index]+right[index])*.125;
          }
          low+=alpha*(v-low);power+=v*v;bass+=low*low;high+=(v-last)**2;last=v;
          frame[i]=(.5-.5*Math.cos(2*Math.PI*i/(size-1)))*v;
        }
        for(let j=0;j<36;j++){
          const coef=2*Math.cos(2*Math.PI*(110*2**(j/12))/11025);
          let a=0,b=0;
          for(let i=0;i<size;i++){const value=frame[i]+coef*a-b;b=a;a=value}
          tones[j%12]+=Math.sqrt(Math.max(0,a*a+b*b-coef*a*b));
        }
      }
      const floor=tones.reduce((a,b)=>a+b,0)/16;
      tones=tones.map(x=>Math.max(0,x-floor));
      const norm=Math.hypot(...tones)||1;
      return {tones:tones.map(x=>x/norm),bass:Math.sqrt(bass/(power||1)),
        bright:Math.sqrt(high/(power||1)),level:10*Math.log10(Math.max(1e-8,power/(4*size)))};
    });
  }
  async function load(track){
    if(track.buffer)return track;
    const ctx=audioContext();
    let bytes=track.file?await track.file.arrayBuffer():Uint8Array.from(atob(track.mp3),c=>c.charCodeAt(0)).buffer;
    const buffer=await ctx.decodeAudioData(bytes);
    if(buffer.duration>600)throw Error('Choose songs under ten minutes in the browser. Play Room can sample longer sets on your Mac.');
    const {mp3,...info}=track;
    const features=track.file?trackFeatures(buffer):{};
    return {...info,...features,colours:track.colours||colours(buffer),buffer};
  }
  return {native,portable,msg,play,halt,clock,volume,load,webVoice,setControl,resetControls,get active(){return active},onError:f=>{failure=f}};
})();

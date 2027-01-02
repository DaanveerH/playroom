'use strict';
// One beat grid feeds the sound engine, LCDs, waveform, faders and transport.
// Profile tempo comes from labelled local sets. All transition curves are presets.
const MixPlan=(()=>{
  const presets={
    km:{name:'Keinemusik',bpm:121,bars:8,swap:.53,soft:.28,bend:.12,
      copy:'A long overlap. The new kick takes over just past the midpoint.'},
    adam:{name:'Adam Port',bpm:124,bars:4,swap:.34,soft:.16,bend:-.18,
      copy:'A quick handoff with an early bass change and a short exit.'},
    me:{name:'&ME',bpm:120,bars:12,swap:.68,soft:.35,bend:.24,
      copy:'An extended blend. The outgoing bass holds while the next rhythm builds.'},
    rampa:{name:'Rampa',bpm:123,bars:8,swap:.44,soft:.11,bend:-.35,
      copy:'The next groove comes up early. A tight bass swap lands before halfway.'}
  };
  const clamp=(n,min=0,max=1)=>Math.min(max,Math.max(min,n));
  function style(id,profiles={}) {
    const p=profiles?.[id];
    const local=p&&Number.isFinite(p.bpm)&&p.bpm>=100&&p.bpm<=136&&p.sets>=3;
    return {...presets[id],id,bpm:local?Math.round(p.bpm*10)/10:presets[id].bpm,profile:local?p:null};
  }
  function blend(p,u){
    u=clamp(u);
    const x=u-p.bend*u*(1-u)*1.8;
    const b=clamp((u-p.swap)/p.soft+.5);
    const bass=b*b*(3-2*b);
    return {cross:x,from:Math.cos(x*Math.PI/2),to:Math.sin(x*Math.PI/2),bass};
  }
  // Optional queue tuning uses only the audio of the local recordings. Curves
  // are editorial presets. A show-level tempo fit alone cannot teach a set arc.
  const energyShape={
    km:[.14,.42,.76,1,.58],adam:[.42,.98,.70,.85,.38],
    me:[.06,.29,.48,.72,.97],rampa:[.91,.48,.86,.36,.68]
  };
  function order(tracks,p){
    const n=tracks.length;
    if(n<2||n>12)throw Error('Choose 2 to 12 recordings.');
    if(tracks.some(t=>!(t.bpm>=90&&t.bpm<=160)||t.colours?.length!==2||
      t.colours.some(s=>s.tones?.length!==12||![s.level,s.bass,s.bright,...s.tones].every(Number.isFinite))))
        throw Error('Could not compare recordings. Use Load mix to keep your order.');
    // Correct for pitch shift at playback speed by distributing a fractional
    // semitone between neighbouring pitch classes.
    function signature(track,s){
      const shift=12*Math.log2(p.bpm/track.bpm);
      const tones=s.tones.map((_,i)=>{
        const k=(i+24-shift)%12,j=Math.floor(k);
        return s.tones[j]*(1-k+j)+s.tones[(j+1)%12]*(k-j);
      });
      const length=Math.hypot(...tones)||1;
      return {...s,tones:tones.map(v=>v/length),level:s.level+20*Math.log10(track.trim||1)};
    }
    const set=tracks.map(t=>{
      const [a,b]=t.colours.map(s=>signature(t,s));
      const drive=(s)=>.48*clamp((s.level+27)/15)+.31*clamp(s.bright/.43)+.21*s.bass;
      return {a,b,drive:(drive(a)+drive(b))*.5,bpm:t.bpm};
    });
    const energy=set.map(x=>x.drive);
    const base=Math.min(...energy),span=Math.max(.035,Math.max(...energy)-base);
    const arc=energyShape[p.id];
    const cost=set.map(t=>set.map(v=>{
      const a=t.b,b=v.a;
      const match=a.tones.reduce((s,x,k)=>s+x*b.tones[k],0);
      const harmony=(1-match)*(.36+.065*p.bars);
      const texture=.28*clamp(Math.abs(a.bass-b.bass)/.25)+.22*clamp(Math.abs(a.bright-b.bright)/.3);
      return harmony+texture+.34*clamp(Math.abs(a.level-b.level)/8)+.19*clamp(Math.abs(t.bpm-v.bpm)/8);
    }));
    // Exact dynamic program over subsets, bounded to 12 tracks. Each state
    // stores the least-cost path reaching its final song, plus a back pointer.
    const count=1<<n,dp=new Float64Array(count*n).fill(Infinity),prev=new Int8Array(count*n).fill(-1);
    const visited=new Uint8Array(count);
    for(let mask=1;mask<count;mask++){
      const size=visited[mask]=visited[mask&(mask-1)]+1;
      const f=(size-1)/(n-1)*(arc.length-1),k=Math.min(arc.length-2,Math.floor(f));
      const drive=arc[k]+(arc[k+1]-arc[k])*(f-k);
      for(let i=0;i<n;i++)if(mask&(1<<i)){
        const rest=mask^(1<<i),q=mask*n+i;
        const position=.89*((energy[i]-base)/span-drive)**2+.0001*Math.abs(i+1-size);
        if(!rest){dp[q]=position;continue}
        for(let j=0;j<n;j++)if(rest&(1<<j)){
          const score=dp[rest*n+j]+cost[j][i]+position;
          if(score<dp[q]){dp[q]=score;prev[q]=j}
        }
      }
    }
    let mask=count-1,last=0;
    for(let i=1;i<n;i++)if(dp[mask*n+i]<dp[mask*n+last])last=i;
    const result=[];
    while(mask&&last>=0){result.push(last);const next=prev[mask*n+last];mask^=1<<last;last=next}
    if(result.length!==n)throw Error('Could not compare tracks. Check the BPM of each file.');
    return result.reverse();
  }
  // Invert the same monotonic taper used to draw and automate the fader.
  function timeForCross(plan,transition,value){
    const cross=transition.index%2?1-value:value;
    let lo=0,hi=1;
    for(let i=0;i<20;i++){
      const m=(lo+hi)/2;
      if(blend(plan.style,m).cross<cross)lo=m;else hi=m;
    }
    const u=cross<=0?0:cross>=1?1:(lo+hi)/2;
    return transition.start+u*(transition.end-transition.start);
  }
  function make(tracks,p,quick=true) {
    if(tracks.length>12)throw Error('One mix holds up to 12 recordings.');
    const beat=60/p.bpm,bar=4*beat;
    // Never schedule a third deck on top of an unfinished transition.
    const items=tracks.map((t,i)=>{
      const rate=p.bpm/t.bpm,sourceBar=240/t.bpm;
      const bars=Math.floor((t.duration-t.offset-.04)/sourceBar);
      if(!Number.isFinite(bars)||bars<4||t.offset<0||rate<.75||rate>1.35)
        throw Error('Choose steady dance tracks at least 12 seconds long.');
      return {track:t,key:t.key,channel:i%2,rate,bars,offset:t.offset,auto:[]};
    });
    if(items.length<2)throw Error('Choose at least two recordings.');
    let at=0;
    const transitions=[];
    for(let i=0;i<items.length;i++) {
      let a=items[i],b=items[i+1];
      const incoming=transitions[i-1]?.bars||0;
      let overlap=b?Math.max(1,Math.min(p.bars,Math.floor((b.bars-1)/(i+2===items.length?1:2)),a.bars-incoming-1)):0;
      if(b&&overlap>=4)overlap=Math.floor(overlap/4)*4;
      const length=quick?Math.min(a.bars,incoming+overlap+4):a.bars;
      a.start=at*bar;a.end=(at+length)*bar;
      if(b){
        at+=length-overlap;
        transitions.push({index:i,start:at*bar,end:a.end,bars:overlap});
      }
    }
    // Sample the same equal-power envelope for both players. Times are absolute
    // set seconds. The third coordinate attenuates bass by up to 24 dB.
    for(let i=0;i<items.length;i++) {
      const a=items[i],before=transitions[i-1],after=transitions[i];
      const sample=(t,incoming)=>{
        const n=Math.max(32,t.bars*8);
        for(let k=0;k<=n;k++) {
          const u=k/n,r=blend(p,u);
          a.auto.push([t.start+(t.end-t.start)*u,incoming?r.to:r.from,incoming?1-r.bass:r.bass]);
        }
      };
      if(before)sample(before,true);
      else a.auto.push([0,0,0],[.05,1,0]);
      if(after)sample(after,false);
      else a.auto.push([a.end-Math.min(1.8,bar*.85),1,0],[a.end,0,0]);
    }
    return {items,transitions,duration:items[items.length-1].end,beat,bar,style:p};
  }
  function at(envelope,s) {
    if(s<=envelope[0][0])return envelope[0].slice(1);
    let n=envelope.length-1;
    if(s>=envelope[n][0])return envelope[n].slice(1);
    let l=0;
    while(n-l>1){let m=(n+l)>>1;if(envelope[m][0]>s)n=m;else l=m}
    let a=envelope[l],b=envelope[n],u=(s-a[0])/(b[0]-a[0]);
    return [a[1]+u*(b[1]-a[1]),a[2]+u*(b[2]-a[2])];
  }
  function frame(plan,t,playing) {
    let {items,transitions,beat,bar,style:p}=plan;
    t=clamp(t,0,plan.duration);
    let i=transitions.findIndex(o=>o.end>t);
    if(i<0)i=items.length-1;
    let active=transitions[i],a=items[i],b=items[i+1]||items[i-1];
    const u=active?clamp((t-active.start)/(active.end-active.start)):0;
    const f=blend(p,u);
    function deck(item) {
      const track=item.track,live=item.start<=t&&item.end>t;
      const sec=clamp(t-item.start,0,item.end-item.start)*item.rate;
      const [gain,cut]=at(item.auto,t);
      const samples=track.wave;
      let k=(sec+track.offset)/track.duration*(samples.length-1);
      let v=samples[Math.floor(k)]||0;v+=((samples[Math.ceil(k)]||v)-v)*(k%1);
      return {sec,gain:live?gain:0,cut,track,item,pitch:(item.rate-1)*6,
        meter:playing&&live?clamp(v*gain*(1-.34*cut)*1.24):0};
    }
    const [left,right]=a.channel===0?[deck(a),deck(b)]:[deck(b),deck(a)];
    const leader=f.cross<.5?a:b;
    return {t,index:i,playing,bpm:p.bpm,beat:t/beat,bar:Math.floor(t/bar)+1,
      cross:a.channel===0?f.cross:1-f.cross,leader,left,right,master:clamp(Math.hypot(left.meter,right.meter)),
      transition:active,u,bass:f.bass,blending:!!active&&t>=active.start};
  }
  // A complete seek is a new set of time-trimmed voices, never an approximation
  // made by letting a second audio clock drift independently.
  function voices(plan,t){
    return plan.items.filter(x=>x.end>t+.002).map(x=>{
      const start=Math.max(x.start,t);
      // Bring active voices up over 8 ms on a seek. Both engines receive the
      // identical short attack and the original automation resumes on the grid.
      const fade=t>x.start?Math.min(x.end,start+.008):start;
      const shape=[[fade,...at(x.auto,fade)],...x.auto.filter(a=>a[0]>fade)];
      if(fade>start)shape.unshift([start,0,at(x.auto,start)[1]]);
      return {key:x.key,channel:x.channel,start,end:x.end,rate:x.rate,
        offset:x.offset+(start-x.start)*x.rate,auto:shape.map(([s,g,c])=>[s,g*(x.track.trim||1),c]),track:x.track};
    });
  }
  return {presets,style,make,blend,at,frame,voices,clamp,timeForCross,order};
})();
if(typeof module!=='undefined' && module.exports)module.exports=MixPlan;

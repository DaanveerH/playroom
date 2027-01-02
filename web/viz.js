'use strict';
// ---- live spectrum. Ideas from cava (MIT): bars fall under gravity, and each peak spreads into its
// neighbours ("monstercat" smoothing). Drawn as a dot matrix of tiny shapes on a canvas.
const Viz=(()=>{
  const BARS=48,ROWS=26,REFLECT=5,calm=calmMotion;
  // Colour follows pitch, low to high: magenta bass, amber mids, cyan highs, violet air.
  const PITCH=[[255,45,120],[255,110,60],[255,196,64],[110,232,140],[64,210,255],[150,130,255]],WINTER=[[226,28,48],[255,84,58],[255,190,70],[190,226,110],[70,224,146],[196,236,255]];
  let STOPS=PITCH;
  const colourAt=t=>{const x=t*(STOPS.length-1),i=Math.min(STOPS.length-2,Math.floor(x)),f=x-i;return STOPS[i].map((v,k)=>Math.round(v+(STOPS[i+1][k]-v)*f))};
  const paint=()=>[...Array(BARS)].map((_,c)=>colourAt(c/(BARS-1)));let COLOURS=paint();
  // At Christmas snow falls through the spectrum, settles on the bars, and is thrown off when they jump.
  let flakes=[],settled=new Array(BARS).fill(0);
  function dress(){STOPS=Season.on?WINTER:PITCH;COLOURS=paint();flakes=Season.on&&!calm.matches?[...Array(54)].map(()=>({x:Math.random()*BARS,y:Math.random()*ROWS,v:2+Math.random()*3,s:Math.random()})):[];settled.fill(0);draw(!state.playing)}
  function snowfall(dt){
    for(const f of flakes){f.y-=f.v*dt;f.x=(f.x+Math.sin(last/900+f.s*9)*dt*1.4+BARS)%BARS;const i=Math.min(BARS-1,Math.floor(f.x)),top=peak[i]*ROWS;if(f.y<=top+settled[i]){if(top>.6)settled[i]=Math.min(1.6,settled[i]+.35);f.y=ROWS+Math.random()*4;f.x=Math.random()*BARS}}
    for(let i=0;i<BARS;i++)if(level[i]>=peak[i]-.004&&fall[i]===0&&level[i]>.15)settled[i]*=Math.exp(-dt*9);
  }
  // Twelve loudness steps from low to high, for the lights under the tabs.
  const levels=()=>[...Array(12)].map((_,i)=>Math.max(level[i*4],level[i*4+1],level[i*4+2],level[i*4+3]));
  let data=null,meta=null,low=null,span=null,loadedFor='',loading=false,retry=0,raf=0,last=0,message='';
  let level=new Array(BARS).fill(0),fall=new Array(BARS).fill(0),peak=new Array(BARS).fill(0);
  async function load(id){
    if(loading)return;loading=true;
    try{
      const res=await fetch('/api/spectrum',{headers:{'X-Playroom-Token':token}});
      if(res.status===200){meta=JSON.parse(res.headers.get('X-Spectrum'));data=new Uint8Array(await res.arrayBuffer());loadedFor=id;calibrate();message='';loading=false;update();return}
      else{data=null;loadedFor='';const r=await res.json().catch(()=>({}));message=r.message||'';retry=Date.now()+2500}
    }catch{retry=Date.now()+4000}finally{loading=false}
  }
  // Each band gets its own floor and ceiling, so quiet highs move as much as loud bass.
  function calibrate(){
    const B=meta.bands,cols=meta.columns,step=Math.max(1,Math.floor(cols/4000));low=[];span=[];
    for(let b=0;b<B;b++){const v=[];for(let c=0;c<cols;c+=step)v.push(data[c*B+b]);v.sort((x,y)=>x-y);const lo=v[Math.floor(v.length*.4)],hi=v[Math.min(v.length-1,Math.floor(v.length*.997))];low.push(lo);span.push(Math.max(8,hi-lo))}
  }
  function position(){let p=state.position||0;if(state.playing&&state.updated)p+=Math.max(0,Date.now()/1000-state.updated);return p}
  function bands(p){
    if(!data)return null;
    const B=meta.bands,x=Math.max(0,p)*meta.rate,c=Math.min(meta.columns-2,Math.max(0,Math.floor(x))),t=x-c,out=new Array(B);
    for(let b=0;b<B;b++){const v=data[c*B+b]*(1-t)+data[(c+1)*B+b]*t;out[b]=Math.pow(Math.max(0,Math.min(1,(v-low[b])/span[b])),1.6)}
    return out;
  }
  const avg=(a,from,to)=>{let s=0;for(let i=from;i<to;i++)s+=a[i];return s/(to-from)};
  // For the room waves: what was playing `delay` seconds ago, as bass, mids and highs.
  function bandsAt(delay){const b=bands(position()-delay);return b&&{bass:avg(b,0,10),mids:avg(b,10,22),highs:avg(b,22,32)}}
  function step(now){
    const dt=Math.min(.1,(now-(last||now))/1000);last=now;
    const b=bands(position()),B=b.length,target=new Array(BARS);
    for(let i=0;i<BARS;i++){const x=i/(BARS-1)*(B-1),j=Math.min(B-2,Math.floor(x)),f=x-j;target[i]=b[j]*(1-f)+b[j+1]*f}
    for(let i=0;i<BARS;i++)for(let j=0;j<BARS;j++){if(i===j)continue;const spread=target[i]/Math.pow(2.2,Math.abs(i-j));if(spread>target[j])target[j]=spread}   // monstercat
    for(let i=0;i<BARS;i++){
      if(target[i]>=level[i]){level[i]=target[i];fall[i]=0}else{fall[i]+=dt*7;level[i]=Math.max(target[i],level[i]-fall[i]*dt)}   // gravity
      peak[i]=level[i]>=peak[i]?level[i]:Math.max(level[i],peak[i]-dt*.5);
    }
  }
  function frame(now){
    raf=0;
    if(!data||!state.playing||document.hidden||setup.active){draw(true);mark(true);return}
    if(calm.matches&&now-last<400){raf=requestAnimationFrame(frame);return}
    const seen=!!$('#viz').clientWidth;if(now-last<(seen?30:70)){raf=requestAnimationFrame(frame);return}   // 30 a second is smooth; the small mark needs less
    const dt=Math.min(.1,(now-(last||now))/1000);step(now);snowfall(dt);draw(false);mark(false);raf=requestAnimationFrame(frame);
  }
  function canvas(el){
    const dpr=devicePixelRatio||1,w=el.clientWidth,h=el.clientHeight;
    if(el.width!==Math.round(w*dpr)||el.height!==Math.round(h*dpr)){el.width=Math.round(w*dpr);el.height=Math.round(h*dpr)}
    const g=el.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);return [g,w,h];
  }
  function draw(still){
    const el=$('#viz');if(!el||!el.clientWidth)return;
    const [g,w,h]=canvas(el),cw=w/BARS,ch=h/(ROWS+REFLECT+1),base=ch*ROWS,dot=Math.min(cw,ch)*.34;
    // Hold a dim last frame when paused instead of collapsing to a blank box.
    const hasLevels=level.some(v=>v>.01),dim=still?hasLevels?.36:.18:1;
    for(let i=0;i<BARS;i++){
      const [R,G,B]=COLOURS[i],x=cw*(i+.5);
      const rest=hasLevels?level[i]*ROWS:(data?Math.max(1.2,(.14+.12*Math.sin(i*.35+1.1))*ROWS):0);
      const filled=still?rest:level[i]*ROWS,top=still?(hasLevels?peak[i]*ROWS:0):peak[i]*ROWS;
      for(let r=0;r<ROWS;r++){
        const y=base-ch*(r+.5),amount=Math.max(0,Math.min(1,filled-r));
        if(amount<=0){g.fillStyle='#1b1b1b';g.fillRect(x-.6,y-.6,1.2,1.2);continue}
        const light=(.45+.55*(r/ROWS))*dim;g.fillStyle=`rgb(${R*light|0},${G*light|0},${B*light|0})`;
        g.beginPath();g.arc(x,y,dot*(.45+.55*amount),0,Math.PI*2);g.fill();
      }
      if(top>filled+.6){const y=base-ch*(Math.min(ROWS-1,Math.floor(top))+.5);g.fillStyle=still?'rgba(242,242,242,.38)':'#f2f2f2';const deep=settled[i]*ch*.5;g.fillRect(x-dot*.8,y-dot*.35-deep,dot*1.6,dot*.7+deep)}
      for(let r=0;r<REFLECT;r++){
        const amount=Math.max(0,Math.min(1,filled-r));if(amount<=0)continue;
        const y=base+ch*(r+1),fade=.22*dim*(1-r/REFLECT);g.fillStyle=`rgba(${R},${G},${B},${fade})`;g.beginPath();g.arc(x,y,dot*.55*amount,0,Math.PI*2);g.fill();
      }
    }
    if(!still)for(const f of flakes){g.fillStyle=`rgba(225,236,250,${.25+.5*f.s})`;const r=dot*(.16+.22*f.s);g.beginPath();g.arc(f.x*cw,base-f.y*ch,r,0,Math.PI*2);g.fill()}
    g.fillStyle='#2a2a2a';g.fillRect(0,base+ch*.25,w,1);
    const msg=$('#vizMessage');msg.textContent=still&&!hasLevels?message:'';
  }
  // A tiny four-bar spectrum beside the name: the app's heartbeat.
  function mark(still){
    const el=$('#mark');if(!el)return;const [g,w,h]=canvas(el);
    for(let c=0;c<4;c++){
      const v=still?.12:Math.max(level[c*12],level[c*12+4]||0,level[c*12+8]||0),[R,G,B]=colourAt(c/3),bh=Math.max(2,v*h);
      g.fillStyle=still?'#4a4a4a':`rgb(${R},${G},${B})`;g.fillRect(c*(w/4)+1,h-bh,w/4-3,bh);
    }
  }
  function update(){
    const id=state.connected&&state.currentId?state.currentId:'';
    if(!id){data=null;loadedFor='';message=state.playing&&state.source?'Live bars need your own music files':'';draw(true);mark(true);return}
    if(id!==loadedFor&&!loading&&Date.now()>retry){message='';load(id)}
    if(data&&!state.playing&&!level.some(v=>v>.01)){const b=bands(position());if(b){for(let i=0;i<BARS;i++){const x=i/(BARS-1)*(b.length-1),j=Math.min(b.length-2,Math.floor(x)),f=x-j;level[i]=b[j]*(1-f)+b[j+1]*f;peak[i]=level[i]}}}
    if(!state.playing){draw(true);mark(true)}
    if(data&&state.playing&&!raf&&!setup.active){last=0;raf=requestAnimationFrame(frame)}
    homeView.start();
  }
  addEventListener('resize',()=>draw(!state.playing));document.addEventListener('visibilitychange',update);
  // Project the cached spectrum onto one strip for the Track ID selector.
  function energy(id,at){
    if(loadedFor!==id||!data)return null;
    const row=bands(at);
    return avg(row,0,row.length);
  }
  return {update,bandsAt,dress,levels,position,energy};
})();


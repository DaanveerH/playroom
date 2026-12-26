'use strict';
// Christmas in the 3D home: tree, presents, fairy lights, banner, garden, sleigh, snow, and the garland in the header.
// This file only decides where things go. Their colour and movement come from the music, in stage.js.
const Season=(()=>{
  const RED=-2,ORANGE=-1;   // brightness below zero picks a colour in the shader
  const OFF={bass:[255,64,112],mids:[255,186,72],highs:[80,214,255]},ON={bass:[255,48,66],mids:[255,196,84],highs:[96,255,186]};
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),mix=(a,b,t)=>a+(b-a)*t,TURN=Math.PI*2,GOLDEN=2.39996;
  // The same picture every time: a small seeded random.
  const random=seed=>()=>{seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296};
  // Bulbs take their colour from their seed: 0 bass, 1 mids, 2 highs.
  const bulbSeed=(band,rnd)=>(Math.floor(rnd()*17)+(band%3+.5)/3)/17;
  const NO_CUT=[0,0,0,0];
  function put(out,x,y,z,glyph,size,type,seed,s=0,room=-1,cut=NO_CUT){out.push(x,y,z,Stage.G(glyph),size,Stage.TYPE[type],seed,s,room,cut[0],cut[1],cut[2],cut[3])}
  function toSegment(x,y,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],t=clamp(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1),0,1);return Math.hypot(a[0]+dx*t-x,a[1]+dy*t-y)}
  const length=w=>Math.hypot(w.b[0]-w.a[0],w.b[1]-w.a[1]);

  // On from 1 December to 6 January. A choice is remembered for one winter.
  let kept={key:'',on:null};
  function winter(){
    const now=new Date(),month=now.getMonth(),key='playroom-season-'+(now.getFullYear()-(month<6?1:0));
    if(kept.key!==key){let saved=null;try{saved=localStorage.getItem(key)}catch{}kept={key,on:saved===null?null:saved==='on'}}
    return {key,usual:month===11||month===0&&now.getDate()<=6};
  }
  function isOn(){const {usual}=winter();return kept.on===null?usual:kept.on}
  function toggle(){
    const on=!isOn(),{key}=winter();kept={key,on};
    try{localStorage.setItem(key,on?'on':'off')}catch{}
    if(api.onchange)api.onchange(on);return on;
  }

  function decor(scene){
    const solids=[],glyphs=[],tree=findSpot(scene);
    if(tree){growTree(solids,glyphs,tree);wrapPresents(solids,scene,tree)}
    for(const wall of scene.walls)hangLights(glyphs,wall);
    hangBanner(glyphs,scene);plantGarden(solids,glyphs,scene);flySleigh(glyphs);
    behind=Math.atan2(-scene.front[1],-scene.front[0]);roof=scene.height;
    return {solids,glyphs,tree:tree&&{at:tree.at,height:tree.height,room:tree.room}};
  }

  // Where the tree stands: where the user put it, or the emptiest far corner. It shrinks before it touches anything.
  function findSpot(scene){
    const {rooms,walls,center,front}=scene,given=scene.tree,MAX=1.7,SMALL=.7;
    // Furniture is known only as circles. Beside a tree the user placed, trust the user: no circle comes nearer than a foot.
    const near=s=>Math.hypot(s.at[0]-given.at[0],s.at[1]-given.at[1]);
    const solids=given?scene.solids.filter(s=>near(s)>.6).map(s=>({at:s.at,r:Math.min(s.r,near(s)-1)})):scene.solids;
    const gapIn=room=>{
      const poly=rooms[room].poly,edges=[...poly.map((p,i)=>[p,poly[(i+1)%poly.length]]),...walls.filter(w=>w.room===room).map(w=>[w.a,w.b])];
      return (x,y)=>{
        if(scene.inside(x,y)!==room)return -1;let gap=99;
        for(const s of solids)gap=Math.min(gap,Math.hypot(s.at[0]-x,s.at[1]-y)-s.r-.08);
        if(gap>0)for(const [a,b] of edges)gap=Math.min(gap,toSegment(x,y,a,b)-.3);
        return gap;
      };
    };
    const search=(room,score)=>{
      const poly=rooms[room].poly,gap=gapIn(room),xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]),x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys),step=Math.max(.4,(x1-x0)/60,(y1-y0)/60);let best=null;
      for(let x=x0+step/2;x<x1;x+=step)for(let y=y0+step/2;y<y1;y+=step){
        const r=Math.min(MAX,gap(x,y));if(r<SMALL)continue;
        const value=score(x,y,r);if(!best||value>best.value)best={value,at:[x,y],r,room,gap};
      }
      return best;
    };
    const finish=spot=>spot&&{...spot,height:5.6*mix(.6,1,(spot.r-SMALL)/(MAX-SMALL))};
    if(given){
      const [x,y]=given.at,room=scene.inside(x,y);
      if(room>=0){const gap=gapIn(room),r=Math.min(MAX,gap(x,y));return finish(r>=SMALL?{at:[x,y],r,room,gap}:search(room,(u,v)=>-Math.hypot(u-x,v-y)))}
    }
    // A corner is near two walls that do not run the same way. Gaps in the walls are doors, so they do not count.
    const corner=room=>{
      const own=walls.filter(w=>w.room===room);
      return (x,y)=>{
        const far=own.map(w=>toSegment(x,y,w.a,w.b)),first=far.indexOf(Math.min(...far));if(first<0)return 0;
        const n=own[first].inward,second=Math.min(9,...far.filter((d,i)=>Math.abs(n[0]*own[i].inward[0]+n[1]*own[i].inward[1])<.7));return far[first]+second;
      };
    };
    for(const room of [scene.main,...rooms.keys()].filter((r,i,all)=>rooms[r]&&all.indexOf(r)===i)){
      const cosy=corner(room),spot=search(room,(x,y,r)=>r*2-cosy(x,y)*.35-((x-center[0])*front[0]+(y-center[1])*front[1])*.15);
      if(spot)return finish(spot);
    }
    return null;
  }

  // Five skirts, one above the other. t is the height on the tree, 0 to 1.
  function tiers(radius,count){return Array.from({length:count},(_,k)=>{const from=k/count*.92,to=Math.min(1,from+2.4/count);return {from,to,r:radius*(1-from*.95),next:k===count-1?.97:(k+1)/count*.92}})}
  const skin=(list,t)=>Math.max(0,...list.filter(k=>t>=k.from&&t<=k.to).map(k=>k.r*(1-(t-k.from)/(k.to-k.from))));
  function needles(out,list,{at,low,high,count,size,type,room,rnd}){
    const cut=[at[0],at[1],0,0],total=list.reduce((sum,k)=>sum+k.r+.1,0);
    for(const k of list)for(let i=0,n=Math.round(count*(k.r+.1)/total);i<n;i++){
      const rim=i%4===0,t=rim?k.from+.004:mix(k.from,k.next,rnd()**1.25),a=i*GOLDEN+rnd()*.5,r=k.r*(1-(t-k.from)/(k.to-k.from))*(rim?1:.985);
      // Outdoors a high seed is a needle with snow on it: the rims carry the most.
      const seed=type==='pine'&&rim?.63+.36*rnd():rnd();
      put(out,at[0]+Math.cos(a)*r,at[1]+Math.sin(a)*r,low+high*t-(rim?rnd()*.07*size/.3:0),'*',size*(.85+.35*rnd()),type,seed,t,room,cut);
    }
  }
  function growTree(solids,glyphs,{at,r,room,height}){
    const rnd=random(24),low=.62,high=height-low,list=tiers(r,5),[x,y]=at;
    Home.block(solids,{at,size:[.3,.3],z:[0,low+.15],tone:.13,kind:Stage.KIND.plain,room});
    for(const k of list)Home.cone(solids,{at,z:[low+high*k.from,low+high*k.to],radius:k.r*.96,tone:.1,kind:Stage.KIND.tree,room,sides:14});
    needles(glyphs,list,{at,low,high,count:1500,size:.3,type:'needle',room,rnd});
    const hang=(t,a,out,glyph,size,band)=>{const d=Math.min(r,Math.max(skin(list,t)*1.03,r*(1-t*.95)*.94)+out);put(glyphs,x+Math.cos(a)*d,y+Math.sin(a)*d,low+high*t,glyph,size,'treeBulb',bulbSeed(band,rnd),t,room)};
    for(let i=0;i<90;i++){const t=1-Math.sqrt(1-(i+.5)/90*.995);hang(t*.96,t*TURN*7,.02,'•',.5,i)}
    for(let i=0;i<25;i++){const k=list[i%4];hang(k.from+.012+(i%3)*.03,i*GOLDEN,.03,i%2?'@':'O',.4-.03*(i%4),i+Math.floor(i/3))}
    put(glyphs,x,y,height+.12,'★',1.05,'star',.5,1,room);
  }
  function wrapPresents(solids,scene,{at,r,room,gap}){
    // The open side: away from the walls and towards the middle of the room.
    const poly=scene.rooms[room].poly,mid=[0,1].map(i=>poly.reduce((sum,p)=>sum+p[i],0)/poly.length),open=Math.atan2(mid[1]-at[1],mid[0]-at[0]),done=[];
    const SIZES=[[1,.72,.6],[.66,.66,.82],[.8,.5,.38],[.5,.5,.56],[.62,.86,.3]],AROUND=[8,-34,48,-72,86,-12,28,-54,68,-95,105,120,-120];
    SIZES.forEach(([w,d,h],i)=>{
      const k=mix(.75,1,r/1.7),half=Math.hypot(w,d)*k/2;
      const free=([x,y])=>gap(x,y)>=half&&done.every(p=>Math.hypot(p.at[0]-x,p.at[1]-y)>(p.half+half)*.86);
      for(const reach of [1.1,.92,.72])for(const degrees of AROUND){
        const a=open+degrees*Math.PI/180,spot=[at[0]+Math.cos(a)*r*reach,at[1]+Math.sin(a)*r*reach];if(!free(spot))continue;
        done.push({at:spot,half});Home.block(solids,{at:spot,size:[w*k,d*k],z:[0,h*k],turn:degrees*1.7+i*31,tone:.2,kind:Stage.KIND.present,room,id:.1+i*.2});return;
      }
    });
  }

  // A drooping string between hooks. each(x, drop, isBulb) is called for the wire and for every bulb.
  function string(span,sag,pitch,bulbs,each){
    for(let i=0,n=Math.max(2,Math.round(span/pitch));i<n;i++){const q=i/n;each(q*span,sag*4*q*(1-q),false)}
    for(let i=0;i<bulbs;i++){const q=(i+.5)/bulbs;each(q*span,sag*4*q*(1-q),true)}
  }
  function hangLights(out,wall){
    const long=length(wall);if(long<.7)return;
    const {a,b,inward,cut,room}=wall,u=[(b[0]-a[0])/long,(b[1]-a[1])/long],hooks=Math.max(1,Math.round(long/2.4)),span=long/hooks,rnd=random(Math.round(a[0]*31+a[1]*57+inward[0]*7+inward[1]*3));let band=0;
    for(let h=0;h<hooks;h++)string(span,.15*span,.2,Math.max(1,Math.round(span/.6)),(s,drop,bulb)=>{
      const d=h*span+s,x=a[0]+u[0]*d+inward[0]*.24,y=a[1]+u[1]*d+inward[1]*.24,z=wall.height-.14-drop;
      if(bulb)put(out,x,y,z-.07,'•',.5,'wallBulb',bulbSeed(band++,rnd),0,room,cut);else put(out,x,y,z,'•',.12,'wire',0,0,room,cut);
    });
  }
  function hangBanner(out,scene){
    const mine=scene.walls.filter(w=>w.room===scene.main),wide=list=>list.reduce((best,w)=>!best||length(w)>length(best)?w:best,null),wall=wide(mine.filter(w=>w.window))||wide(mine);
    if(!wall||length(wall)<3)return;
    // Seen from inside the room, "right" is the inward direction turned a quarter (y runs south).
    const text='MERRY CHRISTMAS',{inward:[nx,ny],cut,room}=wall,width=Math.min(length(wall)-.7,11),pitch=width/text.length,size=pitch*2.05,mid=[(wall.a[0]+wall.b[0])/2+nx*.36,(wall.a[1]+wall.b[1])/2+ny*.36];
    const at=s=>[mid[0]+ny*(s-width/2),mid[1]-nx*(s-width/2)],top=wall.height-.62;
    string(width,.05*width,.13,text.length,(s,drop,letter)=>{
      const [x,y]=at(s),ch=text[Math.floor(s/pitch)];
      if(!letter)put(out,x,y,top-drop,'•',.12,'wire',0,0,room,cut);else if(ch!==' ')put(out,x,y,top-drop-size*.36,ch,size,'body',.5,RED,room,cut);
    });
  }

  function plantGarden(solids,out,scene){
    const {center,front,clear,inside}=scene,rnd=random(1225),facing=Math.atan2(front[1],front[0]),taken=[];
    // Walk out from the middle of the home until the walls are far enough behind.
    const look=(angle,want,apart)=>{for(let d=1;d<scene.radius+14;d+=.4){const x=center[0]+Math.cos(angle)*d,y=center[1]+Math.sin(angle)*d;if(clear(x,y)>=want&&inside(x,y)<0&&taken.every(p=>Math.hypot(p[0]-x,p[1]-y)>apart))return [x,y]}return null};
    // The camera frames the rooms tightly: the snowman takes the front corner that is still in the picture.
    const ahead=p=>p[0]*front[0]+p[1]*front[1],aside=p=>p[1]*front[0]-p[0]*front[1],corners=scene.rooms.flatMap(r=>r.poly),most=f=>Math.max(...corners.map(f)),nearest=most(ahead),right=most(aside),left=most(p=>-aside(p));
    let man=null,best=1e9;for(let i=-12;i<=12;i++){const at=look(facing+i*.11,1.7,0);if(!at)continue;const a=ahead(at),b=aside(at),cost=3*Math.max(0,a+.8-nearest)+20*Math.max(0,b+3-right,3-left-b)-Math.abs(b-aside(center))*.3;if(cost<best){best=cost;man=at}}
    if(man){taken.push(man);buildSnowman(solids,out,man,facing)}
    for(let i=0;i<9;i++){
      const at=look(facing+(i+.75+rnd()*.5)/9*TURN,3.6+rnd()*3.4,3.4),height=(2.9+rnd()*2.1)*clamp(scene.height/6,1,1.35);if(!at)continue;taken.push(at);
      needles(out,tiers(height*.27,4),{at,low:.25,high:height-.25,count:230,size:.34,type:'pine',room:-1,rnd});
    }
  }
  function buildSnowman(solids,out,[x,y],facing){
    const rnd=random(7),fx=Math.cos(facing),fy=Math.sin(facing);
    // side: to the snowman's left or right, ahead: towards the camera.
    const add=(side,ahead,z,glyph,size,s)=>put(out,x+fx*ahead-fy*side,y+fy*ahead+fx*side,z,glyph,size,'body',rnd(),s);
    const core=(r,z0,z1,tone)=>{for(const turn of [0,45])Home.block(solids,{at:[x,y],size:[r*1.12,r*1.12],z:[z0,z1],turn,tone,kind:Stage.KIND.plain,room:-1})};   // hides the far side
    core(.46,2.08,2.14,.06);core(.28,2.14,2.52,.06);   // the hat
    for(const [r,z,count] of [[.62,.52,230],[.45,1.27,150],[.32,1.84,100]]){core(r,z-r*.55,z+r*.55,.4);for(let i=0;i<count;i++){
      const up=1-2*(i+.5)/count,ring=Math.sqrt(1-up*up),a=i*GOLDEN,light=.42+.26*up+.14*Math.cos(a-.9)*ring;
      add(Math.sin(a)*ring*r,Math.cos(a)*ring*r,z+up*r,'•',.42,clamp(light+rnd()*.12,.36,.92));
    }}
    for(const side of [-.12,.12])add(side,.32,1.93,'•',.24,.02);
    add(0,.40,1.83,'•',.26,ORANGE);add(0,.48,1.82,'•',.18,ORANGE);
    for(const z of [1.18,1.38])add(0,.5,z,'•',.24,.02);
    for(let i=0;i<22;i++){const a=i/22*TURN;add(Math.sin(a)*.33,Math.cos(a)*.33,1.6,'•',.3,RED)}   // the scarf
    for(let i=0;i<6;i++)for(const side of [-1,1])add(side*(.42+i*.09),.1,1.3+i*.07,'•',.2,.5);
  }

  // Drawn flying to the left; the stage mirrors it when it flies the other way. • is the red nose, % is Santa's coat.
  const DEER=String.raw`
\|/
 oO
  \OOOOO'
   OOOOO
  // \\`,SLEIGH=String.raw`
        o*
  _    @%%   (##)
 ( \   %%%%_(####)
  \ \__%%%_######|
   \_____________/
 (___/____/______`;
  let behind=-Math.PI/2,roof=3.2;
  function flySleigh(out){
    const rnd=random(25),WIDE=.19,TALL=.28;
    const draw=(art,from,s,floor=0)=>art.split('\n').slice(1).forEach((line,row,all)=>[...line].forEach((ch,col)=>{if(ch!==' ')put(out,-(from+col*WIDE),0,floor+(all.length-1-row)*TALL,ch,.44,'sleigh',rnd(),ch==='%'?ORANGE:s)}));
    for(let i=0;i<3;i++){draw(DEER,i*2.5+.2,.85,.35+.1*(i%2));for(let j=0;j<6;j++)put(out,-(i*2.5+1.75+j*.2),0,1.05-.03*j,'-',.3,'sleigh',rnd(),.45)}
    put(out,0,0,1.42,'•',.62,'sleigh',.5,ORANGE);
    draw(SLEIGH,7.6,.95);
    for(let i=0;i<90;i++){const q=rnd()**1.4;put(out,-(11.4+q*13),0,.7+(rnd()-.5)*(.5+q*2.4)-q*.8,'*+.•'[i%4],.34-.14*q,'sleigh',rnd(),-2)}
  }
  // [angle, distance from the middle in home radiuses, height in feet, how visible].
  // Every 70 seconds: in from one side, low over the far rooms, and away.
  function sleigh(time){const t=((time+32)%70+70)%70/14,u=t*2-1;return t>=1?[behind,1,14,0]:[behind-u*2,.56+.8*u*u,roof+1.8+3.5*u*u,clamp((1-Math.abs(u))*5,0,1)]}

  function snow(){const out=[],rnd=random(1224);for(let i=0;i<1500;i++)put(out,rnd(),rnd(),rnd(),'.',.3,'snow',rnd());return out}

  // A string of lights in the header, in CSS pixels. levels run from low to high, like the string itself.
  function garland(canvas,{hooks=[],levels=null,playing=false,time=0}={}){
    const g=canvas&&canvas.getContext&&canvas.getContext('2d');if(!g)return;
    const scale=clamp(globalThis.devicePixelRatio||1,1,3),w=canvas.clientWidth||canvas.width/scale||0,h=canvas.clientHeight||canvas.height/scale||0;if(!(w>0&&h>0))return;
    const W=Math.round(w*scale),H=Math.round(h*scale);if(canvas.width!==W)canvas.width=W;if(canvas.height!==H)canvas.height=H;
    g.setTransform(scale,0,0,scale,0,0);g.clearRect(0,0,w,h);
    let at=hooks.filter(Number.isFinite).sort((a,b)=>a-b).filter((x,i,all)=>!i||x-all[i-1]>1);if(at.length<2)at=[0,w];
    const {bass,mids,highs}=colors(isOn()),TOP=2.5,room=Math.max(2,h-TOP-10),heard=playing&&levels&&levels.length?levels:null;
    const hue=q=>{const [a,b,t]=q<.5?[bass,mids,q*2]:[mids,highs,q*2-1];return a.map((v,i)=>Math.round(mix(v,b[i],t))).join(',')};
    const level=q=>{const p=clamp(q,0,1)*(heard.length-1),i=Math.floor(p);return clamp(mix(+heard[i]||0,+heard[Math.min(i+1,heard.length-1)]||0,p-i),0,1)};
    const disc=(x,y,r,style)=>{g.fillStyle=style;g.beginPath();g.arc(x,y,r,0,TURN);g.fill()};
    let index=0;
    for(let k=0;k+1<at.length;k++){
      const a=at[k],span=at[k+1]-a,sag=Math.min(room,span*.11),drop=q=>TOP+sag*4*q*(1-q),count=Math.max(2,Math.round(span/17));
      g.strokeStyle='rgba(255,255,255,.26)';g.lineWidth=1;g.beginPath();g.moveTo(a,TOP);g.quadraticCurveTo(a+span/2,TOP+sag*2,a+span,TOP);g.stroke();
      for(let i=0;i<count;i++,index++){
        const q=(i+.5)/count,sway=Math.sin(time*.8+index*.7)*.35,x=a+span*q,y=drop(q),where=clamp(x/w,0,1),rgb=hue(where),slow=.5+.5*Math.sin(time*(.7+index%5*.13)+index*2.4);
        const glow=heard?.24+.76*level(where)**.8:.34+.4*slow*slow,cy=y+5.2,cx=x+sway;
        g.strokeStyle='rgba(255,255,255,.4)';g.beginPath();g.moveTo(x,y);g.lineTo(cx,y+2.6);g.stroke();
        const halo=g.createRadialGradient(cx,cy,0,cx,cy,5+6*glow);halo.addColorStop(0,`rgba(${rgb},${(.5*glow).toFixed(3)})`);halo.addColorStop(1,`rgba(${rgb},0)`);disc(cx,cy,5+6*glow,halo);
        disc(cx,cy,2.1+.5*glow,`rgba(${rgb},${(.3+.7*glow).toFixed(3)})`);
        if(glow>.55)disc(cx-.4,cy-.5,.9,`rgba(255,255,255,${((glow-.55)*1.7).toFixed(3)})`);
      }
      disc(a,TOP,1,'rgba(255,255,255,.5)');disc(a+span,TOP,1,'rgba(255,255,255,.5)');
    }
  }
  function colors(on=isOn()){const c=on?ON:OFF;return {bass:[...c.bass],mids:[...c.mids],highs:[...c.highs]}}

  const api={get on(){return isOn()},toggle,onchange:null,colors,decor,snow,garland,sleigh};
  return api;
})();

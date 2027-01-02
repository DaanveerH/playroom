'use strict';
// Your home in 3D: what is in the picture, where you look from, and what you point at.
// stage.js draws it, season.js dresses it for Christmas. Units are feet: x runs east, y south, z up.
//   Home.create(element,{sample,handlers}) -> one view, shared by the Rooms and Visual tabs
//   view.setMode('pick')   click a room or speaker to play there
//   view.setMode('waves')  the camera follows the music and drifts a little
const Home=(()=>{
  const WALL=.34,NONE=[0,0,0,0],DEFAULT_VIEW={turn:165.6,tilt:47.6},FOV=34,RAD=Math.PI/180,REST=60000;
  const ZOOM_MIN=.55,ZOOM_MAX=4;
  const TONES={wall:.227,sill:.227,stone:.18,wood:.15,soft:.19,bed:.205,dark:.07,white:.24,metal:.22,glass:.6};
  const {KIND,TYPE,G}=Stage;
  const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

  // ---- plan geometry
  function inside(x,y,poly){let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [xi,yi]=poly[i],[xj,yj]=poly[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)hit=!hit}return hit}
  function edgeDistance(x,y,poly){let best=1e9;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [ax,ay]=poly[j],[bx,by]=poly[i],dx=bx-ax,dy=by-ay,t=clamp(((x-ax)*dx+(y-ay)*dy)/((dx*dx+dy*dy)||1),0,1);best=Math.min(best,Math.hypot(ax+dx*t-x,ay+dy*t-y))}return best}
  function middle(poly){const xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]);return [(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2]}
  function triangles(poly){   // ear clipping: enough for floor plans
    const p=poly.slice(),out=[],cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
    if(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1]},0)<0)p.reverse();
    for(let guard=p.length*p.length;p.length>3&&guard>0;guard--){
      const i=p.findIndex((b,i)=>{const a=p[(i+p.length-1)%p.length],c=p[(i+1)%p.length];return cross(a,b,c)>1e-9&&!p.some(q=>q!==a&&q!==b&&q!==c&&cross(a,b,q)>1e-9&&cross(b,c,q)>1e-9&&cross(c,a,q)>1e-9)});
      const at=i<0?p.findIndex((b,i)=>Math.abs(cross(p[(i+p.length-1)%p.length],b,p[(i+1)%p.length]))<=1e-9):i;if(at<0)break;
      if(i>=0)out.push(p[(at+p.length-1)%p.length],p[at],p[(at+1)%p.length]);p.splice(at,1);
    }
    return p.length===3?out.concat(p):out;
  }
  const rotate=(x,y,turn)=>{const c=Math.cos(turn*RAD),s=Math.sin(turn*RAD);return [x*c-y*s,x*s+y*c]};   // clockwise seen from above

  // ---- shapes, as vertices for the stage (18 floats each, see stage.js)
  function prism(out,quad,z0,z1,o){
    const mx=(quad[0][0]+quad[2][0])/2,my=(quad[0][1]+quad[2][1])/2,cut=o.cut||NONE,tone=o.tone,kind=o.kind||0,id=o.id||0;
    for(let i=0;i<4;i++){
      const a=quad[i],b=quad[(i+1)%4],length=Math.hypot(b[0]-a[0],b[1]-a[1]);if(length<1e-4)continue;
      let nx=(b[1]-a[1])/length,ny=-(b[0]-a[0])/length;const cx=(a[0]+b[0])/2,cy=(a[1]+b[1])/2;if(nx*(cx-mx)+ny*(cy-my)<0){nx=-nx;ny=-ny}
      const room=o.roomAt?o.roomAt(cx+nx*.5,cy+ny*.5):o.room??-1;
      const flip=(b[0]-a[0])*ny-(b[1]-a[1])*nx<0,ua=flip?length:0,ub=length-ua;   // u runs left to right as you face the side
      for(const [p,z,u] of [[a,z0,ua],[b,z0,ub],[b,z1,ub],[a,z0,ua],[b,z1,ub],[a,z1,ua]])out.push(p[0],p[1],z,nx,ny,0,u,length,z0,z1,tone,kind,room,id,...cut);
    }
    const w=Math.hypot(quad[1][0]-quad[0][0],quad[1][1]-quad[0][1]),d=Math.hypot(quad[2][0]-quad[1][0],quad[2][1]-quad[1][1]),uv=[[0,0],[w,0],[w,d],[0,d]];
    for(const i of [0,1,2,0,2,3])out.push(quad[i][0],quad[i][1],z1,0,0,1,uv[i][0],w,uv[i][1],d,tone,kind,o.roomAt?-1:o.room??-1,id,...cut);
  }
  function block(out,{at,size,z,turn=0,...o}){const [w,d]=size;prism(out,[[-w/2,-d/2],[w/2,-d/2],[w/2,d/2],[-w/2,d/2]].map(([x,y])=>{const [a,b]=rotate(x,y,turn);return [at[0]+a,at[1]+b]}),z[0],z[1],{tone:.2,...o})}
  function drum(out,{at,z,radius,top=radius,sides=16,tone=.2,kind=0,room=-1,id=0}){
    const tilt=(radius-top)/Math.max(.01,z[1]-z[0]),l=Math.hypot(1,tilt),spot=(i,r)=>[at[0]+Math.cos(i/sides*2*Math.PI)*r,at[1]+Math.sin(i/sides*2*Math.PI)*r];
    for(let i=0;i<sides;i++){
      const a=spot(i,radius),b=spot(i+1,radius),c=spot(i+1,top),d=spot(i,top),m=(i+.5)/sides*2*Math.PI,n=[Math.cos(m)/l,Math.sin(m)/l,tilt/l];
      for(const [p,h] of [[a,z[0]],[b,z[0]],[c,z[1]],[a,z[0]],[c,z[1]],[d,z[1]]])out.push(p[0],p[1],h,...n,5,10,z[0],z[1],tone,kind,room,id,0,0,0,0);
      if(top>.01)for(const p of [at,d,c])out.push(p[0],p[1],z[1],0,0,1,5,10,5,10,tone,kind,room,id,0,0,0,0);
    }
  }
  const cone=(out,o)=>drum(out,{sides:14,...o,top:0});

  // ---- furniture. parts(w,d): [x, y, width, depth, bottom, top, tone, kind] around the centre, front toward +y
  const T=TONES,legs=(w,d,h,t=.13)=>[-1,1].flatMap(x=>[-1,1].map(y=>[x*(w/2-t),y*(d/2-t),t,t,0,h,T.dark]));
  const CATALOGUE={
    sofa:{name:'Sofa',size:[7,3],parts:(w,d)=>[[0,.1,w,d-.2,.2,1.05,T.soft],[0,-d/2+.35,w,.7,1.05,2.5,T.soft],[-w/2+.3,.15,.6,d-.5,1.05,1.8,T.soft],[w/2-.3,.15,.6,d-.5,1.05,1.8,T.soft],[-(w-1.2)/4,.35,(w-1.3)/2,d-.95,1.05,1.45,T.white],[(w-1.2)/4,.35,(w-1.3)/2,d-.95,1.05,1.45,T.white]]},
    armchair:{name:'Armchair',size:[2.8,2.8],parts:(w,d)=>[[0,.1,w,d-.2,.2,1.1,T.soft],[0,-d/2+.3,w,.6,1.1,2.6,T.soft],[-w/2+.25,.1,.5,d-.4,1.1,1.8,T.soft],[w/2-.25,.1,.5,d-.4,1.1,1.8,T.soft]]},
    chair:{name:'Chair',size:[1.6,1.6],parts:(w,d)=>[...legs(w,d,1.4,.11),[0,0,w,d,1.4,1.55,T.dark],[0,-d/2+.08,w,.14,1.9,2.8,T.dark],[-w/2+.06,-d/2+.08,.1,.12,1.55,2.8,T.dark],[w/2-.06,-d/2+.08,.1,.12,1.55,2.8,T.dark]]},
    'office-chair':{name:'Office chair',size:[2,2],parts:(w,d)=>[[0,0,w*.95,.14,.08,.22,T.dark],[0,0,.14,d*.95,.08,.22,T.dark],[0,0,.18,.18,.22,1.4,T.metal],[0,.05,w*.8,d*.8,1.4,1.65,T.dark],[0,-d*.38,w*.72,.18,1.8,3.1,T.dark],[-w*.43,0,.14,d*.45,1.95,2.08,T.dark],[w*.43,0,.14,d*.45,1.95,2.08,T.dark]]},
    stool:{name:'Bar stool',size:[1.3,1.3],drums:(w)=>[[0,0,w*.45,0,.08,T.metal],[0,0,.09,.08,2.3,T.metal],[0,0,w*.48,2.3,2.55,T.dark]]},
    'coffee-table':{name:'Coffee table',size:[3.6,1.9],parts:(w,d)=>[...legs(w,d,1.1),[0,0,w,d,1.1,1.28,T.wood]]},
    table:{name:'Table',size:[5,3],parts:(w,d)=>[...legs(w,d,2.3,.18),[0,0,w,d,2.3,2.48,T.wood]]},
    'round-table':{name:'Round table',size:[4,4],drums:(w)=>[[0,0,w*.24,0,.1,T.dark],[0,0,.18,.1,2.3,T.dark],[0,0,w/2,2.3,2.5,T.wood]]},
    tv:{name:'TV',size:[5,1.4],parts:(w,d)=>[[0,0,w,d,.2,1.3,T.dark],[0,-.1,.9,.5,1.3,1.4,T.dark],[0,-.1,w*.94,.14,1.45,1.45+w*.53,T.dark,KIND.screen]]},
    bed:{name:'Bed',size:[5.2,6.9],parts:(w,d)=>[[0,.1,w,d-.2,.3,.95,T.wood],[0,.15,w-.2,d-.5,.95,1.7,T.bed],[0,d*.14,w-.1,d*.64,1.7,1.82,T.soft],[-w*.24,-d/2+1.1,w*.4,1.2,1.7,2.05,T.white],[w*.24,-d/2+1.1,w*.4,1.2,1.7,2.05,T.white],[0,-d/2+.12,w+.2,.24,.3,2.9,T.dark]]},
    nightstand:{name:'Nightstand',size:[1.5,1.4],parts:(w,d)=>[[0,0,w,d,.2,1.8,T.wood]]},
    desk:{name:'Desk',size:[4.5,2.1],parts:(w,d)=>[...legs(w,d,2.3),[0,0,w,d,2.3,2.45,T.wood],[0,-d*.2,.6,.4,2.45,2.55,T.dark],[0,-d*.22,2,.12,2.65,3.8,T.dark,KIND.screen]]},
    shelf:{name:'Shelf',size:[3,1.1],parts:(w,d)=>[...legs(w,d,3,.1),...[.3,1.2,2.1,2.95].map(z=>[0,0,w,d,z,z+.1,T.dark]),[-w*.2,0,w*.45,d*.7,.4,.95,T.wood],[w*.22,0,w*.35,d*.6,1.3,1.85,T.soft],[-w*.24,0,w*.3,d*.6,2.2,2.7,T.wood],[-w*.3,0,.22,.22,3.05,3.75,T.metal],[-w*.1,.1,.2,.2,3.05,3.55,T.white],[w*.12,0,.24,.24,3.05,3.8,T.dark],[w*.3,.05,.2,.2,3.05,3.5,T.metal]]},
    dresser:{name:'Dresser',size:[4,1.6],parts:(w,d)=>[[0,0,w,d,.2,1.1,T.wood],[0,0,w,d,1.1,1.9,T.wood],[0,0,w,d,1.9,2.7,T.wood]]},
    lamp:{name:'Lamp',size:[1.5,1.5],glow:[0,0,3.4],drums:(w)=>[[0,0,w*.32,0,.1,T.dark],[0,0,.06,.1,3,T.metal],[0,0,w/2,3,4.1,T.white,KIND.lamp,w*.42]]},
    plant:{name:'Plant',size:[1.7,1.7],drums:(w)=>[[0,0,w*.24,0,1,T.white,0,w*.32]],leaves:[70,.95,3.4]},
    rug:{name:'Rug',size:[7,5],parts:(w,d)=>[[0,0,w,d,0,.04,.11,KIND.rug]]},
    fireplace:{name:'Fireplace',size:[5,1.5],glow:[0,.6,1],fire:true,parts:(w,d)=>[[0,.05,w,d-.1,0,.25,T.stone],[-w*.38,0,w*.24,d*.85,.25,2.8,T.stone],[w*.38,0,w*.24,d*.85,.25,2.8,T.stone],[0,-d*.35,w*.55,d*.2,.25,2.8,T.dark,KIND.ember],[0,0,w*.6,d*.8,2.3,2.8,T.stone],[0,.05,w+.3,d,2.8,3.05,T.wood]]},
    poster:{name:'Poster',size:[1.8,.12],parts:(w,d)=>[[0,0,w,d,1.5,1.5+w*1.4,T.dark],[0,d*.6,w*.8,.02,1.7,1.3+w*1.4,T.white]]},
    tree:{name:'Christmas tree',size:[3.2,3.2]}
  };

  function create(element,options={}){
    const handlers=options.handlers||{},sample=options.sample||(()=>null),canvas=document.createElement('canvas'),marks=document.createElement('div');
    marks.className='marks';element.append(canvas,marks);
    let stage=null;try{stage=Stage.create(canvas)}catch(error){console.error(error)}
    if(!stage){element.classList.add('no-stage');marks.textContent='3D is not available on this Mac. The room buttons still work.'}
    let home=null,rooms=[],items=[],speakers=[],walls=[],furniture=[],height=3.2,model={places:{},playing:false},signature='',cellsFor='',season=null,mode='pick',selected=null,hover=null,hoverRoom=-1,gridOn=false;
    let eye={yaw:0,pitch:.8,zoom:1},pan=[0,0],glide=null,center=[0,0],frameAt=null,camera=null,area=[0,0,30,3.2],lampsAt=[],loud=0,swirl=0,spin=0,touched=0,drag=null,raf=0,last=0,drawn=0,seconds=30,quietSince=0;
    const pointers=new Map();let pinch=null,suppress=new Set();
    const history=new Float32Array(Stage.HISTORY*4),calm=matchMedia('(prefers-reduced-motion: reduce)');
    const api={};
    let drift=true;try{drift=localStorage.getItem('playroom-drift')!=='off'}catch{}

    const live=place=>model.places[place],indexAt=(x,y)=>rooms.findIndex(r=>inside(x,y,r.poly));
    const pairOf=place=>speakers.filter(s=>s.place===place).length>1;
    const clear=(x,y)=>indexAt(x,y)>=0?-1:Math.min(...rooms.map(r=>edgeDistance(x,y,r.poly)))-.4;
    function sideOf(s){const first=live(s.place)?.first||'left';return s.order===0?first:first==='left'?'right':'left'}
    function speakerOn(s){const p=live(s.place);if(!p||!p.on)return false;return !p.pair||!pairOf(s.place)||!p.side||p.side==='both'||p.side===sideOf(s)}

    // ---- the plan
    function setHome(next,{keepView=false}={}){
      home=next&&next.rooms&&next.rooms.length?next:null;signature='';element.hidden=!home;if(!home)return;
      height=home.wall||3.2;rooms=home.rooms.slice(0,Stage.ROOMS);furniture=home.furniture||[];speakers=[];
      (home.speakers||[]).forEach((s,index)=>speakers.push({...s,index,room:rooms.findIndex(r=>r.id===s.place),order:speakers.filter(o=>o.place===s.place).length}));
      if(!keepView){const v={...DEFAULT_VIEW,...home.view};eye={yaw:v.turn*RAD,pitch:v.tilt*RAD,zoom:1};pan=[0,0];glide=null;frameAt=null}
      walls=[];for(const w of home.walls||[])layWall(w);
      const all=rooms.flatMap(r=>r.poly),xs=all.map(p=>p[0]),ys=all.map(p=>p[1]),mid=[(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2];
      const radius=Math.max(...all.map(p=>Math.hypot(p[0]-mid[0],p[1]-mid[1])));area=[mid[0],mid[1],radius*2.7,height];
      build();
      if(stage){
        const floor=[];rooms.forEach((r,i)=>{for(const p of triangles(r.poly))floor.push(p[0],p[1],i)});stage.upload('floors',new Float32Array(floor));
        const n=112,field=new Float32Array(n*n*4);for(let j=0;j<n;j++)for(let i=0;i<n;i++)field[(j*n+i)*4]=Math.max(0,clear(area[0]+((i+.5)/n*2-1)*area[2],area[1]+((j+.5)/n*2-1)*area[2]));stage.plan(field,n);
      }
      layMarks();start();
    }
    // Long walls become runs that share the same rooms on both sides, so each run can fold on its own.
    function layWall(w){
      const kind=w.kind||'wall',[ax,ay]=w.a,dx=w.b[0]-ax,dy=w.b[1]-ay,length=Math.hypot(dx,dy);if(length<.05)return;
      const ux=dx/length,uy=dy/length,nx=-uy,ny=ux,count=Math.max(1,Math.round(length/.5)),thick=kind==='counter'?w.depth||1.2:WALL,out=thick/2+.75;let run=null;
      const beyond=(x,y,sx,sy)=>{const i=indexAt(x+sx*out,y+sy*out);return i>=0?i:[1.8,2.8,3.8].some(d=>indexAt(x+sx*d,y+sy*d)>=0)?-2:-1};   // -1 outdoors, -2 inside the walls
      for(let i=0;i<=count;i++){
        const t=(i+.5)*length/count,x=ax+ux*t,y=ay+uy*t,sides=i<count?[beyond(x,y,nx,ny),beyond(x,y,-nx,-ny)]:null,key=sides&&sides.join();
        if(run&&key!==run.key){const e=kind==='counter'?0:WALL/2,s=run.from*length/count,f=i*length/count;walls.push({...run,kind,thick,height:kind==='counter'?w.height||3.3:height,ux,uy,nx,ny,a:[ax+ux*(s-(run.from?0:e)),ay+uy*(s-(run.from?0:e))],b:[ax+ux*(f+(i===count?e:0)),ay+uy*(f+(i===count?e:0))]});run=null}
        if(!run&&sides)run={key,sides,from:i};
      }
    }
    const cutOf=w=>{const a=w.sides[0]===-1?1:0,b=w.sides[1]===-1?1:0;return w.kind==='counter'||a&&b?NONE:[w.nx,w.ny,a,b]};
    const strip=(w,thick)=>[[w.a[0]+w.nx*thick/2,w.a[1]+w.ny*thick/2],[w.b[0]+w.nx*thick/2,w.b[1]+w.ny*thick/2],[w.b[0]-w.nx*thick/2,w.b[1]-w.ny*thick/2],[w.a[0]-w.nx*thick/2,w.a[1]-w.ny*thick/2]];

    function build(){
      const out=[],glass=[],glyphs=[],free=[],on=typeof Season!=='undefined'&&Season.on;items=[];lampsAt=[];
      // What is in the way, as circles along each thing's longer side.
      const occupy=(at,[w,d],turn=0)=>{const long=Math.max(w,d),short=Math.max(.3,Math.min(w,d)),n=Math.ceil(long/short);for(let i=0;i<n;i++){const t=((i+.5)/n-.5)*long,[x,y]=rotate(w>=d?t:0,w>=d?0:t,turn);free.push({at:[at[0]+x,at[1]+y],r:Math.hypot(short,long/n)/2})}};
      for(const w of walls){
        const cut=cutOf(w),o={cut,roomAt:indexAt};
        if(w.kind==='counter'){prism(out,strip(w,w.thick),0,w.height,{...o,tone:T.stone});occupy([(w.a[0]+w.b[0])/2,(w.a[1]+w.b[1])/2],[Math.hypot(w.b[0]-w.a[0],w.b[1]-w.a[1]),w.thick],Math.atan2(w.uy,w.ux)/RAD)}
        else if(w.kind==='window'){prism(out,strip(w,WALL),0,1.1,{...o,tone:T.wall,kind:KIND.wall});prism(glass,strip(w,WALL*.35),1.1,height-.12,{...o,tone:T.glass,kind:KIND.glass});prism(out,strip(w,WALL*.8),height-.12,height,{...o,tone:T.wall,kind:KIND.wall})}
        else prism(out,strip(w,WALL),0,height,{...o,tone:T.wall,kind:KIND.wall});
      }
      (home.boxes||[]).forEach((b,index)=>{
        const at=[b.at[0]+b.size[0]/2,b.at[1]+b.size[1]/2],z=b.z||[0,1],room=indexAt(...at),id=1000+index;
        // Columns and thick walls fold like walls do when they stand between you and a room.
        const open=b.tone==='wall'&&[[0,1],[1,0],[0,-1],[-1,0]].find(([x,y])=>[.9,1.8,2.8,3.8].every(d=>indexAt(at[0]+x*(b.size[0]/2+d),at[1]+y*(b.size[1]/2+d))<0));
        block(out,{at,size:b.size,z,tone:TONES[b.tone]??T.wood,room,id:b.tone==='wall'?0:id,cut:open?[...open,1,0]:NONE});occupy(at,b.size);if(b.tone!=='wall')items.push({type:'box',index,id,at,size:b.size,turn:0,z});
      });
      furniture.forEach((f,index)=>{
        const c=CATALOGUE[f.kind];if(!c||f.kind==='tree')return;
        const size=f.size||c.size,[w,d]=size,turn=f.turn||0,room=indexAt(...f.at),id=2000+index,spot=(x,y)=>{const [a,b]=rotate(x,y,turn);return [f.at[0]+a,f.at[1]+b]};let top=.2;
        for(const [x,y,pw,pd,z0,z1,tone,kind] of c.parts?c.parts(w,d):[]){block(out,{at:spot(x,y),size:[pw,pd],z:[z0,z1],turn,tone,kind,room,id});top=Math.max(top,z1)}
        for(const [x,y,r,z0,z1,tone,kind,upper] of c.drums?c.drums(w,d):[]){drum(out,{at:spot(x,y),radius:r,top:upper??r,z:[z0,z1],tone,kind,room,id,sides:r>1?28:14});top=Math.max(top,z1)}
        if(c.leaves){const [n,z0,z1]=c.leaves;for(let i=0;i<n;i++){const q=(i*.618)%1,a=i*2.4,r=w*.62*Math.sin(Math.PI*(.12+.8*q));glyphs.push(f.at[0]+Math.cos(a)*r,f.at[1]+Math.sin(a)*r,z0+(z1-z0)*q,G(i%3?'/':'\\'),.42,TYPE.leaf,(i*.377)%1,q,room,0,0,0,0)}top=z1}
        if(c.fire)for(let i=0;i<60;i++){const [x,y]=spot(((i*.618)%1-.5)*w*.42,d*(.05+.25*((i*.41)%1)));glyphs.push(x,y,.35,G('^'),.5,TYPE.flame,(i*.731)%1,0,room,0,0,0,0)}
        if(c.glow)lampsAt.push({at:[...spot(c.glow[0],c.glow[1]),c.glow[2]],room,color:c.fire?[.95,.42,.14]:[.62,.47,.27],fire:c.fire});
        items.push({type:'furniture',index,id,at:f.at,size,turn,z:[0,top]});if(f.kind!=='rug')occupy(f.at,size,turn);
      });
      for(const f of home.flats||[]){const xs=f.poly.map(p=>p[0]),ys=f.poly.map(p=>p[1]),at=middle(f.poly);block(out,{at,size:[Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys)],z:[0,.04],tone:.11,kind:KIND.rug,room:indexAt(...at)})}
      speakers.forEach(s=>{
        const [w,d,h]=s.size||[.6,.6,.7],[x,y,z]=s.at,id=3000+s.index;
        if(s.stand&&z>.2){block(out,{at:[x,y],size:[.18,.18],z:[0,z],tone:T.metal,room:s.room,id});block(out,{at:[x,y],size:[w*.8,Math.max(d,.8)],z:[0,.08],tone:T.dark,room:s.room,id})}
        block(out,{at:[x,y],size:[w,d],z:[z,z+h],tone:T.dark,kind:speakerOn(s)?KIND.lit:KIND.speaker,room:s.room,id});
        items.push({type:'speaker',index:s.index,id,at:[x,y],size:[Math.max(w,.8),Math.max(d,.8)],turn:0,z:[0,z+h]});free.push({at:[x,y],r:.8});
      });
      season=null;
      if(on){
        const facing=[];for(const w of walls)if(w.kind!=='counter')w.sides.forEach((room,k)=>{if(room>=0)facing.push({a:w.a,b:w.b,height,room,cut:cutOf(w),window:w.kind==='window',inward:k?[-w.nx,-w.ny]:[w.nx,w.ny]})});
        const chosen=furniture.findIndex(f=>f.kind==='tree'),v={...DEFAULT_VIEW,...home.view},named=rooms.findIndex(r=>/living|lounge|family/i.test(r.name)),main=named>=0?named:Math.max(0,rooms.findIndex(r=>speakers.some(s=>s.place===r.id)));
        const scene={rooms,walls:facing,solids:free,tree:chosen>=0?{at:furniture[chosen].at,room:indexAt(...furniture[chosen].at)}:null,center:area.slice(0,2),radius:area[2]/2.7,height,front:[Math.sin(v.turn*RAD),Math.cos(v.turn*RAD)],inside:indexAt,clear,main};
        season=Season.decor(scene);for(const v of season.solids)out.push(v);for(const v of season.glyphs)glyphs.push(v);
        if(season.tree){const {at,room,height:tall}=season.tree;lampsAt.unshift({at:[at[0],at[1],tall*.45],room,tree:true});if(chosen>=0)items.push({type:'furniture',index:chosen,id:2000+chosen,at,size:[3,3],turn:0,z:[0,tall]})}
        if(stage)stage.upload('snow',new Float32Array(Season.snow()));
      }
      if(!stage)return;
      for(const v of glass)out.push(v);stage.upload('solids',new Float32Array(out));stage.upload('decor',new Float32Array(glyphs));
      const key=JSON.stringify(rooms.map(r=>r.poly));if(key!==cellsFor){cellsFor=key;stage.upload('cells',layCells())}
    }
    // The floor: a dense field of tiny characters. The stage decides what each one says.
    function layCells(){
      const out=[],size=rooms.reduce((s,r)=>{const xs=r.poly.map(p=>p[0]),ys=r.poly.map(p=>p[1]);return s+(Math.max(...xs)-Math.min(...xs))*(Math.max(...ys)-Math.min(...ys))},0),step=Math.max(.22,Math.sqrt(size/22000));let n=1;
      rooms.forEach((r,room)=>{const xs=r.poly.map(p=>p[0]),ys=r.poly.map(p=>p[1]);
        for(let x=Math.min(...xs)+step/2;x<Math.max(...xs);x+=step)for(let y=Math.min(...ys)+step/2;y<Math.max(...ys);y+=step){if(!inside(x,y,r.poly)||edgeDistance(x,y,r.poly)<.2)continue;n=(n*16807)%2147483647;out.push(x,y,.02,0,step*1.85,TYPE.floor,n/2147483647,0,room,0,0,0,0)}});
      return new Float32Array(out);
    }

    // ---- names over the picture
    function layMarks(){
      if(!stage)return;let html='';
      for(const r of rooms){const p=live(r.id);html+=`<span class="mark-room${p?p.on?' on':'':' quiet'}">${esc((p?p.name:r.name).toUpperCase())}</span>`}
      for(const s of speakers)if(live(s.place)?.pair&&pairOf(s.place))html+=`<span class="mark-speaker${speakerOn(s)?' on':''}">${esc(s.label||sideOf(s))}</span>`;
      marks.innerHTML=html;
    }
    function moveMarks(){
      const labelled=[...rooms.map(r=>({at:[...(r.at||middle(r.poly)),0]})),...speakers.filter(s=>live(s.place)?.pair&&pairOf(s.place)).map(s=>({at:[s.at[0],s.at[1],s.at[2]+(s.size?.[2]||.7)+.35]}))];
      labelled.forEach((l,i)=>{const node=marks.children[i],p=project(l.at);if(node){node.style.transform=`translate(${p[0].toFixed(1)}px,${p[1].toFixed(1)}px) translate(-50%,-50%)`;node.style.visibility=p[2]>0?'visible':'hidden'}});
    }

    // ---- camera: frame the rooms that matter, from wherever you are looking
    function frameRooms(){if(mode!=='waves')return rooms;const on=rooms.filter(r=>live(r.id)?.on);return on.length?on:rooms.filter(r=>live(r.id)).length?rooms.filter(r=>live(r.id)):rooms}
    function aimCamera(dt,aspect){
      const {yaw,pitch}=api.eyeNow,sy=Math.sin(yaw),cy=Math.cos(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch),aim=[-sy*cp,-cy*cp,-sp],right=[cy,-sy,0],up=[-sy*sp,-cy*sp,cp],k=1/Math.tan(FOV*RAD/2);
      const shown=frameRooms(),mid=middle(shown.flatMap(r=>r.poly)),tall=height*(mode==='waves'?1:.8);
      const points=shown.flatMap(r=>r.poly).flatMap(p=>[[p[0]-mid[0],p[1]-mid[1],0],[p[0]-mid[0],p[1]-mid[1],tall]]);
      if(season?.tree&&shown.some(r=>rooms.indexOf(r)===season.tree.room))points.push([season.tree.at[0]-mid[0],season.tree.at[1]-mid[1],season.tree.height+.7]);
      const flat=points.map(p=>[dot(p,right)*k/aspect,dot(p,up)*k,dot(p,aim)]);let far=60,sx=0,syy=0;
      for(let i=0;i<8;i++){let a=9,b=-9,c=9,d=-9;for(const p of flat){const z=Math.max(1,far+p[2]),x=p[0]/z,y=p[1]/z;a=Math.min(a,x);b=Math.max(b,x);c=Math.min(c,y);d=Math.max(d,y)}sx=-(a+b)/2;syy=-(c+d)/2;far*=Math.max((b-a)/2/.93,(d-c)/2/.90)||1}
      const want=[mid[0],mid[1],far,sx,syy];if(pinch&&frameAt){}else if(!frameAt||calm.matches)frameAt=want;else{const e=1-Math.exp(-dt*3.2);frameAt=frameAt.map((v,i)=>v+(want[i]-v)*(drag&&i>2?1:e))}
      const [fx,fy,D,lx,ly]=frameAt,cx=fx+pan[0],cyy=fy+pan[1],d=D/eye.zoom;
      camera={cam:[cx-aim[0]*d,cyy-aim[1]*d,-aim[2]*d],aim,right,up,lens:[k/aspect,k,lx,ly],front:[sy,cy],pitch,k};
      return Math.hypot(want[0]-frameAt[0],want[1]-frameAt[1],want[2]-frameAt[2])>.05;
    }
    function project(p){const c=camera,v=[p[0]-c.cam[0],p[1]-c.cam[1],p[2]-c.cam[2]],z=dot(v,c.aim),x=dot(v,c.right)*c.lens[0]/z+c.lens[2],y=dot(v,c.up)*c.lens[1]/z+c.lens[3];return [(x+1)/2*element.clientWidth,(1-y)/2*element.clientHeight,z]}
    function ray(clientX,clientY){const r=element.getBoundingClientRect(),c=camera;if(!c||!r.width)return null;const x=((clientX-r.left)/r.width*2-1-c.lens[2])/c.lens[0],y=(1-(clientY-r.top)/r.height*2-c.lens[3])/c.lens[1];return c.aim.map((v,i)=>v+c.right[i]*x+c.up[i]*y)}
    function floorAt(clientX,clientY){const d=ray(clientX,clientY);if(!d||d[2]>=-1e-4)return null;const t=-camera.cam[2]/d[2];return [camera.cam[0]+d[0]*t,camera.cam[1]+d[1]*t]}
    function pickItem(clientX,clientY,only){
      const d=ray(clientX,clientY);if(!d)return null;let best=null,near=1e9;
      for(const item of items){
        if(only&&item.type!==only)continue;
        const o=rotate(camera.cam[0]-item.at[0],camera.cam[1]-item.at[1],-item.turn),v=rotate(d[0],d[1],-item.turn),pad=item.type==='speaker'?.25:0;let a=0,b=1e9;
        for(const [from,step,low,high] of [[o[0],v[0],-item.size[0]/2-pad,item.size[0]/2+pad],[o[1],v[1],-item.size[1]/2-pad,item.size[1]/2+pad],[camera.cam[2],d[2],item.z[0],item.z[1]+pad]]){
          if(Math.abs(step)<1e-9){if(from<low||from>high)b=-1;continue}const s=(low-from)/step,e=(high-from)/step;a=Math.max(a,Math.min(s,e));b=Math.min(b,Math.max(s,e));
        }
        if(a<=b&&a<near){near=a;best=item}
      }
      return best;
    }

    // ---- one frame
    function tick(now){
      raf=0;if(!home||!stage||document.hidden||!element.isConnected||!element.clientWidth)return;
      const moving=!!drag||!!glide||Math.abs(spin)>.002,still=calm.matches&&!moving;
      if(model.playing||moving||gridOn)quietSince=now;
      if(now-drawn<(still?450:moving||mode==='waves'&&model.playing?15:model.playing?31:49)){raf=requestAnimationFrame(tick);return}
      const dt=Math.min(.1,(now-(last||now))/1000);last=now;drawn=now;seconds+=dt;
      const dpr=Math.min(2,devicePixelRatio||1),area2=element.clientWidth*element.clientHeight*dpr*dpr,scale=dpr*Math.min(1,Math.sqrt(4.4e6/area2)),w=Math.round(element.clientWidth*scale),h=Math.round(element.clientHeight*scale);
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
      if(glide){glide.t=Math.min(1,glide.t+dt/glide.seconds);const e=glide.t*glide.t*(3-2*glide.t);for(const k of ['yaw','pitch','zoom'])eye[k]=glide.from[k]+(glide.to[k]-glide.from[k])*e;if(glide.t>=1)glide=null}
      const idle=(now-touched)/1000,sway=drift&&mode==='waves'&&!calm.matches&&!gridOn?clamp((idle-4)/6,0,1):0,time=calm.matches?30:seconds;
      api.eyeNow={yaw:eye.yaw+Math.sin(time*.085)*.30*sway,pitch:eye.pitch+Math.sin(time*.061)*.05*sway};
      let heard=false;for(let i=0;i<Stage.HISTORY;i++){const s=model.playing?sample(i*Stage.SPAN/(Stage.HISTORY-1)):null;if(s)heard=true;history[i*4]=s?s.bass:0;history[i*4+1]=s?s.mids:0;history[i*4+2]=s?s.highs:0}
      loud+=((heard?1:0)-loud)*Math.min(1,dt*3);
      spin*=Math.exp(-dt*.9);swirl+=(spin+.012)*dt;
      const settling=aimCamera(dt,w/h),on=typeof Season!=='undefined'&&Season.on,c=typeof Season!=='undefined'?Season.colors(on):{bass:[255,64,112],mids:[255,186,72],highs:[80,214,255]},rgb=v=>v.map(x=>x/255);
      const sources=speakers.filter(s=>speakerOn(s)&&s.room>=0).slice(0,Stage.SOURCES),at=i=>[history[i*4],history[i*4+1],history[i*4+2]],now0=at(0),climb=[8,22,36].map(at);
      const lamps=lampsAt.slice(0,Stage.LAMPS),colors=lamps.flatMap(l=>{
        if(l.tree){const warm=.42+.06*Math.sin(time*1.3),sum=climb.reduce((s,v)=>s.map((x,i)=>x+v[i]/3),[0,0,0]),b=rgb(c.bass),m=rgb(c.mids),t=rgb(c.highs);return [0,1,2].map(i=>(1-loud)*[1,.68,.34][i]*warm+loud*(.12*[1,.7,.4][i]+1.5*(b[i]*sum[0]+m[i]*sum[1]+t[i]*sum[2])))}
        const flicker=l.fire?.8+.12*Math.sin(time*9)+.08*Math.sin(time*23)+.6*now0[0]:.85;return l.color.map(v=>v*flicker)});
      const pad=(list,n)=>{const out=new Float32Array(n);out.set(list.slice(0,n));return out};
      stage.render({
        uCam:camera.cam,uRight:camera.right,uUp:camera.up,uAim:camera.aim,uLens:camera.lens,uFront:camera.front,uAspect:w/h,uPixel:camera.k*h/2,uTime:time,
        uCut:1-clamp((camera.pitch/RAD-64)/12,0,1),uSeason:on?1:0,uPlaying:loud,uBass:rgb(c.bass),uMids:rgb(c.mids),uHighs:rgb(c.highs),uArea:area,
        uSources:sources.length,uSource:pad(sources.flatMap(s=>[...s.at,s.room]),Stage.SOURCES*4),uLamps:lamps.length,uLamp:pad(lamps.flatMap(l=>[...l.at,l.room]),Stage.LAMPS*4),uLampColor:pad(colors,Stage.LAMPS*3),
        uRoom:pad(rooms.flatMap((r,i)=>{const p=live(r.id);return [p?1:0,p&&p.on?1:0,i===hoverRoom?1:0,p&&!p.online?1:0]}),Stage.ROOMS*4),uGrid:gridOn?1:0,
        uSelected:selected??-9,uHover:hover??-9,uSwirl:swirl,uLift:calm.matches?0:1,uRest:.34,uSleigh:on&&!calm.matches?(([a,r,z,alpha])=>[a,r*area[2]/2.7,z,alpha])(Season.sleigh(time)):[0,1,0,0]
      },history);
      moveMarks();
      // Paused at Christmas the lights keep twinkling for a while, then the picture rests until you touch it or play.
      if(moving||loud>.01||model.playing||!asleep()&&(settling||on))raf=requestAnimationFrame(tick);else last=0;
    }
    const asleep=()=>!model.playing&&performance.now()-Math.max(quietSince,touched)>REST;
    function start(){if(!raf&&home&&stage){raf=requestAnimationFrame(tick)}}

    // ---- pointer: drag to look around, pinch with two fingers to zoom, click to play
    function wake(){touched=performance.now();start()}
    function turnBy(dx,dy){glide=null;eye.yaw-=dx*.006;eye.pitch=clamp(eye.pitch+dy*.005,16*RAD,86*RAD);spin=clamp(spin-dx*.02,-2.4,2.4);wake()}
    function panBy(dx,dy){   // slide the map under the pointer: shift-drag or right-drag
      const k=camera?frameAt[2]/eye.zoom/(camera.k*element.clientHeight/2):.03,s=Math.sin(eye.yaw),c=Math.cos(eye.yaw),across=-dx*k,along=-dy*k/Math.max(.35,Math.sin(eye.pitch)),far=area[2]/2.2;
      glide=null;pan=[clamp(pan[0]+c*across+s*along,-far,far),clamp(pan[1]-s*across+c*along,-far,far)];wake();
    }
    function zoomBy(factor){glide=null;eye.zoom=clamp(eye.zoom*factor,ZOOM_MIN,ZOOM_MAX);wake()}
    const refOf=item=>item&&{type:item.type,index:item.index};
    function screenNorm(clientX,clientY){const r=element.getBoundingClientRect();return [r.width?(clientX-r.left)/r.width*2-1:0,r.height?1-(clientY-r.top)/r.height*2:0]}
    // Keep the floor point under a screen position fixed while the zoom changes.
    function placeAnchor(anchor,xn,yn,zoom){
      if(!anchor||!frameAt||!element.clientWidth||!element.clientHeight)return false;
      const {yaw,pitch}=api.eyeNow,sy=Math.sin(yaw),cy=Math.cos(yaw),sp=Math.sin(pitch),cp=Math.cos(pitch);
      const aim=[-sy*cp,-cy*cp,-sp],right=[cy,-sy,0],up=[-sy*sp,-cy*sp,cp],k=1/Math.tan(FOV*RAD/2),aspect=element.clientWidth/element.clientHeight;
      const [fx,fy,D,lx,ly]=frameAt,d=D/zoom,a=(xn-lx)*aspect/k,b=(yn-ly)/k,denom=sp-b*cp;
      if(!(denom>1e-6))return false;
      const zq=d*sp/denom,q=[a*zq*right[0]+b*zq*up[0]+(zq-d)*aim[0],a*zq*right[1]+b*zq*up[1]+(zq-d)*aim[1]],far=area[2]/2.2;
      pan=[clamp(anchor[0]-q[0]-fx,-far,far),clamp(anchor[1]-q[1]-fy,-far,far)];
      return true;
    }
    function startPinch(){
      if(drag?.mine)api.grab?.end({type:'pointercancel'});
      drag=null;glide=null;
      const ids=[...pointers.keys()].slice(0,2),[a,b]=ids.map(id=>pointers.get(id)),mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
      pinch={ids,anchor:floorAt(mx,my),zoom0:eye.zoom,spread0:Math.max(8,Math.hypot(a.x-b.x,a.y-b.y))};
      wake();
    }
    canvas.addEventListener('pointerdown',e=>{
      if(e.button===1)return;
      canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(suppress.size){suppress.add(e.pointerId);return}
      if(pointers.size===2){startPinch();return}
      if(pointers.size>2){suppress.add(e.pointerId);return}
      const slide=e.button===2||e.shiftKey,mine=!slide&&!!(api.grab&&api.grab.start(e));drag={x:e.clientX,y:e.clientY,moved:0,mine,slide};wake();
    });
    canvas.addEventListener('contextmenu',e=>e.preventDefault());
    canvas.addEventListener('pointermove',e=>{
      const held=pointers.get(e.pointerId);if(held){held.x=e.clientX;held.y=e.clientY}
      if(suppress.has(e.pointerId))return;
      if(pinch){
        if(!pinch.ids.includes(e.pointerId))return;
        const [a,b]=pinch.ids.map(id=>pointers.get(id));if(!a||!b)return;
        const zoom=clamp(pinch.zoom0*Math.hypot(a.x-b.x,a.y-b.y)/pinch.spread0,ZOOM_MIN,ZOOM_MAX),mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
        eye.zoom=zoom;
        if(pinch.anchor){const [xn,yn]=screenNorm(mx,my);placeAnchor(pinch.anchor,xn,yn,zoom)}
        wake();return;
      }
      if(drag){const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.moved+=Math.abs(dx)+Math.abs(dy);if(drag.mine)api.grab?.move(e);else if(drag.slide)panBy(dx,dy);else if(drag.moved>4)turnBy(dx,dy);drag.x=e.clientX;drag.y=e.clientY;wake();return}
      point(e);
    });
    const finish=e=>{
      if(!pointers.has(e.pointerId))return;
      const wasPinch=!!pinch,mine=wasPinch&&pinch.ids.includes(e.pointerId);pointers.delete(e.pointerId);
      if(suppress.has(e.pointerId)){suppress.delete(e.pointerId);if(!pointers.size)suppress.clear();return}
      if(wasPinch){
        if(mine){pinch=null;drag=null;suppress=new Set(pointers.keys())}
        if(!pointers.size){pinch=null;drag=null;suppress.clear()}
        wake();return;
      }
      if(!drag){if(!pointers.size)suppress.clear();return}
      const was=drag;drag=null;
      if(was.mine)api.grab?.end(e.type==='pointerup'?e:{type:'pointercancel'});else if(was.moved<=4&&!was.slide&&e.type==='pointerup'&&!api.grab)click(e);
      if(!pointers.size)suppress.clear();
      wake();
    };
    canvas.addEventListener('pointerup',finish);canvas.addEventListener('pointercancel',finish);canvas.addEventListener('lostpointercapture',finish);
    canvas.addEventListener('pointerleave',()=>{if(hover!==null||hoverRoom>=0){hover=null;hoverRoom=-1;start()}});
    canvas.addEventListener('dblclick',()=>{if(mode==='waves')reset()});
    canvas.addEventListener('wheel',e=>{if(!e.ctrlKey&&mode!=='waves')return;e.preventDefault();zoomBy(Math.exp(-e.deltaY*(e.ctrlKey?.012:.0022)))},{passive:false});
    let gestureScale=1;canvas.addEventListener('gesturestart',e=>{e.preventDefault();gestureScale=e.scale});canvas.addEventListener('gesturechange',e=>{e.preventDefault();const ratio=e.scale/gestureScale;gestureScale=e.scale;if(!pinch)zoomBy(ratio)});
    function point(e){
      const item=api.grab?pickItem(e.clientX,e.clientY):mode==='pick'?pickItem(e.clientX,e.clientY,'speaker'):null,was=[hover,hoverRoom].join();hover=null;hoverRoom=-1;let title='',hand=false;
      if(api.grab){hover=item?item.id:null;hand=!!item}
      else if(mode==='pick'){
        const s=item&&speakers.find(s=>s.index===item.index),p=s&&live(s.place);
        if(p){hover=item.id;hand=true;const on=speakerOn(s),single=!(p.pair&&pairOf(s.place));title=(single?p.name+' speaker':p.name+' · '+(s.label||sideOf(s))+' speaker')+(on?' · playing. Click to turn off.':' · click to play.')}
        else{const f=floorAt(e.clientX,e.clientY),i=f?indexAt(...f):-1,q=i>=0?live(rooms[i].id):null;if(q){hoverRoom=i;hand=true;title=q.name+(q.on?' · playing here. Click to stop.':' · click to play here.')}}
      }
      canvas.title=title;canvas.style.cursor=hand?'pointer':'grab';if([hover,hoverRoom].join()!==was)start();
    }
    function click(e){
      if(mode!=='pick')return;
      const item=pickItem(e.clientX,e.clientY,'speaker'),s=item&&speakers.find(s=>s.index===item.index);
      if(s&&live(s.place)){if(live(s.place).pair&&pairOf(s.place))handlers.speaker&&handlers.speaker(s.place,s.order);else handlers.room&&handlers.room(s.place);return}
      const f=floorAt(e.clientX,e.clientY),i=f?indexAt(...f):-1;if(i>=0&&live(rooms[i].id)&&handlers.room)handlers.room(rooms[i].id);
    }
    function look(to,seconds=.9){
      const goal={yaw:'turn' in to?to.turn*RAD:eye.yaw,pitch:'tilt' in to?clamp(to.tilt,16,86)*RAD:eye.pitch,zoom:to.zoom??eye.zoom};goal.yaw=eye.yaw+Math.atan2(Math.sin(goal.yaw-eye.yaw),Math.cos(goal.yaw-eye.yaw));
      if(calm.matches){Object.assign(eye,goal);glide=null}else glide={from:{...eye},to:goal,t:0,seconds};wake();
    }
    function reset(){pan=[0,0];const v={...DEFAULT_VIEW,...home?.view};look({turn:v.turn,tilt:v.tilt,zoom:1})}
    function update(next){
      const s=JSON.stringify(next);if(s===signature){start();return}
      const lit=()=>JSON.stringify(speakers.map(speakerOn)),before=lit();signature=s;model=next;if(!home)return;
      if(lit()!==before)build();layMarks();start();
    }
    document.addEventListener('visibilitychange',start);if(typeof ResizeObserver!=='undefined')new ResizeObserver(start).observe(element);
    Object.assign(api,{
      grab:null,eyeNow:eye,setHome,update,start,look,reset,floorAt,
      setMode(next){mode=next;hover=null;hoverRoom=-1;canvas.style.cursor='grab';canvas.title='';last=0;wake()},
      refresh(){if(home){build();layMarks();wake()}},
      pick:(x,y)=>refOf(pickItem(x,y)),roomAt:(x,y)=>rooms[indexAt(x,y)]?.id||null,
      select(ref){const item=ref&&items.find(i=>i.type===ref.type&&i.index===ref.index);selected=item?item.id:null;start()},
      angle:()=>({turn:Math.round(((eye.yaw/RAD)%360+360)%360*10)/10,tilt:Math.min(80,Math.round(eye.pitch/RAD*10)/10)}),
      grid(on){gridOn=!!on;start()},zoom:zoomBy,pan:panBy,
      setDrift(on){drift=on;try{localStorage.setItem('playroom-drift',on?'on':'off')}catch{}wake()}
    });
    Object.defineProperties(api,{tree:{get:()=>season?.tree?.at||null},ready:{get:()=>!!home},drift:{get:()=>drift},asleep:{get:()=>asleep()},main:{get:()=>rooms.find(r=>live(r.id)?.on)?.id||rooms[0]?.id},panNow:{get:()=>pan},zoomNow:{get:()=>eye.zoom}});
    return api;
  }
  return {create,block,cone,drum,CATALOGUE,inside,triangles};
})();

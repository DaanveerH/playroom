'use strict';
// The rooms with speakers, drawn as SVG line art from a fixed ceiling-corner camera. No libraries.
// Plan units are feet: x runs east, y runs south, z is up.
//   Home.create(svg,{mode:'pick'})  click a room or speaker to play there
//   Home.create(svg,{mode:'waves'}) the floor fills with sound spreading from each playing speaker
const Home=(()=>{
  const WALL=.34,DEFAULT_VIEW={yaw:2.89,pitch:.83,zoom:1};
  const TONES={wall:'#3a3a3a',sill:'#3a3a3a',stone:'#2e2e2e',wood:'#262626',soft:'#303030',bed:'#343434',dark:'#121212',white:'#2a2a2a',metal:'#383838',glass:'#9a9a9a',speaker:'#0a0a0a'};
  // What each colour means in the waves: the part of the music it carries.
  const BASS=[255,64,112],MIDS=[255,186,72],HIGHS=[80,214,255];
  const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const pts=list=>list.map(p=>p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ');
  function shade(hex,k){const n=parseInt(hex.slice(1),16);return 'rgb('+[n>>16,n>>8&255,n&255].map(v=>Math.max(0,Math.min(255,Math.round(v*k)))).join(',')+')'}
  function inside(x,y,poly){let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [xi,yi]=poly[i],[xj,yj]=poly[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)hit=!hit}return hit}
  function nearEdge(x,y,poly,limit){for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [ax,ay]=poly[j],[bx,by]=poly[i],dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/((dx*dx+dy*dy)||1)));if(Math.hypot(ax+dx*t-x,ay+dy*t-y)<limit)return true}return false}
  function middle(poly){const xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]);return [(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2]}
  function pieces(a,b,thickness,make){
    const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy)||1,count=Math.max(1,Math.ceil(length/2.4)),nx=-dy/length*thickness/2,ny=dx/length*thickness/2;
    for(let i=0;i<count;i++){const p=[a[0]+dx*i/count,a[1]+dy*i/count],q=[a[0]+dx*(i+1)/count,a[1]+dy*(i+1)/count];make([[p[0]+nx,p[1]+ny],[q[0]+nx,q[1]+ny],[q[0]-nx,q[1]-ny],[p[0]-nx,p[1]-ny]])}
  }

  function create(svg,options={}){
    const mode=options.mode||'pick',handlers=options.handlers||{};
    let VIEW={...DEFAULT_VIEW},home=null,rooms=[],solids=[],speakers=[],center=[0,0],radius=10,height=3.2,model={places:{},playing:false},signature='',P=null,cells=[],sources=[],cellLayer=null,running=0,lastFrame=0;
    const live=place=>model.places[place];

    // Keep only the rooms that have speakers, and what stands in or around them.
    function setHome(next){
      home=next&&next.rooms&&next.rooms.length?next:null;solids=[];speakers=[];rooms=[];signature='';
      if(!home)return draw();
      height=home.wall||3.2;
      // A blueprint can choose its camera: turn (degrees around the home) and tilt (degrees down).
      const v=home.view||{};VIEW={...DEFAULT_VIEW,...('turn' in v?{yaw:v.turn*Math.PI/180}:{}),...('tilt' in v?{pitch:v.tilt*Math.PI/180}:{})};
      const places=new Set((home.speakers||[]).map(s=>s.place));
      rooms=home.rooms.filter(r=>places.has(r.id));if(!rooms.length)rooms=home.rooms;
      const keep=(x,y,margin)=>rooms.some(r=>inside(x,y,r.poly)||nearEdge(x,y,r.poly,margin));
      for(const w of home.walls||[]){
        const kind=w.kind||'wall';
        const add=quad=>{const mx=(quad[0][0]+quad[2][0])/2,my=(quad[0][1]+quad[2][1])/2;return keep(mx,my,.45)};
        if(kind==='counter')pieces(w.a,w.b,w.depth||1.2,quad=>{if(add(quad))solids.push({quad,z0:0,z1:w.height||3.3,tone:'stone'})});
        else pieces(w.a,w.b,WALL,quad=>{
          if(!add(quad))return;
          solids.push({quad,z0:0,z1:kind==='window'?1.1:height,tone:kind==='window'?'sill':'wall',wall:true});
          if(kind==='window')solids.push({quad,z0:1.1,z1:height,tone:'glass',wall:true,glass:true});
        });
      }
      for(const b of home.boxes||[]){
        const [x,y]=b.at,[w,d]=b.size;if(!rooms.some(r=>inside(x+w/2,y+d/2,r.poly)))continue;
        box(b.at,b.size,b.z||[0,1],b.tone||'wood');
      }
      (home.speakers||[]).forEach((s,index)=>{
        const [w,d,h]=s.size||[.6,.6,.7],[x,y,z]=s.at;
        // Order within the room decides the stereo side: the first plays `first`, the next the other side.
        speakers.push({...s,order:speakers.filter(o=>o.place===s.place).length});
        if(s.stand)box([x-.08,y-.08],[.16,.16],[0,z],'dark');
        box([x-w/2,y-d/2],[w,d],[z,z+h],'speaker',{speaker:index});
      });
      const all=rooms.flatMap(r=>r.poly),xs=all.map(p=>p[0]),ys=all.map(p=>p[1]);
      center=[(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...ys)+Math.max(...ys))/2];
      radius=Math.max(...all.map(p=>Math.hypot(p[0]-center[0],p[1]-center[1])))+.6;
      draw();
    }
    function box(at,size,z,tone,extra){
      const [x,y]=at,[w,d]=size,long=w>=d;
      if(Math.max(w,d)>3)pieces(long?[x,y+d/2]:[x+w/2,y],long?[x+w,y+d/2]:[x+w/2,y+d],long?d:w,quad=>solids.push({quad,z0:z[0],z1:z[1],tone,...extra}));
      else solids.push({quad:[[x,y],[x+w,y],[x+w,y+d],[x,y+d]],z0:z[0],z1:z[1],tone,...extra});
    }
    function camera(){const d=radius*1.02*VIEW.zoom;return {x:center[0]+Math.sin(VIEW.yaw)*d,y:center[1]+Math.cos(VIEW.yaw)*d,z:Math.tan(VIEW.pitch)*d}}
    function projector(scale){
      const cam=camera(),fx=center[0]-cam.x,fy=center[1]-cam.y,fz=-cam.z,fl=Math.hypot(fx,fy,fz);
      const f=[fx/fl,fy/fl,fz/fl],rl=Math.hypot(f[1],f[0]),r=[-f[1]/rl,f[0]/rl,0],u0=[r[1]*f[2]-r[2]*f[1],r[2]*f[0]-r[0]*f[2],r[0]*f[1]-r[1]*f[0]],u=u0[2]<0?u0.map(v=>-v):u0;
      return (x,y,z=0)=>{const vx=x-cam.x,vy=y-cam.y,vz=z-cam.z,depth=Math.max(.5,vx*f[0]+vy*f[1]+vz*f[2]);return [scale*(vx*r[0]+vy*r[1])/depth,-scale*(vx*u[0]+vy*u[1]+vz*u[2])/depth,-depth]};
    }
    const pairOf=place=>speakers.filter(s=>s.place===place).length>1;
    function speakerOn(s){
      const p=live(s.place);if(!p||!p.on)return false;
      if(!p.pair||!pairOf(s.place)||p.side==='both'||!p.side)return true;
      const first=p.first||'left',mine=s.order===0?first:(first==='left'?'right':'left');
      return p.side===mine;
    }

    function draw(){
      stop();
      if(!home){svg.replaceChildren();svg.parentElement.hidden=true;return}
      svg.parentElement.hidden=false;
      const cam=camera(),front=[Math.sin(VIEW.yaw),Math.cos(VIEW.yaw)],toward=(x,y)=>{const dx=cam.x-x,dy=cam.y-y,l=Math.hypot(dx,dy)||1;return [dx/l,dy/l]};
      const aim=rooms.flatMap(r=>r.poly),probe=projector(1),corners=aim.flatMap(q=>[probe(q[0],q[1],0),probe(q[0],q[1],height*.55)]);
      const span=Math.max(...corners.map(c=>c[0]))-Math.min(...corners.map(c=>c[0]))||1;P=projector(460/span);
      const placed=aim.flatMap(q=>[P(q[0],q[1],0),P(q[0],q[1],height*.55)]),xs=placed.map(c=>c[0]),ys=placed.map(c=>c[1]),pad=10;
      svg.setAttribute('viewBox',`${(Math.min(...xs)-pad).toFixed(1)} ${(Math.min(...ys)-pad).toFixed(1)} ${(Math.max(...xs)-Math.min(...xs)+pad*2).toFixed(1)} ${(Math.max(...ys)-Math.min(...ys)+pad*2).toFixed(1)}`);
      let out=`<defs><pattern id="hatch-${mode}" patternUnits="userSpaceOnUse" width="5" height="5"><rect width="5" height="5" class="dither-on"/><text x="2.5" y="3.9" class="dither-on-ch">+</text></pattern></defs><g class="floors">`;
      for(const r of rooms){
        const p=live(r.id),classes=['floor'];
        if(p){classes.push('live');if(p.on)classes.push('on');if(p.pending)classes.push('pending');if(!p.online)classes.push('offline')}
        const fill=mode==='pick'&&p&&p.on?` style="fill:url(#hatch-${mode})"`:'';
        out+=`<polygon class="${classes.join(' ')}"${fill} ${p&&mode==='pick'?`data-place="${esc(r.id)}"`:''} points="${pts(r.poly.map(q=>P(q[0],q[1])))}">${mode==='pick'?`<title>${esc(p?p.name+(p.on?' · playing here. Click to stop.':' · click to play here.'):r.name)}</title>`:''}</polygon>`;
      }
      if(mode==='pick')for(const f of home.flats||[]){if(rooms.some(r=>inside(...middle(f.poly),r.poly)))out+=`<polygon class="flat" points="${pts(f.poly.map(q=>P(q[0],q[1],.02)))}"/>`}
      out+=`</g><g class="cells"></g><g class="solids">`;
      const polys=rooms.map(r=>r.poly),faces=[];
      for(const o of solids){
        const mx=(o.quad[0][0]+o.quad[2][0])/2,my=(o.quad[0][1]+o.quad[2][1])/2;let z1=o.z1;
        const along=(mx-center[0])*front[0]+(my-center[1])*front[1];
        if(o.speaker===undefined&&along>radius*.28){if(o.glass)continue;z1=Math.min(z1,o.z0+.45)}
        if(o.wall){const t=toward(mx,my),near=!polys.some(poly=>inside(mx+t[0]*.9,my+t[1]*.9,poly));if(near){if(o.glass)continue;z1=Math.min(z1,.45)}}
        const key=P(mx,my,(o.z0+z1)/2)[2],lit=o.speaker!==undefined&&speakerOn(speakers[o.speaker]);
        const base=TONES[o.tone]||o.tone,cls=o.glass?'glass':o.speaker!==undefined?'speaker'+(lit?' lit':''):'';
        for(let i=0;i<4;i++){
          const a=o.quad[i],b=o.quad[(i+1)%4];let nx=b[1]-a[1],ny=-(b[0]-a[0]);const length=Math.hypot(nx,ny)||1;nx/=length;ny/=length;
          if(nx*((a[0]+b[0])/2-mx)+ny*((a[1]+b[1])/2-my)<0){nx=-nx;ny=-ny}
          const fm=toward((a[0]+b[0])/2,(a[1]+b[1])/2);if(nx*fm[0]+ny*fm[1]<=.02)continue;
          const side=nx*Math.cos(VIEW.yaw)-ny*Math.sin(VIEW.yaw);
          faces.push({key,order:0,cls,fill:shade(base,.6+.16*side),points:[P(a[0],a[1],o.z0),P(b[0],b[1],o.z0),P(b[0],b[1],z1),P(a[0],a[1],z1)]});
        }
        faces.push({key,order:1,cls,fill:shade(base,o.speaker!==undefined?1.6:1.25),points:o.quad.map(q=>P(q[0],q[1],z1))});
      }
      faces.sort((a,b)=>a.key-b.key||a.order-b.order);
      for(const f of faces)out+=`<polygon ${f.cls?`class="${f.cls}" `:''}fill="${f.fill}" stroke="${f.fill}" points="${pts(f.points)}"/>`;
      out+='</g><g class="labels">';
      for(const r of rooms){
        const p=live(r.id);if(!p)continue;const at=r.at||middle(r.poly),q=P(at[0],at[1],0);
        out+=`<text class="label${p.on?' on':''}" x="${q[0].toFixed(1)}" y="${q[1].toFixed(1)}">${esc(p.name.toUpperCase())}</text>`;
      }
      out+='</g><g class="targets">';
      speakers.forEach(s=>{
        const p=live(s.place);if(!p)return;
        const size=s.size||[.6,.6,.7],q=P(s.at[0],s.at[1],s.at[2]+size[2]/2),on=speakerOn(s),single=!(p.pair&&pairOf(s.place)),label=s.label||(s.order===0?p.first:(p.first==='left'?'right':'left'));
        const room=rooms.find(r=>r.id===s.place),c=room?P(...(room.at||middle(room.poly))):[0,0],right=q[0]>=c[0];
        const name=single?p.name+' speaker':p.name+' · '+label+' speaker';
        out+=`<g class="target${on?' on':''}" ${mode==='pick'?`data-place="${esc(s.place)}" ${single?'':`data-index="${s.order}"`}`:''}>${mode==='pick'?`<title>${esc(name+(on?' · playing. Click to turn off.':' · click to play.'))}</title>`:''}<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="11"/><circle class="dot" cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="2.6"/>`;
        if(!single)out+=`<text x="${(q[0]+(right?7:-7)).toFixed(1)}" y="${(q[1]+2.5).toFixed(1)}" text-anchor="${right?'start':'end'}">${esc(label)}</text>`;
        out+='</g>';
      });
      svg.innerHTML=out+'</g>';
      cellLayer=svg.querySelector('.cells');
      if(mode==='waves'){layCells();start()}
    }

    // Waves: a dense field of tiny glyphs on the floor, drawn on a canvas under the room so
    // furniture still stands in front. Each kick leaves the speaker as a ring you can watch travel.
    function layCells(){
      cells=[];sources=[];
      const step=.24;
      for(const r of rooms){
        const p=live(r.id),on=!!(p&&p.on),here=on?speakers.filter(s=>s.place===r.id&&speakerOn(s)):[];
        for(const s of here){const f=P(s.at[0],s.at[1],.02);sources.push({f})}
        const xs=r.poly.map(q=>q[0]),ys=r.poly.map(q=>q[1]);
        for(let x=Math.min(...xs)+step/2;x<Math.max(...xs);x+=step)for(let y=Math.min(...ys)+step/2;y<Math.max(...ys);y+=step){
          if(!inside(x,y,r.poly)||nearEdge(x,y,r.poly,.2))continue;
          const a=P(x,y,.02),b=P(x+step,y,.02),c2=P(x,y+step,.02);
          const size=Math.round(Math.max(4,Math.min(11,(Math.hypot(b[0]-a[0],b[1]-a[1])+Math.hypot(c2[0]-a[0],c2[1]-a[1]))*1.15))*2)/2;
          let d=-1,dir='-';
          if(here.length){
            const s=here.reduce((best,s)=>Math.hypot(s.at[0]-x,s.at[1]-y)<Math.hypot(best.at[0]-x,best.at[1]-y)?s:best);
            d=Math.hypot(s.at[0]-x,s.at[1]-y);
            // The ring's direction on screen here picks the stroke: - \ | / so crests read as lines.
            const tx=-(y-s.at[1])/(d||1),ty=(x-s.at[0])/(d||1),q=P(x+tx*.2,y+ty*.2,.02);
            let angle=Math.atan2(q[1]-a[1],q[0]-a[0])*180/Math.PI;angle=((angle%180)+180)%180;
            dir=angle<22.5||angle>=157.5?'-':angle<67.5?'\\':angle<112.5?'|':'/';
          }
          cells.push({x:a[0],y:a[1],size,d,dir,seed:Math.random()});
        }
      }
      cells.sort((p,q)=>p.size-q.size);   // one font change per size, not per character
    }
    const TINT={bass:BASS,mids:MIDS,highs:HIGHS},SPEED=7;   // feet per second, slowed so you can follow a ring
    const QUIET=['.',',','.','`'],SOFT=[':',';',':','\'"'.charAt(0)],BUILD=['-','=','~',';'],FLECKS=['\'','*','+','.'];
    function mapping(canvas){
      // Match the SVG's viewBox (scaled to fit, centred) so canvas glyphs land on the drawn floor.
      const vb=svg.viewBox.baseVal,rect=svg.getBoundingClientRect(),box=canvas.parentElement.getBoundingClientRect(),dpr=devicePixelRatio||1;
      const w=Math.round(box.width*dpr),h=Math.round(box.height*dpr);if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
      const k=Math.min(rect.width/vb.width,rect.height/vb.height),ox=rect.left-box.left+(rect.width-vb.width*k)/2,oy=rect.top-box.top+(rect.height-vb.height*k)/2;
      return {k:k*dpr,x:v=>(ox+(v-vb.x)*k)*dpr,y:v=>(oy+(v-vb.y)*k)*dpr};
    }
    function frame(now){
      running=0;
      const canvas=options.canvas;
      if(!canvas||!cells.length||document.hidden||!svg.isConnected||!svg.closest('.tab.active'))return;
      if(now-lastFrame<33){running=requestAnimationFrame(frame);return}
      lastFrame=now;
      const g=canvas.getContext('2d'),m=mapping(canvas),sampler=options.sample,playing=model.playing,cache=new Map();
      g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,canvas.width,canvas.height);
      g.textAlign='center';g.textBaseline='middle';
      const glow=[];let font=0;
      for(const c of cells){
        if(c.size!==font){font=c.size;g.font=`${(font*m.k).toFixed(1)}px Menlo,monospace`}
        let band=null,e=0,hi=0;
        if(playing&&c.d>=0&&sampler){
          const delay=Math.round(c.d/SPEED*20)/20;let s=cache.get(delay);
          if(s===undefined){s=sampler(delay);cache.set(delay,s)}
          if(s){
            // Like real rooms: highs fade within a few feet, bass carries to the far wall.
            const v={bass:Math.pow(s.bass/(1+c.d*.04),1.5),mids:Math.pow(s.mids/(1+c.d*.13),1.5)*1.7,highs:Math.pow(s.highs/(1+c.d*.38),1.5)*2.6};
            band=v.bass>=v.mids&&v.bass>=v.highs?'bass':v.mids>=v.highs?'mids':'highs';e=Math.min(1,v[band]*1.6);hi=Math.min(1,v.highs);
          }
        }
        const x=m.x(c.x),y=m.y(c.y);
        if(!band||e<.08){
          // The resting floor: a sparse scatter of dots, so the room still reads as a surface.
          if(c.seed<.22){g.fillStyle=c.d>=0?'#2c2c2c':'#1e1e1e';g.fillText(c.seed<.11?'.':'`',x,y)}
          continue;
        }
        const pick=list=>list[Math.floor(c.seed*list.length)];
        const ch=e<.22?pick(QUIET):e<.4?pick(SOFT):e<.6?pick(BUILD):c.dir;   // crests become strokes along the ring
        const [R,G,B]=TINT[band],alpha=band==='bass'?.18+.82*Math.pow(e,1.4):.4+.6*e;
        g.fillStyle=`rgba(${R},${G},${B},${alpha})`;g.fillText(ch,x,y);
        if(e>.7&&c.seed<.35)glow.push([x,y,c.size*m.k,R,G,B,e]);
        // Highs: tiny flecks near the speaker, whatever carries the cell.
        if(band!=='highs'&&hi>.25&&c.seed>1-hi*.45){g.fillStyle=`rgba(${HIGHS[0]},${HIGHS[1]},${HIGHS[2]},${.45+.5*hi})`;g.fillText(pick(FLECKS),x+c.size*m.k*.4,y-c.size*m.k*.4)}
      }
      // Glow pass: light adds up where rings overlap.
      g.globalCompositeOperation='lighter';
      for(const [x,y,size,R,G,B,e] of glow){const r=size*(1.4+e);const grad=g.createRadialGradient(x,y,0,x,y,r);grad.addColorStop(0,`rgba(${R},${G},${B},${.1*e})`);grad.addColorStop(1,`rgba(${R},${G},${B},0)`);g.fillStyle=grad;g.fillRect(x-r,y-r,r*2,r*2)}
      // Each playing speaker breathes with the bass it is sending out right now.
      const now0=playing&&sampler?sampler(0):null;
      if(now0)for(const s of sources){
        const x=m.x(s.f[0]),y=m.y(s.f[1]),r=(18+40*now0.bass)*m.k,grad=g.createRadialGradient(x,y,0,x,y,r);
        grad.addColorStop(0,`rgba(${BASS[0]},${BASS[1]},${BASS[2]},${.05+.16*now0.bass})`);grad.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=grad;g.fillRect(x-r,y-r,r*2,r*2);
      }
      g.globalCompositeOperation='source-over';
      running=requestAnimationFrame(frame);
    }
    function start(){if(!running&&mode==='waves'&&cells.length){lastFrame=0;running=requestAnimationFrame(frame)}}
    function stop(){if(running){cancelAnimationFrame(running);running=0}}
    document.addEventListener('visibilitychange',start);
    if(mode==='waves')addEventListener('resize',start);

    if(mode==='pick')svg.addEventListener('click',e=>{
      const target=e.target.closest&&e.target.closest('[data-place]');if(!target||!svg.contains(target))return;
      if(target.classList.contains('target')&&target.dataset.index!==undefined)handlers.speaker&&handlers.speaker(target.dataset.place,+target.dataset.index);
      else handlers.room&&handlers.room(target.dataset.place);
    });
    function update(next){const s=JSON.stringify(next);if(s===signature){start();return}signature=s;model=next;draw()}
    return {setHome,update,start,get ready(){return !!home}};
  }
  return {create};
})();

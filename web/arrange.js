'use strict';
// Arrange mode: drag furniture, speakers and the tree around your home, then save it.
//   Arrange.create({view,panel,getPlan,save,onchange}) -> {start(),stop(),cancel(),active,dirty}
// stop() drops unsaved changes; cancel() asks first. onchange(active) runs on start and stop. save() must throw if it fails.
// Works on a copy of the plan. Units are feet; `at` is a centre, except for boxes, where it is the back-left corner.
const Arrange=(()=>{
  const STEP=.25,GAP=.05,DEPTH=50,TILT=68;
  const copy=v=>JSON.parse(JSON.stringify(v)),cents=v=>Math.round(v*100)/100;
  // Inside the outline, and not on the line itself.
  function within(x,y,poly){
    let hit=false;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++){
      const [ax,ay]=poly[j],[bx,by]=poly[i],dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/((dx*dx+dy*dy)||1)));
      if(Math.hypot(ax+dx*t-x,ay+dy*t-y)<GAP)return false;
      if((ay>y)!==(by>y)&&x<dx*(y-ay)/dy+ax)hit=!hit;
    }
    return hit;
  }
  function bounds(poly){const xs=poly.map(p=>p[0]),ys=poly.map(p=>p[1]);return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]}
  const middle=poly=>{const [x0,y0,x1,y1]=bounds(poly);return [(x0+x1)/2,(y0+y1)/2]};
  const area=poly=>Math.abs(poly.reduce((sum,[x,y],i)=>{const [u,v]=poly[(i+1)%poly.length];return sum+x*v-u*y},0))/2;
  // The quarter-foot spot closest to x,y whose centre (the spot plus `half`) is in one of these rooms.
  function nearest(rooms,x,y,half=[0,0],fits=()=>true){
    const near=v=>Math.round(v/STEP)*STEP,sx=near(x),sy=near(y),here=rooms.find(r=>within(sx+half[0],sy+half[1],r.poly)&&fits(sx,sy,r));
    if(here)return {x:sx,y:sy,room:here};   // the usual case: already over a room
    let best=null,far=Infinity;
    for(const room of rooms){
      const [x0,y0,x1,y1]=bounds(room.poly),step=Math.max(1,Math.ceil(Math.max(x1-x0,y1-y0)/STEP/160))*STEP,up=v=>Math.ceil(v/step)*step;   // coarser in halls
      for(let px=up(x0-half[0]);px+half[0]<=x1;px+=step)for(let py=up(y0-half[1]);py+half[1]<=y1;py+=step){
        const d=Math.hypot(px-x,py-y);
        if(d<far&&within(px+half[0],py+half[1],room.poly)&&fits(px,py,room)){far=d;best={x:px,y:py,room}}
      }
    }
    return best;
  }
  function el(tag,className,text,onclick){const e=document.createElement(tag);if(className)e.className=className;if(text)e.textContent=text;if(onclick)e.onclick=onclick;return e}
  const button=(className,text,onclick)=>{const b=el('button',className,text,onclick);b.type='button';return b};

  function create({view,panel,getPlan,save,onchange}){
    let active=false,plan=null,first=null,base='',camera=null,rooms=[],undo=[],selected=null,drag=null,busy=false,asked=false,ui=null,options='';
    const lists={furniture:'furniture',box:'boxes',speaker:'speakers'};
    const item=(ref=selected)=>ref&&plan[lists[ref.type]][ref.index];
    const snapshot=()=>JSON.stringify([plan.furniture,plan.boxes,plan.speakers]),dirty=()=>active&&snapshot()!==base;
    const half=(ref=selected)=>ref.type==='box'?item(ref).size.map(v=>v/2):[0,0];
    const centre=ref=>{const at=item(ref).at,h=half(ref);return [at[0]+h[0],at[1]+h[1]]};
    const roomOf=ref=>{const [x,y]=centre(ref);return ref.type==='speaker'?plan.rooms.find(r=>r.id===item(ref).place):plan.rooms.find(r=>within(x,y,r.poly))};

    // ---- where things may stand
    // A speaker stays in its own room: `place` decides what it plays, and which side of a pair it is.
    const allowed=ref=>ref.type==='speaker'?plan.rooms.filter(r=>r.id===item(ref).place):rooms;
    function put(ref,x,y){const it=item(ref);it.at=[x,y,...it.at.slice(2)]}
    function footprint(ref){
      const it=item(ref),[x,y]=centre(ref),[w,d]=it.size||Home.CATALOGUE[it.kind]?.size||[1,1],a=(it.turn||0)*Math.PI/180,c=Math.abs(Math.cos(a)),s=Math.abs(Math.sin(a));
      return {x,y,w:w*c+d*s,d:w*s+d*c,rug:it.kind==='rug'};
    }
    // Not on show: walls drawn as boxes, and the tree while Christmas is switched off.
    const festive=()=>typeof Season==='undefined'||Season.on,unseen=ref=>ref.type==='box'?item(ref).tone==='wall':item(ref).kind==='tree'&&!festive();
    const refs=()=>Object.entries(lists).flatMap(([type,list])=>plan[list].map((_,index)=>({type,index})));

    // ---- edits: each one can be undone; a held key counts as one
    function change(edit,tag='',merge=false){
      const was=snapshot(),before=selected;edit();if(snapshot()===was)return redraw();
      remember(was,before,tag,merge);redraw();
    }
    function remember(was,before,tag='',merge=false){
      asked=false;if(merge&&tag&&undo.at(-1)?.tag===tag)return;
      undo.push({was,selected:before,tag});if(undo.length>DEPTH)undo.shift();
    }
    function restore(was){[plan.furniture,plan.boxes,plan.speakers]=JSON.parse(was)}
    function goBack(){const last=undo.pop();if(!last)return;restore(last.was);selected=last.selected;asked=false;redraw()}
    function select(ref){selected=ref&&item(ref)?{type:ref.type,index:ref.index}:null;asked=false;view.select(selected);refresh()}
    function nudge(dx,dy,e){
      if(!selected)return;
      const [x,y]=item().at,h=half(),list=allowed(selected),into=(px,py)=>list.find(r=>within(px+h[0],py+h[1],r.poly)),tidy=v=>Math.round(v*1000)/1000;
      change(()=>{
        // One step; a longer one only to get across the line between two rooms.
        for(const n of [1,2,3]){const px=tidy(x+dx*STEP*n),py=tidy(y+dy*STEP*n),room=into(px,py);if(room)return put(selected,px,py,room)}
        if(!into(x,y)){const spot=nearest(list,x,y,h);if(spot)put(selected,spot.x,spot.y,spot.room)}
      },[selected.type,selected.index,dx,dy].join(),e.repeat);
    }
    function rotate(){
      if(!selected)return;
      const it=item();
      if(selected.type==='furniture')return change(()=>{it.turn=((it.turn||0)+90)%360});
      const [w,d,...rest]=it.size||[1,1];if(w===d)return notice('This one looks the same from every side.');
      if(selected.type==='box'){
        // Old boxes have no angle: swap width and depth about the centre, unless that pushes a corner through a wall.
        const [x,y]=centre(selected),corners=(a,b)=>[[-1,-1],[1,-1],[1,1],[-1,1]].every(([i,j])=>rooms.some(r=>within(x+i*(a/2-GAP*2),y+j*(b/2-GAP*2),r.poly)));
        if(corners(w,d)&&!corners(d,w))return notice('There is no space to turn this here. Move it away from the wall first.');
        return change(()=>{it.at=[x-d/2,y-w/2];it.size=[d,w]});
      }
      change(()=>{it.size=[d,w,...rest]});
    }
    // Wider, deeper, smaller: half a foot at a time.
    const sizeable=()=>selected&&selected.type!=='speaker'&&item().kind!=='tree';
    function resize(axis,by){
      if(!sizeable())return;
      const it=item(),size=(it.size||Home.CATALOGUE[it.kind].size).slice(),was=centre(selected);size[axis]=Math.max(.5,Math.min(30,Math.round((size[axis]+by)*100)/100));
      change(()=>{it.size=size;if(selected.type==='box')it.at=[was[0]-size[0]/2,was[1]-size[1]/2]},['size',selected.index,axis].join(),true);
    }
    function remove(){
      if(!selected)return;
      if(selected.type==='speaker')return notice('Speakers can move but not be removed: each one stands for a real speaker in your home.');
      change(()=>{plan[lists[selected.type]].splice(selected.index,1);selected=null});
    }
    function add(kind){
      if(kind==='tree'&&!festive())return notice('Christmas is switched off, so a tree would not show. Switch it on first.');
      const tree=kind==='tree'?plan.furniture.findIndex(f=>f.kind==='tree'):-1;
      if(tree>=0){select({type:'furniture',index:tree});return notice('Your tree is already up. Drag it where you like.')}
      const room=rooms.find(r=>r.id===view.main)||rooms.reduce((a,b)=>area(b.poly)>area(a.poly)?b:a),[x,y]=middle(room.poly),[w,d]=Home.CATALOGUE[kind].size;
      const others=refs().filter(ref=>!unseen(ref)||ref.type==='box').map(footprint).filter(o=>o.rug===(kind==='rug'));   // rugs lie under everything else
      const free=(px,py)=>[[-1,-1],[1,-1],[1,1],[-1,1]].every(([i,j])=>within(px+i*w/2,py+j*d/2,room.poly))&&!others.some(o=>Math.abs(o.x-px)<(o.w+w)/2-.01&&Math.abs(o.y-py)<(o.d+d)/2-.01);
      const spot=nearest([room],x,y,[0,0],free)||nearest([room],x,y);if(!spot)return notice('There is no space for that.',true);
      change(()=>{plan.furniture.push({kind,at:[spot.x,spot.y],turn:0});selected={type:'furniture',index:plan.furniture.length-1}});
    }

    // ---- dragging in the 3D view
    const grab={
      start(e){
        if(!active||busy||drag||e.button)return false;
        const ref=view.pick(e.clientX,e.clientY);if(!ref||!item(ref))return false;
        document.activeElement?.blur?.();const before=selected;select(ref);
        drag={from:view.floorAt(e.clientX,e.clientY),at:item().at,was:snapshot(),before,x:e.clientX,y:e.clientY,moved:false};return true;
      },
      move(e){
        if(!drag||!drag.from)return;
        if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)return;   // a click, not a drag
        const floor=view.floorAt(e.clientX,e.clientY);if(!floor)return;
        drag.moved=true;
        const spot=nearest(allowed(selected),drag.at[0]+floor[0]-drag.from[0],drag.at[1]+floor[1]-drag.from[1],half()),[x,y]=item().at;
        if(spot&&(spot.x!==x||spot.y!==y)){put(selected,spot.x,spot.y,spot.room);redraw()}
      },
      end(e){if(e?.type==='pointercancel')return letGo();const d=drag;drag=null;if(d&&snapshot()!==d.was){remember(d.was,d.before);redraw()}}
    };
    function letGo(){const d=drag;drag=null;if(d&&snapshot()!==d.was){restore(d.was);redraw()}}   // put it back where it was

    // ---- keyboard. Caught before app.js sees it: there, space, arrows and digits control the music.
    function keys(e){
      if(!panel.getClientRects().length)return;   // another tab is showing
      const key=e.key.length===1?e.key.toLowerCase():e.key,typing=/INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
      if(typing&&e.target!==ui.picker)return;
      if(e.metaKey||e.ctrlKey||e.altKey){
        if(key==='z'&&!e.altKey&&!e.shiftKey){e.preventDefault();e.stopImmediatePropagation();if(!drag&&!busy)goBack()}
        return;
      }
      if(typing&&key!=='Escape')return;
      e.stopImmediatePropagation();
      const once=run=>()=>{if(!e.repeat)run()};
      const actions={r:once(rotate),Backspace:once(remove),Delete:once(remove),Escape:once(()=>selected?select(null):cancel()),
        ArrowLeft:()=>nudge(-1,0,e),ArrowRight:()=>nudge(1,0,e),ArrowUp:()=>nudge(0,-1,e),ArrowDown:()=>nudge(0,1,e)};
      if(actions[key]){e.preventDefault();if(drag){if(key==='Escape')letGo()}else if(!busy)actions[key]()}
      else if(key===' '&&!e.target.closest?.('button,summary,a'))e.preventDefault();
    }

    // ---- the panel
    function names(){
      const seen={};
      return refs().filter(ref=>!unseen(ref)).map(ref=>{
        const it=item(ref),kind=ref.type==='furniture'?Home.CATALOGUE[it.kind]?.name||it.kind:ref.type==='box'?'Block':'Speaker'+(it.label?` (${it.label})`:''),name=kind+' · '+(roomOf(ref)?.name||'outside');
        seen[name]=(seen[name]||0)+1;return [ref.type+':'+ref.index,seen[name]>1?`${name} (${seen[name]})`:name];
      });
    }
    function build(){
      const adds=el('div','arrange-add'),line=el('div','arrange-item'),actions=el('div','arrange-actions'),picker=el('select','arrange-picker');
      adds.setAttribute('role','group');adds.setAttribute('aria-label','Add to your home');
      for(const [kind,{name}] of Object.entries(Home.CATALOGUE)){const b=button('chip',name,()=>{if(!drag&&!busy)add(kind)});b.setAttribute('aria-label','Add '+name);adds.append(b)}
      picker.setAttribute('aria-label','Selected item');picker.onchange=()=>{const [type,index]=picker.value.split(':');select(type?{type,index:+index}:null)};
      ui={adds,picker,rotate:button('secondary','Rotate',rotate),remove:button('secondary','Remove',remove),undo:button('text-button','Undo',goBack),cancel:button('secondary','Cancel',cancel),save:button('primary','Save',store)};
      ui.rotate.setAttribute('aria-label','Rotate the selected item');ui.remove.setAttribute('aria-label','Remove the selected item');
      line.append(picker,ui.rotate,ui.remove);
      const sizes=el('div','arrange-sizes');ui.sizes=['Width','Depth'].map((label,axis)=>{
        const group=el('span','arrange-size'),less=button('secondary','−',()=>resize(axis,-.5)),more=button('secondary','+',()=>resize(axis,.5)),value=el('output','','');
        less.setAttribute('aria-label',label+' smaller');more.setAttribute('aria-label',label+' larger');group.append(el('span','subtle',label),less,value,more);sizes.append(group);return {less,more,value}});
actions.append(ui.undo,ui.cancel,ui.save);options='';
      panel.replaceChildren(adds,line,sizes,el('p','subtle arrange-hint','Drag things to move them. R rotates, arrows nudge, Delete removes, ⌘Z undoes.'),actions);panel.hidden=false;
    }
    function refresh(){
      const list=[['','Nothing selected'],...names()],signature=JSON.stringify(list),focus=document.activeElement;
      if(signature!==options){options=signature;ui.picker.replaceChildren(...list.map(([value,text])=>{const o=el('option','',text);o.value=value;return o}))}
      ui.picker.value=selected?selected.type+':'+selected.index:'';
      for(const b of ui.adds.children)b.disabled=busy;
      ui.picker.disabled=ui.cancel.disabled=ui.save.disabled=busy;ui.rotate.disabled=ui.remove.disabled=busy||!selected;ui.undo.disabled=busy||!undo.length;
      const now=sizeable()?item().size||Home.CATALOGUE[item().kind]?.size:null;ui.sizes.forEach(({less,more,value},axis)=>{less.disabled=more.disabled=busy||!now;value.textContent=now?cents(now[axis])+' ft':'—'});
      ui.save.textContent=busy?'Saving…':'Save';ui.cancel.textContent=asked?'Discard changes?':'Cancel';
      if(!busy&&(focus===ui.remove||focus===ui.rotate||focus===ui.undo)&&focus.disabled)(ui.undo.disabled?ui.picker:ui.undo).focus();   // keep the keyboard's place
    }
    function redraw(){view.setHome(plan,{keepView:true});view.select(selected);refresh()}

    // ---- start, save, leave
    function clean(){
      const {automatic,error,...rest}=copy(plan);
      for(const list of Object.values(lists))for(const it of rest[list])it.at=it.at.map(cents);
      return rest;   // the first view stays as it was; Map settings has its own button for that
    }
    async function store(){
      if(!active||busy||drag)return;
      const mine=plan;busy=true;asked=false;refresh();
      try{
        if(await save(clean(),'Your home is saved.')===false)throw new Error('Your home could not be saved. Your changes are still here.');
        if(active&&plan===mine){base=snapshot();stop()}
      }catch(e){if(active&&plan===mine){busy=false;refresh();notice(e.message,true)}}
    }
    function cancel(){
      if(!active||busy||drag)return;
      if(dirty()&&!asked){asked=true;refresh();return notice('Your changes are not saved. Cancel again to discard them.')}
      stop();
    }
    function start(){
      if(active)return;
      const now=getPlan();if(!now?.rooms?.length)return notice('Your rooms are not ready yet.',true);
      if(now.error)notice('Your blueprint has a mistake, so this is the starter layout. Saving replaces your blueprint.',true);
      plan=copy(now);for(const list of Object.values(lists))plan[list]=plan[list]||[];
      if(festive()&&view.tree&&!plan.furniture.some(f=>f.kind==='tree'))plan.furniture.push({kind:'tree',at:view.tree.map(cents),turn:0});   // the tree that placed itself can be moved too
      first=copy(plan);base=snapshot();undo=[];selected=drag=null;busy=asked=false;active=true;
      rooms=plan.rooms;
      camera=view.angle();build();redraw();document.addEventListener('keydown',keys,true);
      view.grab=grab;view.grid(true);view.select(null);view.look({turn:camera.turn,tilt:TILT},.8);onchange?.(active);
    }
    function stop(){
      if(!active)return;
      const changed=drag||dirty();active=busy=false;drag=selected=null;undo=[];
      document.removeEventListener('keydown',keys,true);panel.replaceChildren();panel.hidden=true;
      view.grab=null;view.grid(false);view.select(null);if(changed)view.setHome(getPlan(),{keepView:true});
      view.look(camera,.8);onchange?.(active);
    }
    return {start,stop,cancel,get active(){return active},get dirty(){return dirty()}};
  }
  return {create};
})();

'use strict';
// Deterministic tests for pinch-to-zoom on the 3D Playroom view (web/home.js).
// No browser or DOM library: a small fake canvas and a hand-stepped animation clock.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const source=fs.readFileSync(path.join(__dirname,'..','web','home.js'),'utf8');
const near=(a,b,epsilon=1e-4)=>assert.ok(Math.abs(a-b)<=epsilon,`${a} vs ${b}`);
const PLAN={
  wall:3.2,
  rooms:[
    {id:'living',name:'Living',poly:[[0,0],[12,0],[12,9],[0,9]]},
    {id:'kitchen',name:'Kitchen',poly:[[12,0],[20,0],[20,9],[12,9]]}
  ],
  furniture:[],boxes:[],flats:[],walls:[],
  speakers:[{place:'living',at:[6,4.5,1],size:[.6,.6,.7]}]
};

function makeHome(options={}){
  let now=1000,raf=null,rafId=1;
  const calm={matches:!!options.reduced};
  const handlers={room:0,speaker:0};
  const calls={rooms:0,speakers:0,renders:0};
  function makeNode(tag){
    const node={tag,style:{},children:[],_l:{},_html:'',className:'',
      addEventListener(type,fn){(this._l[type]||(this._l[type]=[])).push(fn)},
      append(...kids){this.children.push(...kids)},
      setPointerCapture(){},releasePointerCapture(){}};
    Object.defineProperty(node,'innerHTML',{get(){return this._html},set(v){this._html=v;this.children=[]}});
    return node;
  }
  const element=makeNode('div');
  element.hidden=false;element.isConnected=true;
  element.clientWidth=options.width||900;element.clientHeight=options.height||600;
  element.getBoundingClientRect=()=>({left:0,top:0,width:element.clientWidth,height:element.clientHeight});
  let canvas=null;
  const document={hidden:false,addEventListener(){},
    createElement(tag){
      if(tag==='canvas'){canvas=makeNode('canvas');canvas.width=0;canvas.height=0;canvas.title='';return canvas}
      return makeNode(tag);
    }};
  const Stage={
    KIND:{plain:0,wall:1,glass:2,screen:3,lamp:4,speaker:5,lit:6,rug:7,ember:8,tree:9,present:10},
    TYPE:{floor:0,leaf:1,flame:2},
    G:()=>0,HISTORY:8,SPAN:10,ROOMS:4,SOURCES:4,LAMPS:4,
    create(){return {upload(){},plan(){},render(){calls.renders++}}}
  };
  const requestAnimationFrame=cb=>{raf={id:rafId++,cb};return raf.id};
  function frame(dt=60){
    if(!raf)return false;
    const job=raf;raf=null;now+=dt;job.cb(now);return true;
  }
  function frames(n=3,dt=60){for(let i=0;i<n;i++)if(!frame(dt))break}
  let resizeCb=null;
  const context={
    document,Stage,matchMedia:()=>calm,localStorage:{getItem:()=>null,setItem(){}},
    ResizeObserver:class{constructor(cb){resizeCb=cb}observe(){}},requestAnimationFrame,performance:{now:()=>now},
    devicePixelRatio:1,console
  };
  vm.runInContext(source+'\n;globalThis.Home=Home;',vm.createContext(context));
  const view=context.Home.create(element,{sample:()=>null,handlers:{
    room(){handlers.room++;calls.rooms++},
    speaker(){handlers.speaker++;calls.speakers++}
  }});
  view.update({places:{living:{name:'Living',on:false},kitchen:{name:'Kitchen',on:false}},playing:false});
  view.setHome(PLAN);
  frames(options.startFrames??3);
  function fire(type,event={}){
    const e={type,button:0,pointerType:'touch',shiftKey:false,ctrlKey:false,deltaY:0,preventDefault(){},...event};
    for(const fn of (canvas._l[type]||[]))fn(e);
  }
  return {
    view,element,canvas,handlers,calls,calm,frame,frames,fire,
    resize(w,h){element.clientWidth=w;element.clientHeight=h;resizeCb?.();frames(2)},
    down:(id,x,y,o={})=>fire('pointerdown',{pointerId:id,clientX:x,clientY:y,...o}),
    move:(id,x,y,o={})=>fire('pointermove',{pointerId:id,clientX:x,clientY:y,...o}),
    up:(id,x,y,o={})=>fire('pointerup',{pointerId:id,clientX:x,clientY:y,...o}),
    cancel:(id,x,y,o={})=>fire('pointercancel',{pointerId:id,clientX:x,clientY:y,...o})
  };
}
function roomPoint(view,element){
  for(let gy=1;gy<10;gy++)for(let gx=1;gx<10;gx++){
    const x=element.clientWidth*gx/10,y=element.clientHeight*gy/10,f=view.floorAt(x,y);
    if(f&&view.roomAt(f[0],f[1]))return [x,y,view.roomAt(f[0],f[1])];
  }
  throw Error('no room point');
}
function twoFinger(h,id1,id2,a,b){
  h.down(id1,a[0],a[1]);h.down(id2,b[0],b[1]);
}
function lift(h,id1,a,id2,b){
  h.up(id1,a[0],a[1]);h.up(id2,b[0],b[1]);
}

// Single-finger orbit and click still behave as before.
{
  const h=makeHome(),v=h.view,yaw=v.eyeNow.yaw;
  h.down(1,300,300);h.move(1,340,300);h.move(1,380,300);h.up(1,380,300);h.frames(1);
  assert.notEqual(v.eyeNow.yaw,yaw);assert.equal(v.zoomNow,1);
  const [x,y]=roomPoint(v,h.element);
  h.down(2,x,y);h.up(2,x,y);
  assert.equal(h.handlers.room,1);
}

// Two-finger pinch zooms about the midpoint, and keeps that floor point fixed.
{
  const h=makeHome(),v=h.view,mid=[450,320],anchor=v.floorAt(mid[0],mid[1]);
  assert.ok(anchor);
  twoFinger(h,1,2,[mid[0]-60,mid[1]],[mid[0]+60,mid[1]]);
  h.move(1,mid[0]-120,mid[1]);h.move(2,mid[0]+120,mid[1]);
  h.frames(3);
  assert.ok(v.zoomNow>1.9,`zoom ${v.zoomNow}`);
  const back=v.floorAt(mid[0],mid[1]);
  near(back[0],anchor[0]);near(back[1],anchor[1]);
  lift(h,1,[mid[0]-120,mid[1]],2,[mid[0]+120,mid[1]]);
  h.frames(2);
  assert.equal(h.handlers.room,0,'pinch end must not click');
  assert.equal(h.handlers.speaker,0,'pinch end must not click');
}

// A focal point off centre anchors just the same; zooming in then out returns to the anchor.
{
  const h=makeHome(),v=h.view,mid=[620,410],anchor=v.floorAt(mid[0],mid[1]);
  assert.ok(anchor);
  twoFinger(h,1,2,[mid[0]-50,mid[1]],[mid[0]+50,mid[1]]);
  h.move(1,mid[0]-90,mid[1]-20);h.move(2,mid[0]+90,mid[1]+20);
  h.frames(2);
  assert.ok(v.zoomNow>1.5);
  let back=v.floorAt(mid[0],mid[1]);near(back[0],anchor[0],1e-3);near(back[1],anchor[1],1e-3);
  h.move(1,mid[0]-25,mid[1]-5);h.move(2,mid[0]+25,mid[1]+5);
  h.frames(2);
  assert.ok(v.zoomNow<1);
  back=v.floorAt(mid[0],mid[1]);near(back[0],anchor[0],1e-3);near(back[1],anchor[1],1e-3);
  lift(h,1,[mid[0]-25,mid[1]-5],2,[mid[0]+25,mid[1]+5]);
}

// Moving both fingers pans the map with them, at the same zoom.
{
  const h=makeHome(),v=h.view,mid=[450,320],anchor=v.floorAt(mid[0],mid[1]);
  twoFinger(h,1,2,[mid[0]-50,mid[1]],[mid[0]+50,mid[1]]);
  const next=[mid[0]+70,mid[1]+35];
  h.move(1,next[0]-50,next[1]);h.move(2,next[0]+50,next[1]);
  h.frames(2);
  near(v.zoomNow,1,1e-9);
  const back=v.floorAt(next[0],next[1]);
  near(back[0],anchor[0],1e-3);near(back[1],anchor[1],1e-3);
  lift(h,1,[next[0]-50,next[1]],2,[next[0]+50,next[1]]);
}

// Sensible bounds on zoom and pan.
{
  const h=makeHome(),v=h.view,mid=[450,320];
  twoFinger(h,1,2,[mid[0]-50,mid[1]],[mid[0]+50,mid[1]]);
  h.move(1,mid[0]-900,mid[1]);h.move(2,mid[0]+900,mid[1]);
  h.frames(2);
  assert.equal(v.zoomNow,4,'zoom clamps at 4');
  h.move(1,mid[0]-5,mid[1]);h.move(2,mid[0]+5,mid[1]);
  h.frames(2);
  assert.equal(v.zoomNow,.55,'zoom clamps at .55');
  lift(h,1,[mid[0]-5,mid[1]],2,[mid[0]+5,mid[1]]);

  // Pan is bounded to the same area as shift-drag.
  v.pan(10000,10000);const far=Math.max(Math.abs(v.panNow[0]),Math.abs(v.panNow[1]));
  assert.ok(far>0);
  v.reset();h.frames(30,100);
  const corner=[60,60],anchor=v.floorAt(corner[0],corner[1]);
  assert.ok(anchor);
  twoFinger(h,3,4,[corner[0]-20,corner[1]],[corner[0]+20,corner[1]]);
  h.move(3,corner[0]-100,corner[1]-100);h.move(4,corner[0]+100,corner[1]+100);
  h.frames(2);
  assert.ok(v.zoomNow>1);
  assert.ok(Math.abs(v.panNow[0])<=far+1e-9&&Math.abs(v.panNow[1])<=far+1e-9,'pan stays bounded');
  assert.ok(Number.isFinite(v.panNow[0])&&Number.isFinite(v.panNow[1]));
  lift(h,3,[corner[0]-100,corner[1]-100],4,[corner[0]+100,corner[1]+100]);
}

// Pointer cancellation ends the whole gesture: no drift, no click, and the view recovers.
{
  const h=makeHome(),v=h.view,[px,py]=roomPoint(v,h.element);
  h.down(1,px,py);h.down(2,px+40,py);
  h.move(1,px-40,py);h.move(2,px+80,py);
  h.frames(2);
  const zoom=v.zoomNow,yaw=v.eyeNow.yaw,pan=v.panNow.slice();
  assert.ok(zoom>1);
  h.cancel(2,px+80,py);
  h.move(1,px-200,py+120);h.up(1,px-200,py+120);
  h.frames(2);
  assert.equal(v.zoomNow,zoom);assert.equal(v.eyeNow.yaw,yaw);
  assert.deepEqual(v.panNow.slice(),pan);
  assert.equal(h.handlers.room,0);
  // A fresh tap still works.
  h.down(3,px,py);h.up(3,px,py);
  assert.equal(h.handlers.room,1);
}
{
  // Cancelling a single-finger drag does not click either.
  const h=makeHome(),v=h.view,[px,py]=roomPoint(v,h.element);
  h.down(1,px,py);h.move(1,px+30,py);h.cancel(1,px+30,py);
  assert.equal(h.handlers.room,0);
  h.down(2,px,py);h.up(2,px,py);
  assert.equal(h.handlers.room,1);
}

// A third finger is ignored; lifting one pinch finger suppresses the rest until all lift.
{
  const h=makeHome(),v=h.view,mid=[450,320];
  twoFinger(h,1,2,[mid[0]-50,mid[1]],[mid[0]+50,mid[1]]);
  h.down(3,mid[0],mid[1]+150);
  h.move(3,mid[0]+150,mid[1]+150);
  h.frames(2);
  near(v.zoomNow,1,1e-9);
  h.move(1,mid[0]-100,mid[1]);h.move(2,mid[0]+100,mid[1]);
  h.frames(2);
  assert.ok(v.zoomNow>1.5);
  const zoom=v.zoomNow,yaw=v.eyeNow.yaw;
  h.up(3,mid[0]+150,mid[1]+150);
  assert.equal(h.handlers.room,0);
  h.up(2,mid[0]+100,mid[1]);
  h.frames(2);
  h.move(1,mid[0]+300,mid[1]+200);h.up(1,mid[0]+300,mid[1]+200);
  assert.equal(h.handlers.room,0);
  assert.equal(v.zoomNow,zoom);
  assert.equal(v.eyeNow.yaw,yaw);
}

// Arranging: a second finger cancels a furniture grab (putting it back) and pinches instead.
{
  const h=makeHome(),v=h.view,mid=[450,320];
  let moves=0,ends=[],starts=0;
  v.grab={start(){starts++;return {}},move(){moves++},end(e){ends.push(e.type)}};
  h.down(1,mid[0]-30,mid[1]);assert.equal(starts,1);
  h.move(1,mid[0]-20,mid[1]);assert.equal(moves,1);
  h.down(2,mid[0]+30,mid[1]);
  assert.deepEqual(ends,['pointercancel']);
  h.move(1,mid[0]-120,mid[1]);h.move(2,mid[0]+120,mid[1]);
  h.frames(2);
  assert.ok(v.zoomNow>1.5);
  assert.equal(moves,1,'no furniture drag while pinching');
  h.up(1,mid[0]-120,mid[1]);h.up(2,mid[0]+120,mid[1]);
  assert.deepEqual(ends,['pointercancel']);
  // Single-finger arrange drags still commit on pointerup.
  h.down(3,mid[0],mid[1]);h.move(3,mid[0]+10,mid[1]);h.up(3,mid[0]+10,mid[1]);
  assert.deepEqual(ends,['pointercancel','pointerup']);
}

// Resize and orientation changes mid-pinch keep the anchor and update the canvas.
{
  const h=makeHome(),v=h.view,mid=[450,320],anchor=v.floorAt(mid[0],mid[1]);
  twoFinger(h,1,2,[mid[0]-50,mid[1]],[mid[0]+50,mid[1]]);
  h.move(1,mid[0]-100,mid[1]);h.move(2,mid[0]+100,mid[1]);
  h.frames(2);
  const zoom=v.zoomNow;
  h.resize(400,800);
  assert.equal(h.canvas.width,400);assert.equal(h.canvas.height,800);
  const rotated=[200,400];
  h.move(1,rotated[0]-100,rotated[1]);h.move(2,rotated[0]+100,rotated[1]);
  h.frames(2);
  near(v.zoomNow,zoom,1e-9);
  let back=v.floorAt(rotated[0],rotated[1]);
  near(back[0],anchor[0],1e-2);near(back[1],anchor[1],1e-2);
  h.resize(700,500);
  const landscape=[350,250];
  h.move(1,landscape[0]-100,landscape[1]);h.move(2,landscape[0]+100,landscape[1]);
  h.frames(2);
  back=v.floorAt(landscape[0],landscape[1]);
  near(back[0],anchor[0],1e-2);near(back[1],anchor[1],1e-2);
  lift(h,1,[landscape[0]-100,landscape[1]],2,[landscape[0]+100,landscape[1]]);
}

// Reduced motion snaps camera transitions; normal motion animates them; pinch cancels a glide.
{
  const calm=makeHome({reduced:true}),cv=calm.view;
  cv.setMode('waves');cv.zoom(2);calm.frames(1,16);assert.equal(cv.zoomNow,2);
  calm.fire('dblclick');calm.frames(1,16);
  assert.equal(cv.zoomNow,1,'reduced motion resets at once');
  calm.frames(2,500);
  // Pinch still works, and still anchors, under reduced motion.
  const mid=[450,300],anchor=cv.floorAt(mid[0],mid[1]);
  twoFinger(calm,1,2,[400,300],[500,300]);
  calm.move(1,350,300);calm.move(2,550,300);calm.frames(1,500);
  assert.ok(cv.zoomNow>1.5);
  const back=cv.floorAt(mid[0],mid[1]);
  near(back[0],anchor[0],1e-3);near(back[1],anchor[1],1e-3);
  lift(calm,1,[350,300],2,[550,300]);
}
{
  const h=makeHome(),v=h.view;
  v.setMode('waves');v.zoom(2);h.frames(1,16);
  assert.equal(v.zoomNow,2);
  h.fire('dblclick');
  h.frames(2,60);
  assert.ok(v.zoomNow<2&&v.zoomNow>1.9,'transition eases from the current zoom');
  h.frames(2);
  assert.ok(v.zoomNow<2&&v.zoomNow>1,'zoom eases back');
  // Pinch during the transition takes over and cancels the glide.
  twoFinger(h,1,2,[400,300],[500,300]);
  h.move(1,350,300);h.move(2,550,300);h.frames(1);
  const held=v.zoomNow;
  h.frames(20);
  near(v.zoomNow,held,1e-9,'pinch cancels the running transition');
  lift(h,1,[350,300],2,[550,300]);
  h.frames(40);
  near(v.zoomNow,held,1e-9,'no glide resumes after the pinch');
}

// Safari gesture events still work alone and are ignored while a pointer pinch is active.
{
  const h=makeHome(),v=h.view;
  h.fire('gesturestart',{scale:1});h.fire('gesturechange',{scale:1.5});h.frames(1);
  near(v.zoomNow,1.5,1e-9);
  twoFinger(h,1,2,[400,300],[500,300]);
  h.move(1,350,300);h.move(2,550,300);h.frames(1);
  const zoom=v.zoomNow;
  h.fire('gesturechange',{scale:3});h.frames(1);
  assert.equal(v.zoomNow,zoom,'gesture event ignored during pointer pinch');
  lift(h,1,[350,300],2,[550,300]);
  h.fire('gesturestart',{scale:1});h.fire('gesturechange',{scale:1.25});h.frames(1);
  near(v.zoomNow,zoom*1.25,1e-9);
}

// Wheel and ctrl-wheel behavior is unchanged.
{
  const h=makeHome(),v=h.view;
  h.fire('wheel',{deltaY:-100,ctrlKey:false,clientX:450,clientY:300});h.frames(1);
  assert.equal(v.zoomNow,1,'plain wheel does nothing on the Rooms view');
  h.fire('wheel',{deltaY:-100,ctrlKey:true,clientX:450,clientY:300});h.frames(1);
  assert.ok(v.zoomNow>1);
  const z=v.zoomNow;
  v.setMode('waves');
  h.fire('wheel',{deltaY:100,ctrlKey:false,clientX:450,clientY:300});h.frames(1);
  assert.ok(v.zoomNow<z,'plain wheel zooms the Visual view');
}

// With no camera yet (before the first frame) pinch still zooms gracefully without panning.
{
  const h=makeHome({startFrames:0});
  h.down(1,400,300);h.down(2,500,300);
  h.move(1,350,300);h.move(2,550,300);
  assert.ok(h.view.zoomNow>1.5);
  assert.deepEqual(Array.from(h.view.panNow),[0,0]);
  h.up(1,350,300);h.up(2,550,300);
  h.frames(3);
  assert.ok(h.view.floorAt(450,300));
}

console.log('home zoom: pointer sequences, focal anchoring, bounds, cancellation, arbitration, resize and motion passed');

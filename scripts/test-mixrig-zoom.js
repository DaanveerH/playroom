'use strict';
// Deterministic tests for the Mix deck gestures in web/mixrig.js.
// A fake WebGL context records the camera uniforms so anchoring can be checked
// against the same projection the shader uses. No browser is needed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const source=fs.readFileSync(path.join(__dirname,'..','web','mixrig.js'),'utf8');
const near=(a,b,epsilon=1e-6)=>assert.ok(Math.abs(a-b)<=epsilon,`${a} vs ${b}`);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));

function makeGL(){
  const U={};
  const constants={FRAMEBUFFER_COMPLETE:1};
  const base={
    getUniformLocation:(p,name)=>name,
    getShaderParameter:()=>true,getProgramParameter:()=>true,
    getParameter:()=>4096,getExtension:()=>null,checkFramebufferStatus:()=>1,
    createShader:()=>({}),createProgram:()=>({}),createBuffer:()=>({}),
    createTexture:()=>({}),createFramebuffer:()=>({}),
    uniform1i:(loc,v)=>{U[loc]=v},uniform1f:(loc,v)=>{U[loc]=v},
    uniform4f:(loc,a,b,c,d)=>{U[loc]=[a,b,c,d]},uniform4fv:(loc,v)=>{U[loc]=Array.from(v)},
    uniform3fv:(loc,v)=>{U[loc]=Array.from(v)}
  };
  const gl=new Proxy(base,{get(target,prop){
    if(prop in target)return target[prop];
    if(typeof prop==='string'&&/^[A-Z0-9_]+$/.test(prop))return constants[prop]??1;
    return ()=>{};
  }});
  gl.__uniforms=U;
  return gl;
}

function geometry(yaw,tilt,aspect,rig){
  const {width:w,depth:h,clear}=rig;
  const ca=Math.cos(yaw),sa=Math.sin(yaw),ct=Math.cos(tilt),st=Math.sin(tilt);
  const right=[ca,-sa,0],up=[-sa*ct,-ca*ct,st],eye=[sa*st,ca*st,ct],distance=w*(clear?2.15:2.56);
  let low=Infinity,high=-Infinity,ls=Infinity,rs=-Infinity;
  for(let X of [-.5,.5])for(let Y of [-.5,.5])for(let z of [clear?-80:-38,clear?50:26]){
    const v=[X*w,Y*h,z],f=distance/(distance-dot(v,eye)),ax=f*dot(v,right),ay=f*dot(v,up);
    low=Math.min(low,ay);high=Math.max(high,ay);ls=Math.min(ls,ax);rs=Math.max(rs,ax);
  }
  const S=.526*Math.max(high-low,(rs-ls)/aspect);
  const C=right.map((v,i)=>v*(rs+ls)*.5+up[i]*(high+low)*.5);
  return {S,C,distance};
}
function project(U,p){
  const v=[p[0]-U.target[0],p[1]-U.target[1],p[2]-U.target[2]],d=U.lens[2]-dot(v,U.eye);
  return [dot(v,U.rightAxis)*U.lens[0]/d/2,dot(v,U.upAxis)*U.lens[1]/d/2];
}
function rayAt(U,dx,dy,z0){
  const distance=U.lens[2],scale=distance/U.lens[1],aspect=U.lens[1]/U.lens[0];
  const line=U.eye.map((v,i)=>-v*distance+2*scale*(dx*aspect*U.rightAxis[i]-dy*U.upAxis[i]));
  return U.camera.map((v,i)=>v+line[i]*(z0-U.camera[2])/line[2]);
}

function makeRig(options={}){
  const gl=makeGL();
  const MixHardware={
    build(){return {width:1000,depth:500,cross:200,travel:100,panel:{},front:{},clear:!!options.clear}},
    displays(){}
  };
  const document={createElement:()=>({width:0,height:0,getContext:()=>({})})};
  const calm={matches:false};
  const matchMedia=()=>({matches:!!options.portrait});
  const window={devicePixelRatio:2};
  const context={document,MixHardware,matchMedia,window,console};
  vm.runInContext(source+'\n;globalThis.MixRig=MixRig;',vm.createContext(context));

  let now=1000;
  const element={
    _l:{},clientWidth:options.width??1000,clientHeight:options.height??600,
    width:0,height:0,style:{},hidden:false,
    addEventListener(type,fn){(this._l[type]||(this._l[type]=[])).push(fn)},
    setPointerCapture(){},releasePointerCapture(){},
    getContext:kind=>kind==='webgl2'?gl:null,
    getBoundingClientRect(){
      if(options.duo)return {left:0,top:0,width:element.clientHeight,height:element.clientWidth};
      return {left:0,top:0,width:element.clientWidth,height:element.clientHeight};
    },
    closest:sel=>options.duo?{}:null
  };
  const views=[],actions=[];
  const scene=context.MixRig.init(element,view=>views.push(view),(action,item,value)=>actions.push({action,item,value}));
  scene.mount(!!options.clear);
  const data={playing:false,cross:.5,beat:0,master:.8,
    left:{meter:.5,gain:.7,cut:.2,pitch:0,sec:1},right:{meter:.5,gain:.7,cut:.2,pitch:0,sec:1}};
  function draw(force=true){scene.draw(data,now+=100,force)}
  function settle(n=80){for(let i=0;i<n;i++)draw(true)}
  settle();
  const rig=MixHardware.build();
  const U=gl.__uniforms;
  function state(){
    const eye=U.eye,yaw=Math.atan2(eye[0],eye[1]),tilt=Math.acos(clamp(eye[2],-1,1));
    const distance=U.lens[2],aspect=U.lens[1]/U.lens[0],g=geometry(yaw,tilt,aspect,rig);
    const zoom=U.lens[1]*g.S/distance;
    return {yaw,tilt,zoom,
      fx:(U.target[0]-g.C[0]/zoom)/rig.width,
      fy:(U.target[1]-g.C[1]/zoom)/rig.depth};
  }
  function desk(clientX,clientY){
    const rect=element.getBoundingClientRect();
    let x=(clientX-rect.left)/rect.width-.5,y=(clientY-rect.top)/rect.height-.5;
    if(Math.abs(rect.width-element.clientHeight)<.5&&Math.abs(rect.height-element.clientWidth)<.5
        &&element.closest('.duo:not(.folded)')&&matchMedia('(max-width:520px) and (orientation:portrait)').matches)
      [x,y]=[y,-x];
    return [x,y];
  }
  function client(dx,dy){
    const rect=element.getBoundingClientRect();
    if(Math.abs(rect.width-element.clientHeight)<.5&&Math.abs(rect.height-element.clientWidth)<.5
        &&element.closest('.duo:not(.folded)')&&matchMedia('(max-width:520px) and (orientation:portrait)').matches)
      return [rect.left+(-dy+.5)*rect.width,rect.top+(dx+.5)*rect.height];
    return [rect.left+(dx+.5)*rect.width,rect.top+(dy+.5)*rect.height];
  }
  function fire(type,event={}){
    const e={type,button:0,pointerType:'touch',shiftKey:false,ctrlKey:false,deltaY:0,key:'',preventDefault(){},...event};
    for(const fn of (element._l[type]||[]))fn(e);
  }
  const h={
    scene,element,gl,U,rig,views,actions,data,draw,settle,state,desk,client,fire,
    down:(id,x,y,o={})=>fire('pointerdown',{pointerId:id,clientX:x,clientY:y,...o}),
    move:(id,x,y,o={})=>fire('pointermove',{pointerId:id,clientX:x,clientY:y,...o}),
    up:(id,x,y,o={})=>fire('pointerup',{pointerId:id,clientX:x,clientY:y,...o}),
    cancel:(id,x,y,o={})=>fire('pointercancel',{pointerId:id,clientX:x,clientY:y,...o}),
    lost:(id,x,y,o={})=>fire('lostpointercapture',{pointerId:id,clientX:x,clientY:y,...o}),
    anchorAt(dx,dy){return rayAt(U,dx,dy,rig.clear?-14:-10)},
    projected(p){const q=project(U,p);return [q[0],-q[1]]}
  };
  return h;
}
function twoFinger(h,id1,id2,a,b){
  h.down(id1,a[0],a[1]);h.down(id2,b[0],b[1]);
}
function lift(h,id1,a,id2,b){
  h.up(id1,a[0],a[1]);h.up(id2,b[0],b[1]);
}
function focusBounds(s){
  assert.ok(s.fx>=.05-1e-9&&s.fx<=.95+1e-9,`fx ${s.fx}`);
  assert.ok(s.fy>=.05-1e-9&&s.fy<=.95+1e-9,`fy ${s.fy}`);
  assert.ok(Number.isFinite(s.fx)&&Number.isFinite(s.fy)&&Number.isFinite(s.zoom));
}

// Studio view starts at zoom 1, centred focus.
{
  const h=makeRig(),s=h.state();
  near(s.zoom,1,1e-6);near(s.fx,.5,1e-6);near(s.fy,.5,1e-6);
}

// Mouse orbit, shift-pan, wheel, keyboard and double-click reset still work.
{
  const h=makeRig();
  const a=h.client(.1,.1);
  h.down(1,a[0],a[1],{pointerType:'mouse'});
  h.move(1,a[0]+60,a[1]+20,{pointerType:'mouse'});
  h.up(1,a[0]+60,a[1]+20,{pointerType:'mouse'});
  h.settle();const orbit=h.state();
  assert.notEqual(orbit.yaw,-.105);assert.notEqual(orbit.tilt,.57);
  const b=h.client(.1,.1);
  h.down(2,b[0],b[1],{pointerType:'mouse',shiftKey:true});
  h.move(2,b[0]+80,b[1]+30,{pointerType:'mouse',shiftKey:true});
  h.up(2,b[0]+80,b[1]+30,{pointerType:'mouse',shiftKey:true});
  h.settle();const pan=h.state();
  assert.notEqual(pan.fx,.5);assert.notEqual(pan.fy,.5);
  focusBounds(pan);
  // Wheel zoom, bounded as before.
  const before=h.state().zoom;
  h.fire('wheel',{deltaY:-120,clientX:b[0],clientY:b[1],preventDefault(){}});
  h.settle();
  assert.ok(h.state().zoom>before);
  for(let i=0;i<20;i++)h.fire('wheel',{deltaY:-1000,clientX:b[0],clientY:b[1],preventDefault(){}});
  h.settle();near(h.state().zoom,6,1e-6);
  for(let i=0;i<30;i++)h.fire('wheel',{deltaY:1000,clientX:b[0],clientY:b[1],preventDefault(){}});
  h.settle();near(h.state().zoom,.68,1e-6);
  // Keyboard.
  h.fire('keydown',{key:'+'});h.settle();
  assert.ok(h.state().zoom>.68);
  h.fire('keydown',{key:'ArrowRight'});h.settle();
  assert.ok(h.state().yaw!==0||h.state().fx!==.5);
  // Double-click returns to studio.
  h.fire('dblclick');h.settle();
  const studio=h.state();
  near(studio.zoom,1,1e-6);near(studio.fx,.5,1e-6);near(studio.fy,.5,1e-6);
}

// Two-finger pinch zooms about the midpoint and keeps that desk point under the fingers.
{
  const h=makeRig();
  const mid=h.client(.22,.12),anchor=h.anchorAt(...h.desk(mid[0],mid[1]));
  twoFinger(h,1,2,[mid[0]-30,mid[1]],[mid[0]+30,mid[1]]);
  h.move(1,mid[0]-90,mid[1]);h.move(2,mid[0]+90,mid[1]);
  h.settle();
  const s=h.state();
  assert.ok(s.zoom>2.5,`zoom ${s.zoom}`);
  const back=h.projected(anchor),want=h.desk(mid[0],mid[1]);
  near(back[0],want[0],1e-5);near(back[1],want[1],1e-5);
  focusBounds(s);
  lift(h,1,[mid[0]-90,mid[1]],2,[mid[0]+90,mid[1]]);
  h.settle();
  near(h.state().zoom,s.zoom,1e-6);
  assert.equal(h.actions.filter(a=>a.action==='end').length,0,'pinch end must not press a deck control');
}

// Pinching in and out keeps the same anchor; moving both fingers pans at fixed zoom.
{
  const h=makeRig();
  const mid=h.client(-.18,-.14),anchor=h.anchorAt(...h.desk(mid[0],mid[1]));
  twoFinger(h,1,2,[mid[0]-80,mid[1]],[mid[0]+80,mid[1]]);
  h.move(1,mid[0]-25,mid[1]);h.move(2,mid[0]+25,mid[1]);
  h.settle();
  assert.ok(h.state().zoom<1);
  let back=h.projected(anchor),want=h.desk(mid[0],mid[1]);
  near(back[0],want[0],1e-5);near(back[1],want[1],1e-5);
  // Pan: same spread, moved midpoint.
  const next=[mid[0]+60,mid[1]+40];
  h.move(1,next[0]-25,next[1]);h.move(2,next[0]+25,next[1]);
  h.settle();
  const s=h.state();
  back=h.projected(anchor);want=h.desk(next[0],next[1]);
  near(back[0],want[0],1e-5);near(back[1],want[1],1e-5);
  assert.ok(s.zoom<1&&s.zoom>.69);
  lift(h,1,[next[0]-25,next[1]],2,[next[0]+25,next[1]]);
}

// Zoom and focus stay inside sensible bounds even for extreme pinches near a corner.
{
  const h=makeRig();
  const mid=h.client(.42,.42);
  twoFinger(h,1,2,[mid[0]-50,mid[1]],[mid[0]+50,mid[1]]);
  h.move(1,mid[0]-1200,mid[1]);h.move(2,mid[0]+1200,mid[1]);
  h.settle();
  let s=h.state();near(s.zoom,5.5,1e-6);focusBounds(s);
  h.move(1,mid[0]-1,mid[1]);h.move(2,mid[0]+1,mid[1]);
  h.settle();
  s=h.state();near(s.zoom,.7,1e-6);focusBounds(s);
  lift(h,1,[mid[0]-1,mid[1]],2,[mid[0]+1,mid[1]]);
}

// Deck controls: a second finger cancels a control gesture, and pinch end does not press it.
{
  const h=makeRig();
  const play=project(h.U,[31.4,328.5,4]);
  const playClient=h.client(play[0],-play[1]);
  h.down(1,playClient[0],playClient[1]);
  const hint=h.actions.at(-1);
  assert.equal(hint.action,'hint');assert.equal(hint.item.kind,'play');
  const other=h.client(0,0);
  h.down(2,other[0],other[1]);
  assert.equal(h.actions.at(-1).item,null,'pinch start clears the control hint');
  h.move(1,playClient[0]-40,playClient[1]);h.move(2,other[0]+80,other[1]);
  h.settle();
  assert.ok(h.state().zoom>1.2);
  h.up(1,playClient[0]-40,playClient[1]);h.up(2,other[0]+80,other[1]);
  assert.equal(h.actions.filter(a=>a.action==='end').length,0,'pinch end must not activate play');
  assert.equal(h.actions.filter(a=>a.action==='cancel').length,0,'unstarted control is discarded quietly');
  // A fresh tap still presses play.
  h.settle();
  const again=project(h.U,[31.4,328.5,4]),tap=h.client(again[0],-again[1]);
  h.down(3,tap[0],tap[1]);
  const press=h.actions.at(-1);
  assert.equal(press.item.kind,'play');
  h.up(3,tap[0],tap[1]);
  assert.equal(h.actions.filter(a=>a.action==='end').length,1);
}
{
  // A started jog scrub is cancelled by the second finger and not ended on pinch release.
  const h=makeRig();
  const jog=project(h.U,[122.6+70,146.6,16.5]);
  const at=h.client(jog[0],-jog[1]);
  h.down(1,at[0],at[1]);
  const hint=h.actions.at(-1);
  assert.equal(hint.item.kind,'jog');
  h.move(1,at[0]+8,at[1]);
  assert.ok(h.actions.some(a=>a.action==='start'&&a.item.kind==='jog'));
  assert.ok(h.actions.some(a=>a.action==='scrub'));
  const other=h.client(-.2,.1);
  h.down(2,other[0],other[1]);
  assert.ok(h.actions.some(a=>a.action==='cancel'&&a.item.kind==='jog'),'second finger cancels the scrub');
  const cancels=h.actions.filter(a=>a.action==='cancel').length;
  h.move(1,at[0]-60,at[1]);h.move(2,other[0]+60,other[1]);
  h.settle();
  assert.ok(h.state().zoom>1.2);
  h.up(1,at[0]-60,at[1]);h.up(2,other[0]+60,other[1]);
  assert.equal(h.actions.filter(a=>a.action==='end').length,0);
  assert.equal(h.actions.filter(a=>a.action==='cancel').length,cancels);
}

// The focus display still opens on a tap, and pinching from that view stays anchored.
{
  const h=makeRig();
  const focus=project(h.U,[142.6,146.6,16.5]),at=h.client(focus[0],-focus[1]);
  h.down(1,at[0],at[1]);
  assert.equal(h.actions.at(-1).item.kind,'focus');
  h.up(1,at[0],at[1]);
  assert.equal(h.views.at(-1),'left');
  h.settle();
  near(h.state().zoom,2.32,1e-4);
  const mid=h.client(.1,.1),anchor=h.anchorAt(...h.desk(mid[0],mid[1]));
  twoFinger(h,2,3,[mid[0]-30,mid[1]],[mid[0]+30,mid[1]]);
  h.move(2,mid[0]-60,mid[1]);h.move(3,mid[0]+60,mid[1]);
  h.settle();
  const back=h.projected(anchor),want=h.desk(mid[0],mid[1]);
  near(back[0],want[0],1e-5);near(back[1],want[1],1e-5);
  focusBounds(h.state());
  lift(h,2,[mid[0]-60,mid[1]],3,[mid[0]+60,mid[1]]);
}

// Pointer cancellation ends the gesture cleanly; the leftover finger cannot orbit or press.
{
  const h=makeRig();
  const mid=h.client(.1,.05);
  twoFinger(h,1,2,[mid[0]-40,mid[1]],[mid[0]+40,mid[1]]);
  h.move(1,mid[0]-80,mid[1]);h.move(2,mid[0]+80,mid[1]);
  h.settle();
  const before=h.state();
  assert.ok(before.zoom>1.5);
  h.cancel(2,mid[0]+80,mid[1]);
  h.move(1,mid[0]+200,mid[1]+150);
  h.settle();
  const after=h.state();
  near(after.zoom,before.zoom,1e-6);near(after.yaw,before.yaw,1e-6);
  near(after.fx,before.fx,1e-6);near(after.fy,before.fy,1e-6);
  h.up(1,mid[0]+200,mid[1]+150);
  assert.equal(h.actions.filter(a=>a.action==='end').length,0);
  // Fresh pinch works after cancellation.
  const mid2=h.client(0,0),anchor=h.anchorAt(...h.desk(mid2[0],mid2[1]));
  twoFinger(h,3,4,[mid2[0]-30,mid2[1]],[mid2[0]+30,mid2[1]]);
  h.move(3,mid2[0]-60,mid2[1]);h.move(4,mid2[0]+60,mid2[1]);
  h.settle();
  const back=h.projected(anchor),want=h.desk(mid2[0],mid2[1]);
  near(back[0],want[0],1e-5);near(back[1],want[1],1e-5);
  lift(h,3,[mid2[0]-60,mid2[1]],4,[mid2[0]+60,mid2[1]]);
}
{
  // Lost pointer capture without pointerup or pointercancel ends a pinch and leaves no stale pointer.
  const h=makeRig();
  const mid=h.client(.1,.05);
  twoFinger(h,1,2,[mid[0]-40,mid[1]],[mid[0]+40,mid[1]]);
  h.move(1,mid[0]-70,mid[1]);h.move(2,mid[0]+70,mid[1]);
  h.settle();
  const before=h.state();
  h.lost(1,mid[0]-70,mid[1]);
  h.move(2,mid[0]+250,mid[1]+100);
  h.settle();
  const after=h.state();
  near(after.zoom,before.zoom,1e-6);near(after.fx,before.fx,1e-6);near(after.fy,before.fy,1e-6);
  h.up(2,mid[0]+250,mid[1]+100);
  assert.equal(h.actions.filter(a=>a.action==='end').length,0);
  // A fresh pinch works immediately, proving the lost pointer was removed.
  const mid2=h.client(0,0),anchor=h.anchorAt(...h.desk(mid2[0],mid2[1]));
  twoFinger(h,3,4,[mid2[0]-30,mid2[1]],[mid2[0]+30,mid2[1]]);
  h.move(3,mid2[0]-60,mid2[1]);h.move(4,mid2[0]+60,mid2[1]);
  h.settle();
  const back=h.projected(anchor),want=h.desk(mid2[0],mid2[1]);
  near(back[0],want[0],1e-5);near(back[1],want[1],1e-5);
  lift(h,3,[mid2[0]-60,mid2[1]],4,[mid2[0]+60,mid2[1]]);
}
{
  // Lost capture on a single pointer cancels its control gesture and frees the next tap.
  const h=makeRig();
  const jog=project(h.U,[122.6+70,146.6,16.5]),at=h.client(jog[0],-jog[1]);
  h.down(1,at[0],at[1]);h.move(1,at[0]+10,at[1]);
  assert.ok(h.actions.some(a=>a.action==='start'&&a.item.kind==='jog'));
  const cancels=h.actions.filter(a=>a.action==='cancel').length;
  h.lost(1,at[0]+10,at[1]);
  assert.equal(h.actions.filter(a=>a.action==='cancel').length,cancels+1,'lost capture cancels the scrub');
  assert.equal(h.actions.filter(a=>a.action==='end').length,0);
  h.settle();
  const play=project(h.U,[31.4,328.5,4]),tap=h.client(play[0],-play[1]);
  h.down(2,tap[0],tap[1]);h.up(2,tap[0],tap[1]);
  assert.equal(h.actions.filter(a=>a.action==='end'&&a.item.kind==='play').length,1);
}
{
  // Lost capture on an ignored third finger does not disturb the active pinch or leave it stale.
  const h=makeRig();
  const mid=h.client(0,0);
  twoFinger(h,1,2,[mid[0]-50,mid[1]],[mid[0]+50,mid[1]]);
  h.down(3,mid[0],mid[1]+120);h.move(3,mid[0]+200,mid[1]+120);
  h.settle();
  near(h.state().zoom,1,1e-6);
  h.lost(3,mid[0]+200,mid[1]+120);
  h.move(1,mid[0]-100,mid[1]);h.move(2,mid[0]+100,mid[1]);
  h.settle();
  assert.ok(h.state().zoom>1.5);
  h.up(1,mid[0]-100,mid[1]);h.up(2,mid[0]+100,mid[1]);
  assert.equal(h.actions.filter(a=>a.action==='end').length,0);
  // The next pinch is not blocked by the lost third pointer.
  const mid2=h.client(.1,.05),anchor=h.anchorAt(...h.desk(mid2[0],mid2[1]));
  twoFinger(h,4,5,[mid2[0]-30,mid2[1]],[mid2[0]+30,mid2[1]]);
  h.move(4,mid2[0]-60,mid2[1]);h.move(5,mid2[0]+60,mid2[1]);
  h.settle();
  const back=h.projected(anchor),want=h.desk(mid2[0],mid2[1]);
  near(back[0],want[0],1e-5);near(back[1],want[1],1e-5);
  lift(h,4,[mid2[0]-60,mid2[1]],5,[mid2[0]+60,mid2[1]]);
}
{
  // A cancelled single-finger drag leaves no control action.
  const h=makeRig();
  const jog=project(h.U,[122.6+70,146.6,16.5]),at=h.client(jog[0],-jog[1]);
  h.down(1,at[0],at[1]);h.move(1,at[0]+10,at[1]);
  h.cancel(1,at[0]+10,at[1]);
  assert.ok(h.actions.some(a=>a.action==='cancel'));
  assert.equal(h.actions.filter(a=>a.action==='end').length,0);
}

// A third finger is ignored, and lifting one pinch finger suppresses the rest.
{
  const h=makeRig();
  const mid=h.client(0,0);
  twoFinger(h,1,2,[mid[0]-50,mid[1]],[mid[0]+50,mid[1]]);
  h.down(3,mid[0],mid[1]+120);
  h.move(3,mid[0]+200,mid[1]+120);
  h.settle();
  near(h.state().zoom,1,1e-6);
  h.move(1,mid[0]-100,mid[1]);h.move(2,mid[0]+100,mid[1]);
  h.settle();
  const zoomed=h.state().zoom;assert.ok(zoomed>1.5);
  h.up(3,mid[0]+200,mid[1]+120);
  h.up(2,mid[0]+100,mid[1]);
  h.settle();
  h.move(1,mid[0]+250,mid[1]+80);
  h.settle();
  near(h.state().zoom,zoomed,1e-6);
  h.up(1,mid[0]+250,mid[1]+80);
  assert.equal(h.actions.filter(a=>a.action==='end').length,0);
}

// Portrait rotation (the folded phone layout) uses the same focal anchoring as the hit test.
{
  const h=makeRig({duo:true,portrait:true,width:800,height:400});
  const mid=[130,320],anchor=h.anchorAt(...h.desk(mid[0],mid[1]));
  twoFinger(h,1,2,[mid[0]-30,mid[1]],[mid[0]+30,mid[1]]);
  h.move(1,mid[0]-75,mid[1]);h.move(2,mid[0]+75,mid[1]);
  h.settle();
  assert.ok(h.state().zoom>2);
  const back=h.projected(anchor),want=h.desk(mid[0],mid[1]);
  near(back[0],want[0],1e-5);near(back[1],want[1],1e-5);
  focusBounds(h.state());
  lift(h,1,[mid[0]-75,mid[1]],2,[mid[0]+75,mid[1]]);
}

// Resizing and rotating mid-pinch keeps the anchor under the fingers and bounds intact.
{
  const h=makeRig();
  const mid=h.client(.15,.1),anchor=h.anchorAt(...h.desk(mid[0],mid[1]));
  twoFinger(h,1,2,[mid[0]-40,mid[1]],[mid[0]+40,mid[1]]);
  h.move(1,mid[0]-80,mid[1]);h.move(2,mid[0]+80,mid[1]);
  h.settle();
  const zoom=h.state().zoom;
  // Wider landscape canvas.
  h.element.clientWidth=1400;h.element.clientHeight=500;h.scene.refresh();h.settle();
  const wide=h.client(.2,-.1);
  h.move(1,wide[0]-80,wide[1]);h.move(2,wide[0]+80,wide[1]);
  h.settle();
  let back=h.projected(anchor),want=h.desk(wide[0],wide[1]);
  near(back[0],want[0],1e-4);near(back[1],want[1],1e-4);
  near(h.state().zoom,zoom,1e-4);
  focusBounds(h.state());
  // Tall portrait canvas.
  h.element.clientWidth=480;h.element.clientHeight=900;h.scene.refresh();h.settle();
  const tall=h.client(0,.25);
  h.move(1,tall[0]-80,tall[1]);h.move(2,tall[0]+80,tall[1]);
  h.settle();
  back=h.projected(anchor);want=h.desk(tall[0],tall[1]);
  near(back[0],want[0],1e-4);near(back[1],want[1],1e-4);
  near(h.state().zoom,zoom,1e-4);
  focusBounds(h.state());
  lift(h,1,[tall[0]-80,tall[1]],2,[tall[0]+80,tall[1]]);
}

// Camera buttons and transitions still work, and pinch starts from the settled view.
{
  const h=makeRig();
  h.scene.camera('top');h.settle();
  let s=h.state();near(s.yaw,0,1e-4);near(s.tilt,0,1e-4);
  h.scene.camera('mixer');h.settle();
  s=h.state();near(s.yaw,-.12,1e-4);near(s.tilt,.44,1e-4);
  assert.ok(s.zoom>1.5);
  const mid=h.client(.1,.05),anchor=h.anchorAt(...h.desk(mid[0],mid[1]));
  twoFinger(h,1,2,[mid[0]-30,mid[1]],[mid[0]+30,mid[1]]);
  h.move(1,mid[0]-60,mid[1]);h.move(2,mid[0]+60,mid[1]);
  h.settle();
  const back=h.projected(anchor),want=h.desk(mid[0],mid[1]);
  near(back[0],want[0],1e-5);near(back[1],want[1],1e-5);
  focusBounds(h.state());
  lift(h,1,[mid[0]-60,mid[1]],2,[mid[0]+60,mid[1]]);
  // Double-click returns to studio.
  h.fire('dblclick');h.settle();
  const studio=h.state();
  near(studio.zoom,1,1e-6);near(studio.fx,.5,1e-6);near(studio.fy,.5,1e-6);
}

console.log('mix rig zoom: pointer sequences, focal anchoring, bounds, cancellation, deck controls, rotation and resize passed');

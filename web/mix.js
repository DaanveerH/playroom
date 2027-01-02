'use strict';
(() => {
  const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
  const {portable,native}=MixAudio, bundle=window.MIX_PORTABLE;
  const clamp=MixPlan.clamp,calm=matchMedia('(prefers-reduced-motion: reduce)');
  let token='',library={tracks:[],demo:[],cues:[],profiles:{}};
  if(!portable)token=sessionStorage.getItem('playroom-token')||'';
  window.reconnectControl=value=>{token=value;sessionStorage.setItem('playroom-token',value)};
  MixAudio.msg('mixOpen');
  async function api(path,body) {
    if(portable)throw Error('This source is available in Play Room on your Mac.');
    const res=await fetch(path,{headers:{'X-Playroom-Token':token,...(body?{'Content-Type':'application/json'}:{})},
      ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    if(res.status===403){MixAudio.msg('reconnect');throw Error('Reconnecting to Play Room. Try opening Music again.')}
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'Could not open the music library.');
    return data;
  }
  const action=body=>api('/api/action',body);
  const time=n=>{n=Math.max(0,Math.floor(n||0));return Math.floor(n/60)+':'+(n%60+'').padStart(2,'0')};
  const write=(s,v)=>{if($(s).textContent!==String(v))$(s).textContent=v};
  const icon=(el,id)=>el.querySelector('use').setAttribute('href','#i-'+id);
  const pct=v=>100*v+'%';
  const setRange=(el,val)=>{el.value=val;el.style.setProperty('--pct',pct(val/Number(el.max)))};
  const shorten=t=>t.replace(/\s*\[(?:\d+p|[48]K)\]$/i,'').replace(/^Keinemusik\s*[-–]\s*/i,'').replace(/ \(FAMFAM Liveset\)$/i,'');
  const archiveOn=k=>{try{return localStorage.getItem('playroom-archive-'+k)==='1'}catch{return false}};
  const paperLook=archiveOn('paperDeck'),duoEnabled=archiveOn('duoFrame'),automixEnabled=archiveOn('automixLanes'),demoEnabled=archiveOn('demoReels');
  document.body.classList.toggle('paper-deck',paperLook);
  if($('#deviceView'))$('#deviceView').hidden=!duoEnabled;
  if($('[data-view=automix]'))$('[data-view=automix]').hidden=!automixEnabled;
  const toggleControls=()=>{
    const panel=$('#automix'),btn=$('#toggleControls');if(!panel||!btn)return;
    const isOpen=panel.classList.toggle('open');
    btn.setAttribute('aria-expanded',String(isOpen));
    dirty=true;scene?.refresh();MixPanel.invalidate();
  };
  if($('#toggleControls'))$('#toggleControls').onclick=toggleControls;
  const mixControls=MixControl.create();
  let id='km',source='Music',queue=[],plan=null,quick=true,scrubbing=null,manual=null,resume=false,
    loading=false,open=false,lastFocus,toastTimer,dirty=true,lastDraw=0,wasPlaying=false,startRequest=0;
  const style=()=>MixPlan.style(id,library.profiles);
  function toast(text) {
    const el=$('#toast');el.textContent=text;el.hidden=false;
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,4200);
  }
  function error(e){toast(e.message||e||'Something went wrong.');dirty=true}
  MixAudio.onError(error);
  function wait(text){
    $('#hint').hidden=!text;write('#hint',text||'');loading=!!text;
    $('#play').disabled=loading||!plan;$('#crate').disabled=loading;
    $('#previous').disabled=$('#next').disabled=$('#seek').disabled=$('#blend').disabled=loading||!plan;
  }

  // Rig and camera. All layouts share the actual rendering context.
  const hardware=$('#hardware');
  let scene=null,clear=false,rigId='ow',view='studio';
  const RIG_LABELS={ow:'DDJ-1000-OW',clear:'TRANSPARENT',technics:'SL-1200MK2 + VARIA RDM20',te:'TP-7 + TX-6'};
  function setView(name) {
    view=name;
    all('[data-view]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.view===name));
    const automix=name==='automix';
    document.body.classList.toggle('automix-view',automix);
    $('#automixStage').hidden=!automix;
    if(automix){hardware.hidden=true;$('#poster').hidden=true;$('#controlHint').hidden=true}
    else if(scene){hardware.hidden=false;$('#poster').hidden=true}
    dirty=true;
  }
  function poster(){
    const gallery=bundle?.views||{};
    $('[data-view=follow]').hidden=true;
    let key=(clear?'clear':'ow')+'-'+view;
    const image=gallery[key]||gallery[(clear?'clear':'ow')+'-studio'];
    const el=$('#poster');el.hidden=false;
    if(image){
      const picture=document.createElement('img');picture.alt=clear?'Transparent four-player rig':'DDJ-1000-OW controller';
      picture.src=image;el.replaceChildren(picture);
    } else {
      el.textContent='3D view needs WebGL 2. The mixer is still available.';
      $('#views').hidden=true;
    }
    hardware.hidden=true;
  }
  function initRig(){
    try {
      scene=MixRig.init(hardware,setView,control);scene.mount(rigId);
      hardware.hidden=view==='automix';$('#poster').hidden=true;$('#views').hidden=false;
      $('[data-view=follow]').hidden=false;
    }catch(e){scene=null;poster()}
    dirty=true;
  }
  hardware.addEventListener('webglcontextlost',e=>{e.preventDefault();scene=null;if(view!=='automix')poster()});
  hardware.addEventListener('webglcontextrestored',initRig);
  $('#rig').onchange=()=>{
    rigId=$('#rig').value||'ow';clear=rigId==='clear';
    write('#rigName',RIG_LABELS[rigId]||'DDJ-1000-OW');
    document.body.classList.toggle('rig-clear',clear);
    document.body.dataset.rig=rigId;
    setView('studio');
    if(scene)scene.mount(rigId);else poster();
  };
  all('[data-view]').forEach(b=>b.onclick=()=>{
    if(b.dataset.view==='automix'){setView('automix');return}
    if(scene)scene.camera(b.dataset.view);
    else{setView(b.dataset.view);poster()}
  });
  function expand(){
    let on=document.body.classList.toggle('expanded');
    $('#focus').setAttribute('aria-label',on?'Exit expanded view':'Expand decks');
    $('#focus').title=on?'Exit expanded view':'Expand decks';
    icon($('#focus'),on?'close':'expand');dirty=true;
  }
  $('#focus').onclick=expand;
  function device(on){
    document.body.classList.toggle('duo',on);$('.device-toolbar').hidden=!on;
    document.body.classList.remove('folded');write('#fold span','Fold');dirty=true;
  }
  $('#deviceView').onclick=()=>device(true);$('#desktop').onclick=()=>device(false);
  $('#fold').onclick=()=>{let fold=document.body.classList.toggle('folded');write('#fold span',fold?'Unfold':'Fold');dirty=true};
  $('#back').hidden=portable;
  $('#back').onclick=()=>{MixAudio.halt();location.replace('/')};
  window.openSettings=()=>{if(!portable){MixAudio.halt();location.replace('/?tab=settings')}};
  window.addEventListener('pagehide',()=>MixAudio.halt());
  window.addEventListener('pageshow',()=>{MixAudio.msg('mixOpen');dirty=true});
  new ResizeObserver(()=>{dirty=true;scene?.refresh();MixPanel.invalidate()}).observe($('#screen'));

  function displayStyle(){
    const s=style();
    if($('#styleSelect'))$('#styleSelect').value=id;
    if($('#styleName'))write('#styleName',s.name);
    all('[data-style]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.style===id));
    write('#tempo',s.bpm.toFixed(1));
    $('#profile').title=s.copy;
  }
  function schedule(tracks,preserve=false) {
    const old=preserve&&plan, was=old&&MixAudio.active;
    const previous=old?MixPlan.frame(old,MixAudio.clock(),was):null;
    const next=MixPlan.make(tracks,style(),quick);
    startRequest++;scrubbing=null;manual=null;MixAudio.halt(0);mixControls.reset();MixAudio.resetControls();
    plan=next;
    const seek=$('#seek');seek.max=plan.duration;
    const zones=$('#zones');zones.replaceChildren();
    for(const t of plan.transitions){
      let area=document.createElement('i');area.style.left=pct(t.start/plan.duration);
      area.style.width=pct((t.end-t.start)/plan.duration);zones.append(area);
    }
    let time=0;
    if(previous && previous.t<old.duration) {
      const i=previous.index, transition=plan.transitions[i];
      const from=i?plan.transitions[i-1].end:0;
      if(previous.blending&&transition)time=transition.start+previous.u*(transition.end-transition.start);
      else time=Math.min(transition?.start??plan.duration,from+Math.max(0,previous.t-(i?old.transitions[i-1].end:0))/old.beat*plan.beat);
    }
    MixAudio.halt(time);
    write('#sourceTitle',source);write('#count',tracks.length);displayStyle();
    dirty=true;wait('');
    if(was)play(time);
  }
  function switchStyle(nextId){
    if(!nextId||nextId===id)return;
    const before=id;id=nextId;
    try{if(plan)schedule(plan.items.map(x=>x.track),true);else displayStyle()}
    catch(e){id=before;displayStyle();error(e)}
  }
  if($('#styleSelect'))$('#styleSelect').onchange=e=>switchStyle(e.target.value);
  all('[data-style]').forEach(b=>b.onclick=()=>switchStyle(b.dataset.style));

  async function loadQueue(list,title,highlights=true,autoplay=false,tune=false){
    if(loading)return;
    if(list.length<2||list.length>12){toast('Choose 2 to 12 recordings.');return}
    const wasQuick=quick,oldSource=source;
    startRequest++;MixAudio.halt();scrubbing=null;manual=null;mixControls.reset();MixAudio.resetControls();dirty=true;
    try {
      let tracks=[];
      wait('Cueing the decks…');
      for(let [i,row] of list.entries()){
        wait('Cueing '+(i+1)+' of '+list.length+' · '+shorten(row.title).slice(0,45));
        const t=portable?await MixAudio.load(row):await action({action:'mixPrepare',id:row.id,start:row.start,full:!highlights});
        tracks.push(row.override?{...t,bpm:row.override}:t);
      }
      if(tune){
        const indices=MixPlan.order(tracks,style());
        tracks=indices.map(i=>tracks[i]);list=indices.map(i=>list[i]);
      }
      source=title;quick=highlights;
      schedule(tracks);queue=list.slice();
      if(tracks.some(t=>t.confidence<.14))toast('One or more beat grids are uncertain. Check BPM in Music.');
      else if(tune)toast('Ordered for '+style().name+' · '+tracks.length+' tracks');
      if(autoplay)play(0);
    }catch(e){quick=wasQuick;source=oldSource;wait('');error(e);if(!plan)write('#activity','Open Music to choose two recordings.')}
  }
  async function play(t=MixAudio.clock()) {
    if(!plan||loading||scrubbing!==null)return;
    const request=++startRequest;
    if(t>plan.duration-.06)t=0;
    try{
      if(native){
        let state=await api('/api/state');
        if(startRequest!==request)return;
        if(state.playing&&(state.rooms||[]).some(r=>r.local&&(!state.selected?.length||state.selected.includes(r.id))))
          throw Error('Pause the current Mac player in Listen before starting a mix.');
      }
      mixControls.resetOffsets();
      await MixAudio.play(plan,t);
    }catch(e){error(e)}
    dirty=true;
  }
  function pause(){startRequest++;MixAudio.halt();dirty=true}
  function toggle(){if(MixAudio.active)pause();else play()}
  function move(t,running=MixAudio.active) {
    if(!plan||loading)return;
    startRequest++;scrubbing=null;manual=null;mixControls.resetOffsets();
    t=clamp(t,0,plan.duration);
    MixAudio.halt(t);dirty=true;
    if(running&&t<plan.duration-.06)play(t);
  }
  function next(){
    if(!plan)return;
    const t=MixAudio.clock(),trans=plan.transitions.find(x=>x.start>t+.18);
    move(trans?trans.start:0);
  }
  function previous(){
    if(!plan)return;
    const t=MixAudio.clock(),trans=[...plan.transitions].reverse().find(x=>x.start<t-1.75);
    move(trans?trans.start:0);
  }
  function blend(){
    if(!plan)return;
    const t=MixAudio.clock(),trans=plan.transitions.find(x=>x.end>t+.2);
    if(!trans){move(0,true);return}
    if(t<trans.start-.02)move(trans.start,true);
    else if(!MixAudio.active)play(t);
    else move(Math.min(plan.duration,trans.end),true);
  }
  // Native playback and Web Audio both resume at the exact time selected on
  // the 3D surface. Keep the same transition while crossing a deck boundary.
  function control(action,item,value) {
    if(action==='hint'){
      const help=$('#controlHint'),hint=item?.hint||'';
      if(help.textContent!==hint)help.textContent=hint;
      help.hidden=!hint||!plan||loading;
      return;
    }
    if(!plan||loading)return;
    const now=MixAudio.clock(),frame=MixPlan.frame(plan,now,MixAudio.active);
    const d=item.i?frame.right:frame.left,a=d.item;
    if(item.control){
      const idx=item.i?1:0,letter=idx?'B':'A',over=mixControls.get()[letter];
      if(action==='start'){
        item.t=now;item.was=MixAudio.active;item.angle=item.initial;
        item.before=over[item.control];
        item.startValue=item.control==='tempo'?1:(over[item.control]!=null?over[item.control]
          :(item.control==='gain'?d.gain:item.control==='cut'?d.cut:0));
        return;
      }
      if(action==='cancel'){if(item.started)setOverride(idx,item.control,item.before);return}
      if(action==='end'||!item.started)return;
      let target;
      if(item.control==='gain'&&item.kind==='fader')target=clamp(value,0,1);
      else if(item.control==='gain'){
        const delta=Math.atan2(Math.sin(value-item.angle),Math.cos(value-item.angle));
        item.startValue=clamp(item.startValue+delta/4.2,0,1);
        target=item.startValue;item.angle=value;
      }
      else if(item.control==='tempo'){
        const baseRate=a&&a.rate||1;
        target=clamp((value/6+1)/baseRate,.92,1.08);
      }else{
        const delta=Math.atan2(Math.sin(value-item.angle),Math.cos(value-item.angle));
        item.startValue=clamp(item.startValue-delta/2.3,0,1);
        target=item.startValue;item.angle=value;
      }
      setOverride(idx,item.control,target);
      return;
    }
    if(action==='start'){
      item.t=now;item.was=MixAudio.active;item.angle=item.initial;
      item.blend=frame.transition||plan.transitions.at(-1);
      pause();scrubbing=now;
      manual=item.kind==='fader'?'cross':item.kind==='jog'?(item.i?'jogB':'jogA'):null;
    }else if(action==='scrub'){
      if(item.kind==='fader')scrubbing=MixPlan.timeForCross(plan,item.blend,value);
      else{
        const delta=value-item.angle;
        scrubbing=clamp(scrubbing+Math.atan2(Math.sin(delta),Math.cos(delta))/3.49/a.rate,a.start,a.end);
        item.angle=value;
      }
      dirty=true;
    }else if(action==='cancel')move(item.t,item.was);
    else if(item.started)move(scrubbing,item.was);
    else if(item.kind==='cue')move(a.start,false);
    else if(item.kind==='play'){
      if(now>=a.start&&now<a.end)toggle();
      else move(a.start,true);
    }else if(item.kind==='pad'){
      const bars=Math.round((a.end-a.start)/plan.bar);
      move(a.start+Math.floor(item.k*bars/8)*plan.bar,true);
    }else if(item.kind==='fader'){
      move(MixPlan.timeForCross(plan,frame.transition||plan.transitions.at(-1),value));
    }
  }
  // The DOM deck controls send the same real moves as the 3D surface. Gain,
  // bass, mid, high and tempo overrides are latched until Resume automix.
  function deckAction(kind,i,value,phase) {
    if(!plan||loading)return;
    const f=MixPlan.frame(plan,MixAudio.clock(),MixAudio.active),intent=MixView.deckIntent(kind,i,value,f,plan);
    if(!intent)return;
    if(intent.action==='toggle')toggle();
    else if(intent.action==='move')move(intent.t,intent.running);
    else if(intent.action==='scrub'){
      if(phase==='move'){
        if(scrubbing===null){resume=MixAudio.active;pause()}
        manual=i?'jogB':'jogA';scrubbing=intent.t;dirty=true;
      }else if(phase==='end'&&scrubbing!==null)move(intent.t,resume);
    }
  }
  function crossAction(value,phase) {
    if(!plan||loading)return;
    const intent=MixView.crossIntent(value,MixPlan.frame(plan,MixAudio.clock(),MixAudio.active),plan);
    if(!intent)return;
    if(phase==='move'){
      if(scrubbing===null){resume=MixAudio.active;pause()}
      manual='cross';scrubbing=intent.t;dirty=true;
    }else if(phase==='end'&&scrubbing!==null)move(scrubbing,resume);
  }
  function setOverride(i,control,value){
    if(mixControls.set(i,control,value))MixAudio.setControl(i,control,value);
    dirty=true;
  }
  function controlAction(i,control,value) {
    if(!plan||loading)return;
    if(control===null||control===undefined){
      for(const c of MixControl.CONTROLS)if(mixControls.get()[i?'B':'A'][c]!==null)setOverride(i,c,null);
    }else setOverride(i,control,value);
  }
  $('#play').onclick=toggle;$('#previous').onclick=previous;$('#next').onclick=next;$('#blend').onclick=blend;
  $('#seek').oninput=e=>{
    if(scrubbing===null){resume=MixAudio.active;pause()}
    manual='seek';scrubbing=Number(e.target.value);dirty=true;
  };
  $('#seek').onchange=()=>{if(scrubbing!==null)move(scrubbing,resume)};
  $('#seek').onpointercancel=()=>{if(scrubbing!==null)move(scrubbing,resume)};
  let audible=.55;
  function volume(level) {
    level=clamp(level);setRange($('#level'),level);
    if(level)audible=level;
    MixAudio.volume(level);icon($('#mute'),level?'volume':'mute');
    $('#mute').setAttribute('aria-label',level?'Mute':'Unmute');
  }
  $('#level').oninput=e=>volume(+e.target.value);$('#mute').onclick=()=>volume(+$('#level').value?0:audible);
  window.mixCommand=msg=>{
    const work={toggle,previous,next,pause,play:()=>{if(!MixAudio.active)play()},seek:()=>move(msg.seconds),
      volume:()=>volume(+$('#level').value+msg.delta/100)};
    work[msg.action]?.();
  };

  function scope(canvas,d,i,frame){
    const w=Math.round(canvas.clientWidth*2),h=Math.round(canvas.clientHeight*2);
    if(!w||!h)return;
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    let c=canvas.getContext('2d');c.clearRect(0,0,w,h);
    const track=d.track,wave=track.wave,offset=track.offset+d.sec;
    const hue=i?'#ff6229':(paperLook?'#252522':'#e4e2da'),cursor=Math.round(w*.27);
    const span=Math.min(track.duration,32*60/track.bpm),step=w/(span*track.bpm/60);
    const secPerPixel=span/w;
    c.strokeStyle='#88837355';c.lineWidth=1;
    c.beginPath();c.moveTo(0,h/2);c.lineTo(w,h/2);c.stroke();
    c.fillStyle='#827c6f4d';
    const phase=(d.sec*track.bpm/60)%4;
    for(let x=cursor-phase*step-12*step;x<w;x+=4*step)c.fillRect(x,0,1,h);
    for(let x=0;x<w;x+=4){
      const t=(x-cursor)*secPerPixel+offset,k=(t/track.duration)*wave.length;
      if(k<0||k>=wave.length)continue;
      const idx=Math.floor(k),value=wave[idx]+((wave[idx+1]||0)-wave[idx])*(k-idx);
      const bar=Math.max(2,Math.pow(value,1.32)*h*.97);
      c.fillStyle=hue;c.globalAlpha=x<cursor?.29:.74+.26*d.gain;
      c.fillRect(x,(h-bar)*.5,2.55,bar);
    }
    c.globalAlpha=1;
    c.fillStyle=hue;c.fillRect(cursor-1,0,2.5,h);
    c.beginPath();c.moveTo(cursor-6,0);c.lineTo(cursor+6,0);c.lineTo(cursor,7);c.fill();
  }
  function activity(f) {
    return MixView.status(f,plan);
  }
  function overlay(f) {
    for(let [i,d] of [f.left,f.right].entries()){
      const k=i?'B':'A';let title=shorten(d.track.title);
      if($('#track'+k).textContent!==title){
        write('#track'+k,title);$('#track'+k).title=d.track.title;
      }
      write('#time'+k,time(d.sec+(d.track.start||0)));scope($('#wave'+k),d,i,f);
    }
    write('#duration',time(Math.round(plan.duration)));write('#current',time(f.t));setRange($('#seek'),f.t);
    write('#bar','BAR '+String(f.bar).padStart(2,'0'));
    $('#activity').classList.toggle('live',f.blending);write('#activity',activity(f));
    write('#blend span',!f.transition?'Replay':f.blending?(f.playing?'Finish blend':'Resume blend'):'Mix now');
    const playLabel=f.playing?'Pause mix':'Play mix';
    if($('#play').getAttribute('aria-label')!==playLabel){
      $('#play').setAttribute('aria-label',playLabel);$('#play').title=playLabel+' · Space';icon($('#play'),f.playing?'pause':'play');
    }
    if(open && $('#curve'))curve(f.blending?f.u:0);
  }
  const idleDeck={sec:0,cut:0,meter:0,gain:0,pitch:0,track:{duration:1,title:'Play Room',wave:[]}};
  function spotTarget(f){
    const over=mixControls.get();
    const coord=(deck,ctl)=>{
      const i=deck==='B'?1:0;
      if(ctl==='gain')return {x:clear?(i?819:774):(i?372:336),y:clear?308:253.8,label:'GAIN '+deck};
      if(ctl==='tempo')return {x:clear?(i?1273:612):(i?686.5:223.8),y:clear?307:284.5,label:'TEMPO '+deck};
      if(ctl==='high')return {x:clear?(i?819:774):(i?372:336),y:clear?75:79.12,label:'HIGH '+deck};
      if(ctl==='mid')return {x:clear?(i?819:774):(i?372:336),y:clear?118:108.64,label:'MID '+deck};
      if(ctl==='cut')return {x:clear?(i?819:774):(i?372:336),y:clear?161:138.16,label:'LOW '+deck};
      return null;
    };
    for(const deck of ['A','B']){
      for(const ctl of ['cut','mid','high','gain','tempo']){
        if(over[deck][ctl]!=null){
          const c=coord(deck,ctl);
          return c?{...c,intensity:.92,manual:true,caption:c.label+'  ·  MANUAL'}:null;
        }
      }
    }
    if(!f.playing||!f.blending||!f.transition)return null;
    const u=f.u||0;
    if(f.bass>.12){
      const c=coord(f.left.cut>=f.right.cut?'A':'B','cut');
      return c?{...c,intensity:.86,manual:false,caption:c.label+'  ·  BASS SWAP'}:null;
    }
    const incoming=u<.5?'B':'A';
    const c=coord(incoming,'gain');
    return c?{...c,intensity:.78,manual:false,caption:c.label+'  ·  BLEND'}:null;
  }
  function render(now) {
    requestAnimationFrame(render);
    let playing=MixAudio.active;
    const still=calm.matches,pace=still?400:1000/45;
    if((playing||still)&&now-lastDraw<pace&&!dirty)return;
    const t=scrubbing??MixAudio.clock();
    if(playing&&plan&&t>=plan.duration){MixAudio.halt(plan.duration);playing=false}
    const force=dirty||wasPlaying!==playing;
    const raw=plan?MixPlan.frame(plan,t,playing):{t,beat:0,bpm:style().bpm,cross:.5,left:idleDeck,right:idleDeck,master:0,playing:false,transition:null,blending:false,bass:0,index:0,bar:1};
    const f=mixControls.effective(raw,now/1000,playing&&scrubbing===null);
    if(plan&&(playing||force))overlay(f);
    const spot=spotTarget(f);
    const cap=$('#spotCaption');
    if(cap){
      const show=!!spot&&view!=='automix';
      cap.hidden=!show;
      if(show){cap.textContent=spot.caption;cap.classList.toggle('manual',!!spot.manual)}
    }
    if(scene&&view!=='automix')scene.draw(f,now,force,still,spot);
    MixPanel.update(f,plan,{playing,loading,scrubbing,manual,overrides:mixControls.get(),styleId:id,styleName:style().name,reducedMotion:still,now:now/1000,big:view==='automix'});
    wasPlaying=playing;lastDraw=now;dirty=false;
  }

  // The drawer is deliberately outside the canvas. Every operation also works
  // with a keyboard and with VoiceOver, including ordering a set and changing BPM.
  const body=$('#drawerBody'),foot=$('#drawerFooter');
  function node(tag,content='',className=''){
    let e=document.createElement(tag);e.className=className;if(content)e.textContent=content;return e;
  }
  function button(text,work,cl='action'){
    let b=node('button',text,cl);b.onclick=work;return b;
  }
  let visit=0;
  function show(title){
    lastFocus=document.activeElement;open=true;visit++;
    $('.desk').inert=true;$('#shade').hidden=false;write('#panelTitle',title);
    body.replaceChildren();foot.replaceChildren();body.scrollTop=0;$('#close').focus();
  }
  function close(){
    open=false;visit++;$('.desk').inert=false;$('#shade').hidden=true;
    body.replaceChildren();foot.replaceChildren();lastFocus?.focus?.();
  }
  $('#close').onclick=close;$('#shade').onclick=e=>{if(e.target===$('#shade'))close()};
  function curve(u) {
    let canvas=$('#curve');if(!canvas)return;
    const p=style(),ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
    ctx.clearRect(0,0,w,h);ctx.strokeStyle='#d9d7ce';ctx.lineWidth=1;
    for(let k=0;k<=p.bars;k++)ctx.fillStyle='#d9d7ce',ctx.fillRect(k*(w-2)/p.bars,0,1.4,h);
    ctx.fillStyle='#e8551819';ctx.fillRect((p.swap-p.soft/2)*w,0,p.soft*w,h);
    for(let [index,col] of ['#1c1b1a','#e34a12'].entries()){
      ctx.beginPath();ctx.strokeStyle=col;ctx.lineWidth=4;
      for(let x=0;x<=w;x+=2){const g=MixPlan.blend(p,x/w);ctx.lineTo(x,5+(1-(index?g.to:g.from))*(h-10))}
      ctx.stroke();
    }
    ctx.fillStyle='#3f3e37';ctx.fillRect(u*(w-3),0,3,h);
  }
  $('#profile').onclick=()=>{
    const p=style(),local=p.profile;show(p.name);
    const intro=node('section'),stats=node('div','','numbers'),details=node('section');
    for(let [n,label] of [[p.bpm.toFixed(1),'Beats per minute'],[p.bars,'Blend bars']]){
      let box=node('div');box.append(node('span',String(n),'big'),node('p',label));stats.append(box);
    }
    const chart=node('canvas');chart.width=720;chart.height=224;chart.id='curve';chart.setAttribute('aria-label','Deck levels and bass handoff');
    intro.append(node('span',local?'Local tempo · preset transition':'Hand-tuned preset','eyebrow'),stats,node('p',p.copy,'lead'),
      chart,node('p','The lines show the outgoing and incoming levels. The shaded bars mark the bass handoff. Short recordings can limit the overlap.'));
    details.append(node('h3','How this style works'));
    if(local) {
      details.append(node('p','The tempo estimate uses '+local.windows+' sections from '+local.sets+' labelled sets. Holding out one show at a time gave a mean error of '+local.flatMae.toFixed(2)+' BPM. The blend shape and EQ moves are hand-tuned.'));
    } else {
      details.append(node('p','There aren’t enough separately labelled solo sets for this profile. The tempo, overlap and EQ moves are hand-tuned.'));
    }
    details.append(node('h3','Tune & play'),node('p','The tuner checks the opening and closing sections of each local file. It compares pitch, bass, brightness, level and tempo, then chooses an order for a preset energy curve. Your original playlist stays intact.'));
    details.append(node('h3','Hands on the decks'),node('p','Turn a jog wheel to scrub, tap its display to zoom or drag the crossfader to move through a blend. Cue returns to the start of a deck. Each pad jumps to a point on its bar grid. Drag the case to orbit, hold Shift to pan and double-click to reset.'));
    details.append(node('p','The decks change playback speed to match tempo, which also shifts pitch. Check beat estimates in Music. The artists did not make or endorse these presets.'));
    body.append(intro,details);
    foot.append(button('Back to the mix',close));
    curve(0);dirty=true;
  };

  const normal=s=>s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  function matches(songs,locals) {
    const byName=new Map();
    for(let track of locals){
      const k=normal(track.title.replace(/^\s*\d{1,3}[.)_-]\s*/,''));
      if(!byName.has(k))byName.set(k,[]);
      byName.get(k).push(track);
    }
    return songs.map(s=>{
      const artists=[s.artists.join(' '),s.artists[0]].filter(Boolean);
      const names=artists.flatMap(a=>[a+' '+s.title,s.title+' '+a]);
      names.push(s.title);
      for(let name of names){
        const group=byName.get(normal(name));if(group?.length===1)return group[0];
      }
      return null;
    });
  }
  function openMusic(){
    let list=queue.slice(),mode='queue',highlights=quick,currentSource=source;
    show('Music');
    const tabs=node('div','','tabs'),page=node('div'),apply=button('Load mix',()=>{
      if(list.length<2)return;
      close();loadQueue(list,currentSource,highlights);
    });
    const choices=portable?[['queue','Queue'],['files','Local files'],['playlist','Playlist']]:
      [['queue','Queue'],['files','Library'],['playlist','Spotify']];
    for(const [key,title] of choices){
      const tab=button(title,()=>select(key),'pill');tab.dataset.page=key;tabs.append(tab);
    }
    body.append(tabs,page);
    const modeLabel=node('label'),full=node('input');full.type='checkbox';full.checked=!highlights;
    full.onchange=()=>{highlights=!full.checked};
    modeLabel.append(full,' Full songs (up to 10 min each)');
    const tune=button('Tune & play',()=>{
      if(list.length<2)return;
      close();loadQueue(list,currentSource,highlights,true,true);
    });
    tune.title='Find an order for '+style().name+' using the audio on this device';
    const actions=node('div','','loadActions');actions.append(apply,tune);
    const status=node('p');foot.append(status,modeLabel,actions);
    function count(){
      apply.disabled=tune.disabled=list.length<2||list.length>12;apply.textContent='Load mix · '+list.length;
      status.textContent=list.length<2?'Choose at least two tracks.':'Tune & play reorders local tracks for '+style().name+'. Load mix keeps your order. Audio plays here.';
    }
    function add(row){
      if(list.some(t=>t.id===row.id))list=list.filter(t=>t.id!==row.id);
      else if(list.length<12)list.push(row);
      else toast('One mix holds up to 12 recordings.');
      currentSource='My queue';count();
    }
    function renderQueue(){
      page.replaceChildren();
      const quickList=node('section');quickList.append(node('h3','Ready to play'));
      const from=(tracks,title)=>{
        if(tracks.length<2)return;
        quickList.append(button(title+' · '+tracks.length,()=>{
          close();loadQueue(tracks,title,true,true);
        }));
      };
      from(library.cues,'Your sets');
      if(library.tracks.length>=2)from(library.tracks.slice(0,6),'Your library');
      if(demoEnabled||library.tracks.length<2)from(library.demo,'Demo reels');
      if(quickList.childElementCount>1)page.append(quickList);
      const selected=node('section');
      selected.append(node('h3','Playing order'),node('p','Use the arrows to reorder. Adjust a BPM if a beat estimate sounds off.'));
      if(!list.length)selected.append(node('p','Pick tracks from '+(portable?'Local files':'Library')+' to start.'));
      for(let [i,row] of list.entries()){
        let li=node('div','','row'),s=node('span',row.title,'song');
        let t=plan?.items.find(a=>a.track.id===row.id)?.track;
        const desc=[row.folder,row.start?time(row.start):null,t?.confidence<.14?'Check tempo':null].filter(Boolean).join(' · ');
        s.append(node('small',desc));
        li.append(node('span',String(i+1).padStart(2,'0'),'num'),s);
        const bpm=node('input');bpm.type='number';bpm.min=100;bpm.max=136;bpm.step=.1;
        bpm.placeholder='BPM';bpm.value=row.override||(t?Number(t.bpm.toFixed(1)):'');bpm.setAttribute('aria-label','BPM for '+row.title);
        bpm.onchange=()=>{
          if(bpm.value&&!(+bpm.value>=100&&+bpm.value<=136)){bpm.value='';toast('BPM must be between 100 and 136.')}
          list[i]={...list[i],override:Number(bpm.value)||undefined};
        };
        const up=button('↑',()=>{[list[i-1],list[i]]=[list[i],list[i-1]];currentSource='My queue';renderQueue()},'move');
        const down=button('↓',()=>{[list[i+1],list[i]]=[list[i],list[i+1]];currentSource='My queue';renderQueue()},'move');
        up.disabled=!i;down.disabled=i===list.length-1;
        up.setAttribute('aria-label','Move '+row.title+' up');down.setAttribute('aria-label','Move '+row.title+' down');
        const del=button('×',()=>{list.splice(i,1);currentSource='My queue';count();renderQueue()},'remove');
        del.setAttribute('aria-label','Remove '+row.title);
        li.append(bpm,up,down,del);selected.append(li);
      }
      if(list.length)selected.append(button('Clear queue',()=>{list=[];count();renderQueue()}));
      page.append(selected);
    }
    function files(){
      if(portable){
        page.append(node('h3','Mix files from this device'),node('p','Choose up to 12 local recordings. For this portable demo, stick to short songs. Your files stay in this browser.'));
        const input=node('input');input.type='file';input.accept='audio/*,.wav,.flac,.mp3,.m4a,.aac';input.multiple=true;
        input.onchange=()=>{
          const files=[...input.files];
          if(!files.length)return;
          if(files.length>12||files.reduce((sum,f)=>sum+f.size,0)>150000000){
            toast('Choose up to 12 tracks under 150 MB in total.');return;
          }
          list=files.map((file,i)=>({id:'local-'+i+'-'+file.name,key:'file'+i,file,title:file.name.replace(/\.[^.]+$/,''),folder:'Local files'}));
          library.tracks=list.slice();currentSource='Local files';select('queue');
        };
        page.append(input);
      }else{
        page.append(node('h3','Play Room library'),node('p','Choose tracks in order. Highlights take a short section of each recording. For a long set, enter a cue in seconds.'));
      }
      const search=node('input');search.type='search';search.placeholder='Find a recording';search.setAttribute('aria-label','Search local music');
      const results=node('div');
      function find(){
        const query=normal(search.value);results.replaceChildren();
        const subset=library.tracks.filter(r=>normal(r.title+' '+r.folder).includes(query)).slice(0,120);
        for(let r of subset) {
          const row=node('div','','row');
          const addButton=button('',()=>{add(r);find()},'rowButton');
          let num=node('span','','num'),s=node('span',r.title,'song');
          s.append(node('small',r.folder));addButton.append(num,s);
          const picked=list.findIndex(t=>t.id===r.id);
          num.textContent=picked>=0?String(picked+1).padStart(2,'0'):'+';
          addButton.setAttribute('aria-pressed',picked>=0);row.append(addButton);
          if(!portable&&picked>=0) {
            const cue=node('input');cue.type='number';cue.min=0;cue.max=86399;cue.placeholder='sec';
            cue.value=list[picked].start??'';cue.setAttribute('aria-label','Cue in seconds for '+r.title);
            cue.onchange=()=>{list[picked]={...list[picked],start:cue.value===''?undefined:Math.round(clamp(Number(cue.value),0,86399))}};
            row.append(cue);
          }
          results.append(row);
        }
        if(!subset.length)results.append(node('p','No matching recordings.'));
      }
      if(!portable||library.tracks.length){search.oninput=find;page.append(search,results);find()}
      if(!portable){
        api('/api/mix').then(fresh=>{library.tracks=fresh.tracks;if(mode==='files'&&open)find()}).catch(error);
      }
    }
    function matchSection(songs,target) {
      target.replaceChildren();
      const found=matches(songs,library.tracks),summary=node('p');
      const use=button('',()=>{
        list=found.filter(Boolean).slice(0,12);currentSource='Playlist';select('queue');
      });
      function refresh(){
        const n=found.filter(Boolean).length;
        summary.textContent=n+' of '+songs.length+' titles matched local files. Only local audio can be mixed.';
        use.textContent='Use '+Math.min(12,n)+' local matches';use.hidden=n<2;
      }
      target.append(summary,use);refresh();
      // Only allocate a picker when needed. The library can have thousands
      // of rows and a playlist can have hundreds of titles.
      const picker=node('select');picker.setAttribute('aria-label','Choose a local recording');
      picker.className='matchPicker';
      for(let [i,song] of songs.entries()){
        const li=node('div','','row'),title=node('span',song.title,'song');
        const detail=node('small'),describe=()=>detail.textContent=
          [song.artists.join(', '),found[i]?'Local · '+found[i].title:'No local file'].filter(Boolean).join(' · ');
        describe();title.append(detail);
        li.append(node('span',String(i+1),'num'),title);
        if(library.tracks.length){
          const choose=button('File',()=>{
            if(li.nextElementSibling===picker){picker.remove();return}
            if(!picker.options.length){
              picker.add(new Option('Skip this title',''));
              for(let [j,t] of library.tracks.entries())picker.add(new Option(t.title+' · '+t.folder,j));
            }
            picker.value=found[i]?String(library.tracks.indexOf(found[i])):'';
            picker.onchange=()=>{
              found[i]=picker.value===''?null:library.tracks[Number(picker.value)];
              picker.remove();describe();refresh();choose.focus();
            };
            li.after(picker);picker.focus();
          },'pill');
          choose.setAttribute('aria-label','Choose local file for '+song.title);li.append(choose);
        }
        if(/^spotify:track:[a-zA-Z0-9]{10,40}$/.test(song.uri||'')){
          li.append(button('Spotify ↗',()=>MixAudio.msg('openURL',{url:'https://open.spotify.com/track/'+song.uri.split(':').pop()}),'pill'));
        }
        target.append(li);
      }
    }
    function playlist(){
      const result=node('section');
      page.append(node('h3','Use a playlist as a track list'),node('p','Match titles to recordings on this device in playlist order. Spotify streams never enter the mixer or the tempo model.'));
      if(!portable) {
        const selectList=node('select');selectList.setAttribute('aria-label','Spotify playlists');
        const brand=button('Open in Spotify ↗',()=>{
          const uri=selectList.value;
          const suffix=uri==='spotify:collection:tracks'?'collection/tracks':
            /^spotify:playlist:[A-Za-z0-9]{10,40}$/.test(uri)?'playlist/'+uri.split(':').pop():'';
          MixAudio.msg('openURL',{url:'https://open.spotify.com/'+suffix});
        },'pill spotifyBrand');
        brand.title='Open in Spotify';page.append(brand);
        const option=(v,t)=>{let el=node('option',t);el.value=v;selectList.append(el)};
        option('','Choose a saved playlist…');
        const help=node('p');
        const request=visit;
        api('/api/spotify/search').then(data=>{
          if(request!==visit)return;
          for(let item of data.items||[])if(item.kind==='playlist')option(item.uri,item.title);
          if(selectList.options.length===1)help.textContent='Connect Spotify from Music in Play Room first.';
        }).catch(()=>{help.textContent='Connect Spotify from Music in Play Room, or paste titles below.'});
        const link=node('input');link.type='text';link.placeholder='Or paste a Spotify playlist URL';link.setAttribute('aria-label','Spotify playlist URL or URI');
        const load=button('Match playlist',async()=>{
          const input=link.value.trim();
          const match=input.match(/^(?:spotify:playlist:|https:\/\/open\.spotify\.com\/(?:intl-[a-z]+\/)?playlist\/)([A-Za-z0-9]{10,40})(?:[?#].*)?$/);
          const uri=input?(match?'spotify:playlist:'+match[1]:''):selectList.value;
          if(!uri){toast('Choose a playlist or paste a valid playlist link.');return}
          load.disabled=true;result.replaceChildren();
          try{
            let data;
            for(let i=0;i<14;i++){
              if(visit!==request)return;
              help.textContent='Reading playlist titles…';
              data=await action({action:'mixPlaylist',uri});
              if(data.ready&&data.cached>=Math.min(500,data.length))break;
              await new Promise(resolve=>setTimeout(resolve,650));
            }
            if(request!==visit)return;
            if(!data.items?.length)throw Error('No track titles are available yet. Try again or paste titles below.');
            help.textContent=data.items.length<data.length?'Showing '+data.items.length+' available titles of '+data.length+'.':'';
            matchSection(data.items,result);
          }catch(e){help.textContent=e.message}finally{load.disabled=false}
        });
        page.append(selectList,help,link,load);
      }
      const paste=node('section'),box=node('textarea');
      box.setAttribute('aria-label','Playlist titles');box.placeholder='Artist – Title\nOr one filename per line';
      paste.append(node('h3','Paste a track list'),node('p',portable?'Choose local files first, then paste one title per line.':'Paste a list to match it by title.'),box,button('Match titles',()=>{
        const songs=box.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean).slice(0,500).map(s=>{
          const parts=s.replace(/^\d+[\.\)]\s+/,'').split(/\s+[-–—]\s+/);
          return {title:parts.pop(),artists:parts};
        });
        if(!songs.length){toast('Paste at least one title.');return}
        matchSection(songs,result);
      }));
      page.append(paste,result);
    }
    function select(key) {
      mode=key;visit++;page.replaceChildren();body.scrollTop=0;
      for(let b of tabs.children)b.setAttribute('aria-selected',b.dataset.page===key);
      if(key==='queue')renderQueue();else if(key==='files')files();else playlist();
      count();
    }
    select(mode);
  }
  $('#crate').onclick=openMusic;
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'){
      if(open)close();else if(document.body.classList.contains('expanded'))expand();
      else if(document.body.classList.contains('duo'))device(false);
      else if(!portable)$('#back').click();
      return;
    }
    if(open||e.metaKey||e.ctrlKey||e.altKey||/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))return;
    if(e.key===' '&&e.target.tagName!=='BUTTON'){e.preventDefault();if(!e.repeat)toggle()}
    if(e.key==='ArrowRight'&&e.target!==hardware)move(MixAudio.clock()+5);
    if(e.key==='ArrowLeft'&&e.target!==hardware)move(MixAudio.clock()-5);
    if(e.key==='f')expand();
    if(e.key==='c')toggleControls();
    if(e.key==='m')$('#mute').click();
    if(/^[1-4]$/.test(e.key))switchStyle(['km','adam','me','rampa'][+e.key-1]);
  });
  async function init(){
    initRig();MixPanel.init({actions:{deck:deckAction,cross:crossAction,control:controlAction}});displayStyle();wait('Preparing the decks…');requestAnimationFrame(render);
    try {
      library=portable?{tracks:[],demo:bundle.tracks,cues:[],profiles:bundle.profiles}:await api('/api/mix');
      displayStyle();wait('');
      if(library.cues.length>=2)await loadQueue(library.cues,'Your sets',true);
      else if(library.tracks.length>=2)await loadQueue(library.tracks.slice(0,4),'Your library',true);
      else if((demoEnabled||portable)&&library.demo.length>=2)await loadQueue(library.demo,'Demo reels',true);
      else write('#activity','Open Music to choose recordings.');
    }catch(e){wait('');error(e);write('#activity','Open Music to choose recordings.')}
  }
  init();
})();

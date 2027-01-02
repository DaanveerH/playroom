'use strict';
// Unified Visual stage: Room (3D acoustic home) | Deck (live 3D DJ hardware) with click-to-swap corner inset.
// "The mixer is the house": in Live Deck mode, each channel fader and Bass/Treble knob reflects and directly
// controls a real Play Room room, while platters, meters and lighting respond truthfully to what is playing.
const Visual=(()=>{
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const savedMode=()=>{try{return localStorage.getItem('playroom-visual-mode')==='room'?'room':'deck'}catch{return 'deck'}};
  const savedRig=()=>{try{return localStorage.getItem('playroom-visual-rig')||'ow'}catch{return 'ow'}};

  let mode=savedMode(), rigId=savedRig(), scene=null, raf=0, lastDraw=0, dirty=true;
  let eventsTrack='', eventsData=null, eventsBusy=false;
  let activeSpot=null, spotClearTimer=0, sendTimers=new Map(), roomDraft=new Map();

  const isVisualActive=()=>$('#visual')?.classList.contains('active');
  const eqToKnob=v=>clamp((10-(Number(v)||0))/20,0,1);   // +10 -> 0 (clockwise full), 0 -> 0.5, -10 -> 1 (cut)
  const knobToEq=k=>Math.round(clamp(10-k*20,-10,10));
  const fmtEq=v=>(v>0?'+':'')+v;

  function houseRooms(){
    const list=(state.rooms||[]).slice(), playing=playingRooms();
    list.sort((a,b)=>(playing.includes(b.id)?1:0)-(playing.includes(a.id)?1:0));
    return list;
  }

  function roomValue(r,field){
    const d=roomDraft.get(r.id);
    if(d&&field in d)return d[field];
    return r[field]||0;
  }

  function queueSend(key,fn){
    clearTimeout(sendTimers.get(key));
    sendTimers.set(key,setTimeout(fn,90));
  }

  function setSpot(x,y,caption,manual=true,ttl=1400){
    activeSpot={x,y,intensity:.9,manual,caption};
    const cap=$('#visualSpotCaption');
    if(cap){cap.textContent=caption;cap.classList.toggle('manual',manual);cap.hidden=false}
    clearTimeout(spotClearTimer);
    if(ttl>0)spotClearTimer=setTimeout(()=>{
      activeSpot=null;
      if(cap)cap.hidden=true;
      dirty=true;
    },ttl);
    dirty=true;
  }

  function handleControl(action,item,value){
    const hintEl=$('#visualHint');
    if(action==='hint'){
      const rooms=houseRooms();
      let label='';
      if(item){
        const r=rooms[item.i];
        if(item.control==='gain'&&r)label=`${r.name} · Volume — drag to adjust`;
        else if(item.control==='cut'&&r&&!r.local)label=`${r.name} · Bass (${fmtEq(roomValue(r,'bass'))}) — turn to adjust`;
        else if(item.control==='high'&&r&&!r.local)label=`${r.name} · Treble (${fmtEq(roomValue(r,'treble'))}) — turn to adjust`;
        else if(item.kind==='play')label=state.playing?'Pause playback':'Play';
        else if(item.kind==='cue'&&r)label=`${r.name} · Toggle room`;
        else label=item.hint||'';
      }
      if(hintEl){hintEl.textContent=label;hintEl.hidden=!label}
      return;
    }
    if(!state.connected)return;
    const rooms=houseRooms(), r=rooms[item.i];
    if(action==='end'&&!item.control){
      if(item.kind==='play'){run(state.playing?'pause':'play');return}
      if(item.kind==='cue'&&r){toggleRoom(r.id);return}
      return;
    }
    if(!item.control||!r)return;
    if(action==='start'){
      item.angle=item.initial;
      item.before={volume:roomValue(r,'volume'),bass:roomValue(r,'bass'),treble:roomValue(r,'treble')};
      item.startVal=item.control==='gain'?item.before.volume/100:item.control==='cut'?eqToKnob(item.before.bass):item.control==='high'?eqToKnob(item.before.treble):.5;
      return;
    }
    if(action==='cancel'){
      if(item.started&&item.before){roomDraft.delete(r.id);dirty=true}
      return;
    }
    if(action==='end'){
      setTimeout(()=>roomDraft.delete(r.id),600);
      return;
    }
    if(action!=='scrub')return;
    const draft=roomDraft.get(r.id)||{};
    if(item.control==='gain'){
      let nextGain;
      if(item.kind==='fader')nextGain=clamp(value,0,1);
      else{
        const delta=Math.atan2(Math.sin(value-item.angle),Math.cos(value-item.angle));
        item.startVal=clamp(item.startVal+delta/4.2,0,1);item.angle=value;
        nextGain=item.startVal;
      }
      const vol=Math.round(nextGain*100);
      draft.volume=vol;roomDraft.set(r.id,draft);r.volume=vol;
      setSpot(item.cx,item.cy,`${r.name.toUpperCase()}  ·  VOL ${vol}%`,true,1600);
      queueSend('vol-'+r.id,()=>command('volume',{id:r.id,value:vol}).catch(()=>{}));
    }else if((item.control==='cut'||item.control==='high')&&!r.local){
      const delta=Math.atan2(Math.sin(value-item.angle),Math.cos(value-item.angle));
      item.startVal=clamp(item.startVal-delta/2.3,0,1);item.angle=value;
      const field=item.control==='cut'?'bass':'treble', eq=knobToEq(item.startVal);
      draft[field]=eq;roomDraft.set(r.id,draft);r[field]=eq;
      setSpot(item.cx,item.cy,`${r.name.toUpperCase()}  ·  ${field.toUpperCase()} ${fmtEq(eq)}`,true,1600);
      queueSend(field+'-'+r.id,()=>command('tune',{id:r.id,field,value:eq}).catch(()=>{}));
    }
    dirty=true;
  }

  async function loadEvents(id){
    if(eventsBusy||!id)return;
    eventsBusy=true;
    try{
      const data=await api('/api/events');
      eventsData=data;eventsTrack=id;
    }catch{eventsData=null}
    finally{eventsBusy=false;dirty=true}
  }

  function measuredEventAt(pos){
    if(!eventsData||eventsData.provenance!=='analyzed_track'||!eventsData.events?.length)return null;
    for(const ev of eventsData.events){
      const dt=pos-ev.t;
      if(dt>=0&&dt<2.6)return ev;
    }
    return null;
  }

  function buildLiveFrame(){
    const rooms=houseRooms(), playing=playingRooms(), bands=Viz.bandsAt(0);
    const pos=Viz.position(), dur=Math.max(1,state.duration||180);
    const hasSpec=!!bands, playingNow=!!(state.connected&&state.playing);
    const energy=hasSpec&&playingNow?clamp(bands.bass*.55+bands.mids*.35+bands.highs*.25,0,1):0;
    const mkDeck=(idx)=>{
      const r=rooms[idx], on=!!(r&&playing.includes(r.id));
      const gain=r?clamp(roomValue(r,'volume')/100,0,1):0;
      const cut=r&&!r.local?eqToKnob(roomValue(r,'bass')):0;
      const high=r&&!r.local?eqToKnob(roomValue(r,'treble')):0;
      const meter=playingNow&&on&&hasSpec?clamp(energy*(.35+.65*gain),0,1):0;
      return {
        item:r?{start:0,end:dur,rate:1}:null,
        sec:playingNow||pos>0?pos:0,
        gain, cut, mid:0, high, pitch:0, rate:1, meter,
        track:{
          title:idx===0?(state.title||'Play Room'):(r?r.name:'Standby'),
          duration:dur, bpm:120, offset:0, wave:[]
        }
      };
    };
    const left=mkDeck(0), right=mkDeck(1);
    const roomChannels=rooms.slice(0,6).map(r=>({
      id:r.id, name:r.name, on:playing.includes(r.id),
      volume:clamp(roomValue(r,'volume')/100,0,1),
      bass:r.local?0:roomValue(r,'bass'),
      treble:r.local?0:roomValue(r,'treble'),
      meter:playingNow&&playing.includes(r.id)&&hasSpec?clamp(energy*(.35+.65*(roomValue(r,'volume')/100)),0,1):0
    }));
    return {
      t:pos, beat:pos*2, bpm:120, cross:.5,
      left, right, rooms:roomChannels,
      master:playingNow&&hasSpec?energy:0,
      playing:playingNow, blending:false, bass:hasSpec?bands.bass:0,
      provenance:hasSpec?'analyzed_track':'metadata_only',
      index:0, bar:Math.max(1,Math.floor(pos/2)+1)
    };
  }

  function ensureRig(){
    const canvas=$('#visualDeckCanvas');
    if(!canvas||scene||typeof MixRig==='undefined')return;
    try{
      scene=MixRig.init(canvas,v=>{
        $$('#visualCameraBar button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.vcam===v)));
      },handleControl);
      scene.mount(rigId);
    }catch{scene=null}
  }

  function applyRig(next){
    rigId=next||'ow';
    try{localStorage.setItem('playroom-visual-rig',rigId)}catch{}
    const sel=$('#visualRigSelect');if(sel)sel.value=rigId;
    const stage=$('#visualDeckStage');
    if(stage)stage.dataset.rig=rigId;
    if(scene){scene.mount(rigId);dirty=true;startLoop()}
  }

  function setMode(next){
    mode=next==='room'?'room':'deck';
    try{localStorage.setItem('playroom-visual-mode',mode)}catch{}
    $$('#visualMode button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.vmode===mode)));
    const deckBox=$('#visualDeckStage'), roomBox=$('#visualStage'), inset=$('#visualInset'), insetLabel=$('#visualInsetLabel');
    const roomTools=$('#visualRoomTools'), deckTools=$('#visualDeckTools');
    if(deckBox)deckBox.hidden=mode!=='deck';
    if(roomTools)roomTools.hidden=mode!=='room';
    if(deckTools)deckTools.hidden=mode!=='deck';
    if(roomBox){
      if(mode==='deck'&&inset){
        if(stageBox.parentElement!==inset)inset.prepend(stageBox);
        homeView.setMode('waves');
        roomBox.hidden=true;
        inset.hidden=false;
        if(insetLabel)insetLabel.textContent='Room · click to swap';
      }else{
        if(isVisualActive()&&stageBox.parentElement!==roomBox)roomBox.append(stageBox);
        homeView.setMode('waves');
        roomBox.hidden=false;
        if(inset)inset.hidden=false;
        if(insetLabel)insetLabel.textContent='Deck · click to swap';
      }
      inset?.classList.toggle('inset-deck',mode==='room');
    }
    if(mode==='deck'&&isVisualActive()){
      ensureRig();
      dirty=true;
      startLoop();
    }
    renderHouseLegend();
    homeView.start();
  }

  function renderHouseLegend(){
    const box=$('#visualRoomLegend');
    if(!box)return;
    const rooms=houseRooms(), playing=playingRooms();
    if(mode!=='deck'||!rooms.length){box.hidden=true;return}
    box.hidden=false;
    box.replaceChildren(...rooms.slice(0,6).map((r,i)=>{
      const on=playing.includes(r.id), b=roomValue(r,'bass'), v=roomValue(r,'volume');
      const eqText=r.local?'':(b?` · Bass ${fmtEq(b)}`:'');
      return el('span',{className:'house-ch'+(on?' on':''),textContent:`CH ${i+1} · ${r.name} · ${v}%${eqText}`});
    }));
  }

  function frame(now){
    raf=0;
    if(!isVisualActive()||mode!=='deck'||document.hidden||setup.active)return;
    const still=calmMotion.matches, pace=still?300:1000/45;
    if(now-lastDraw<pace&&!dirty){raf=requestAnimationFrame(frame);return}
    ensureRig();
    if(scene){
      const f=buildLiveFrame();
      let spot=activeSpot;
      if(!spot&&f.playing&&!still){
        const ev=measuredEventAt(f.t);
        if(ev){
          const labels={bass_drop:'BASS DROP',bass_return:'BASS RETURN',energy_rise:'ENERGY BUILD'};
          const cap=$('#visualSpotCaption');
          if(cap){cap.textContent=labels[ev.kind]||ev.kind;cap.classList.remove('manual');cap.hidden=false}
          spot={x:354,y:170,intensity:.45*ev.strength,manual:false};
        }else if($('#visualSpotCaption')&&!activeSpot){
          $('#visualSpotCaption').hidden=true;
        }
      }
      scene.draw(f,now,dirty,still,spot);
    }
    lastDraw=now;dirty=false;
    if(state.playing||activeSpot)raf=requestAnimationFrame(frame);
  }

  function startLoop(){if(!raf&&isVisualActive()&&mode==='deck')raf=requestAnimationFrame(frame)}

  function update(){
    const id=state.connected&&state.currentId?state.currentId:'';
    if(id&&id!==eventsTrack&&!eventsBusy)loadEvents(id);
    if(!id){eventsTrack='';eventsData=null}
    renderHouseLegend();
    if(isVisualActive()&&mode==='deck'){
      ensureRig();
      dirty=true;
      startLoop();
    }
  }

  function mountForTab(name){
    if(name==='visual')setMode(mode);
    else if(name==='speakers'){
      if(stageBox.parentElement!==$('#roomsStage'))$('#roomsStage').append(stageBox);
      homeView.setMode('pick');
    }
  }

  // Wire controls
  $$('#visualMode button').forEach(b=>b.onclick=()=>setMode(b.dataset.vmode));
  $('#visualInset')?.addEventListener('click',()=>setMode(mode==='deck'?'room':'deck'));
  $('#visualRigSelect')?.addEventListener('change',e=>applyRig(e.target.value));
  $$('#visualCameraBar button').forEach(b=>b.onclick=()=>{if(scene){scene.camera(b.dataset.vcam);dirty=true;startLoop()}});
  $('#visualDeckCanvas')?.addEventListener('pointerdown',()=>{dirty=true;startLoop()});
  $('#visualDeckCanvas')?.addEventListener('wheel',()=>{dirty=true;startLoop()},{passive:true});
  $('#visualOpenMix')?.addEventListener('click',()=>{location.assign('/mix.html')});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)update()});
  window.addEventListener('resize',()=>{dirty=true;scene?.refresh();startLoop()});
  applyRig(rigId);

  return {update,setMode,mountForTab,applyRig,get mode(){return mode},get rigId(){return rigId}};
})();

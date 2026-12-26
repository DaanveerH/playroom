'use strict';
// ---- rooms: the music follows the rooms you light up. The newest choice wins while speakers regroup.
let roomTarget=null, roomBusy=false, homePlan=null, homeAsked=false, chipSignature='';
const other=side=>side==='left'?'right':'left';
function playingRooms(){return roomTarget||(state.rooms||[]).filter(r=>r.online&&r.coordinator===state.leader).map(r=>r.id)}
async function listenIn(ids){
  if(!ids.length){notice('Keep one room on. Use pause to stop the music.');return}
  roomTarget=ids;render();if(roomBusy)return;roomBusy=true;
  try{let sent;do{sent=roomTarget;const r=await api('/api/action',{action:'group',ids:sent});if(roomTarget===sent&&r.message)notice(r.message)}while(roomTarget!==sent)}
  catch(e){notice(e.message,true)}
  finally{roomBusy=false;roomTarget=null;await refresh()}
}
function setSide(room,side){if((room.side||'both')===side)return;room.side=side;render();run('side',{id:room.id,side})}
function toggleRoom(id){
  const room=(state.rooms||[]).find(r=>r.id===id);if(!room)return;
  if(!room.online){notice(room.name+' is not reachable right now.',true);return}
  const ids=new Set(playingRooms());
  if(ids.has(id))ids.delete(id);else{ids.add(id);if(room.pair)setSide(room,'both')}
  listenIn([...ids]);
}
function roomAt(place){return (state.rooms||[]).find(r=>state.layout?.[r.id]?.place===place)}
function toggleSpeaker(room,mine){
  if(!room.online){notice(room.name+' is not reachable right now.',true);return}
  const on=playingRooms().includes(room.id),side=room.side||'both';
  if(!on){setSide(room,mine);listenIn([...new Set([...playingRooms(),room.id])])}
  else if(side==='both')setSide(room,other(mine));
  else if(side===mine){if(playingRooms().length>1)toggleRoom(room.id);else notice('Keep one speaker on. Use pause to stop the music.')}
  else setSide(room,'both');
}
// In a stereo pair the blueprint's first speaker plays `first` (left or right); the next plays the other side.
const firstSide=room=>state.layout?.[room.id]?.first||'left';
function sideFor(room,index){return index===0?firstSide(room):other(firstSide(room))}
const cap=t=>t.charAt(0).toUpperCase()+t.slice(1);
function speakerLabels(r){const place=state.layout?.[r.id]?.place,list=(homePlan?.speakers||[]).filter(s=>s.place===place),first=firstSide(r);return [list[0]?.label||first,list[1]?.label||other(first)]}
function sideLabels(r){const first=firstSide(r),[a,b]=speakerLabels(r);return [[first,cap(a)],['both','Both'],[other(first),cap(b)]]}
function sidePicker(r){
  const pick=document.createElement('span');pick.className='sides';pick.setAttribute('role','group');pick.setAttribute('aria-label',r.name+' speakers');
  for(const [side,label] of sideLabels(r)){const b=document.createElement('button');b.textContent=label;b.setAttribute('aria-pressed',String((r.side||'both')===side));b.onclick=()=>setSide(r,side);pick.append(b)}
  return pick;
}
// One 3D view, moved between the Rooms and Visual tabs, so the camera and the graphics are shared.
const stageBox=document.createElement('div');stageBox.className='stage';$('#roomsStage').append(stageBox);
const homeView=Home.create(stageBox,{sample:delay=>Viz.bandsAt(delay),handlers:{room:place=>{const r=roomAt(place);if(r)toggleRoom(r.id)},speaker:(place,index)=>{const r=roomAt(place);if(r)toggleSpeaker(r,sideFor(r,index))}}});
function placeStage(name){const waves=name==='visual',box=waves?$('#visualStage'):name==='speakers'?$('#roomsStage'):null;if(box){if(stageBox.parentElement!==box)box.append(stageBox);homeView.setMode(waves?'waves':'pick')}}
// One map change at a time, each starting from the map the last one left.
let mapWrites=Promise.resolve();
function mapWrite(work){const done=mapWrites.then(work);mapWrites=done.catch(()=>{});return done}
const setup=Setup.create({root:$('#setup'),command,getState:()=>state,getPlan:()=>homePlan,loadHome:()=>loadHome(true),find:reconnect,done:()=>{tab('speakers');refresh()}});
const arranger=Arrange.create({view:homeView,panel:$('#arrangePanel'),getPlan:()=>homePlan,
  save:(plan,message)=>mapWrite(async()=>{await command('blueprint',{text:JSON.stringify(plan),keep:true});if(message)notice(message);await loadHome(true,true,true)}),
  onchange:active=>{document.body.classList.toggle('arranging',active);$('#arrange').setAttribute('aria-pressed',String(active));$('#arrange').textContent=active?'Arranging…':'Arrange';$('#arrangePanel').hidden=!active}});
const editMap=()=>{if(arranger.active)arranger.cancel();else if(homePlan?.rooms){$('main').scrollTop=0;arranger.start()}};
$('#arrange').onclick=editMap;
// Small changes to the plan are saved straight away; what plays where stays as it was.
const mapInUse=()=>{if(arranger.active)notice('Save or cancel your map changes first.');return arranger.active};
const savePlan=(change,message)=>mapWrite(async()=>{
  if(mapInUse())throw new Error('editing');
  const {automatic,error,...plan}=structuredClone(homePlan);change(plan);await command('blueprint',{text:JSON.stringify(plan),keep:true});notice(message);await loadHome(true,true);
});
$('#mapAngle').onclick=()=>{const angle=homeView.angle();savePlan(plan=>plan.view=angle,'The map will open from this angle.').catch(()=>{})};
$('#viewDrift').onclick=()=>{homeView.setDrift(!homeView.drift);viewTools()};
$('#viewTop').onclick=()=>homeView.look({tilt:84});$('#viewReset').onclick=()=>homeView.reset();
const viewTools=()=>{$('#viewDrift').classList.toggle('on',homeView.drift);$('#viewDrift').setAttribute('aria-pressed',String(homeView.drift))};viewTools();
function ambient(on){document.body.classList.toggle('ambient',on);homeView.start()}
$('#viewFill').onclick=()=>{ambient(true);notice('Esc brings the controls back.')};

// ---- Christmas: on by itself in December, and yours to switch off
function dress(){
  const on=Season.on,c=Season.colors(on),css=v=>`rgb(${v.join()})`,root=document.documentElement.style;
  document.body.classList.toggle('xmas',on);$('#garland').hidden=!on;
  root.setProperty('--bass',css(c.bass));root.setProperty('--mids',css(c.mids));root.setProperty('--highs',css(c.highs));
  homeView.refresh();Viz.dress();garland(performance.now());
}
Season.onchange=()=>{dress();Settings.render()};
let garlandAt=0,garlandRaf=0;
function garland(now){
  garlandRaf=0;const el=$('#garland');if(!Season.on||document.hidden||!el.clientWidth)return;
  if(now-garlandAt>=(calmMotion.matches?1000:state.playing?40:90)){
    garlandAt=now;const dpr=devicePixelRatio||1,w=el.clientWidth,h=el.clientHeight,left=el.getBoundingClientRect().left;
    if(el.width!==Math.round(w*dpr)||el.height!==Math.round(h*dpr)){el.width=Math.round(w*dpr);el.height=Math.round(h*dpr)}
    el.getContext('2d').setTransform(dpr,0,0,dpr,0,0);
    const boxes=$$('nav.tabs button').map(b=>b.getBoundingClientRect()),hooks=[...boxes.map(b=>b.left-left),Math.min(w,boxes.at(-1).right-left)];   // one string per tab
    Season.garland(el,{hooks,levels:state.playing?Viz.levels():null,playing:!!state.playing,time:now/1000});
  }
  if(state.playing)garlandRaf=setTimeout(()=>requestAnimationFrame(garland),34);else garlandRaf=setTimeout(()=>requestAnimationFrame(garland),homeView.asleep?2000:90);
}
document.addEventListener('visibilitychange',()=>{if(!garlandRaf)garland(performance.now())});
let homeKey='';
async function loadHome(force=false,keepView=false,own=false){
  const key=(state.rooms||[]).map(r=>r.id).join();if(!force&&(homeAsked&&key===homeKey||arranger.active))return;homeAsked=true;homeKey=key;
  try{const plan=await api('/api/home');if(arranger.active&&!own){homeAsked=false;return}homePlan=plan;homeView.setHome(homePlan,{keepView});chipSignature='';render()}catch{homeAsked=false}
}
// Blueprints: import a JSON file, export the current one as a starting point, or go back to the starter layout.
window.importBlueprint=text=>mapWrite(async()=>{if(mapInUse())return;await command('blueprint',{text});await loadHome(true)}).catch(()=>{});
function renderHome(){
  const rooms=state.connected?(state.rooms||[]):[],playing=playingRooms(),places={};
  if(state.connected)loadHome();
  for(const r of rooms){const entry=state.layout?.[r.id];if(entry?.place)places[entry.place]={name:r.name,on:playing.includes(r.id),pending:!!roomTarget,online:r.online,pair:!!r.pair,side:r.side||'both',first:entry.first||'left'}}
  homeView.update({places,playing:!!state.playing});
  $('#arrange').hidden=$('#mapAngle').hidden=!homePlan?.rooms;
  const signature=JSON.stringify([rooms.map(r=>[r.id,r.name,r.online,r.side,!!r.pair]),playing,state.layout,!!roomTarget,!!homePlan]);
  if(signature===chipSignature)return;chipSignature=signature;
  const box=$('#chips');
  keepFocus(box,()=>{box.replaceChildren();for(const r of rooms){
    const on=playing.includes(r.id),chip=document.createElement('button');
    chip.className='chip'+(on?' on':'');chip.textContent=r.name;chip.setAttribute('aria-pressed',String(on));chip.disabled=!r.online;chip.onclick=()=>toggleRoom(r.id);box.append(chip);
    if(r.pair&&on)box.append(sidePicker(r));
  }});
}


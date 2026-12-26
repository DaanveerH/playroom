'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
let token=location.hash.slice(1)||sessionStorage.getItem('playroom-token')||'';
sessionStorage.setItem('playroom-token',token);history.replaceState(null,'',location.pathname+location.search);
let state={}, editing=new Set(), libraryItems=[], noticeTimer, queryVersion=0, pinned=false;
const paths={play:'M8 5v14l11-7z',pause:'M7 5h3v14H7z M14 5h3v14h-3z',previous:'M6 5v14 M18 5L8 12l10 7z',next:'M18 5v14 M6 5l10 7-10 7z',volume:'M4 9v6h4l5 4V5L8 9z M17 8c3 2 3 6 0 8',mute:'M4 9v6h4l5 4V5L8 9z M17 9l5 6 M22 9l-5 6'};
function icon(n){return `<svg viewBox="0 0 24 24" fill="${['play','pause'].includes(n)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[n]}"></path></svg>`}
function clock(n){n=Math.max(0,Math.floor(n||0));return n>=3600?`${Math.floor(n/3600)}:${String(Math.floor(n/60)%60).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`:`${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`}
function fill(el){
  const min=+el.min,max=+el.max,p=(+el.value-min)/(max-min||1)*100;
  if(el.classList.contains('centered')){const zero=(0-min)/(max-min)*100;el.style.setProperty('--from',Math.min(zero,p)+'%');el.style.setProperty('--to',Math.max(zero,p)+'%')}
  el.style.setProperty('--fill',p+'%');
}
function notice(message,error=false){$('#notice').textContent=message;$('#notice').className='notice visible'+(error?' error':'');clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('#notice').className='notice',error?7000:3500)}

// ---- connection to the local controller
let recoveryPromise=null, recoveryResolve=null;
window.reconnectControl=newToken=>{token=newToken;sessionStorage.setItem('playroom-token',token);if(recoveryResolve)recoveryResolve(true);recoveryResolve=null;recoveryPromise=null;refresh()};
function recoverConnection(){
  if(recoveryPromise)return recoveryPromise;
  recoveryPromise=new Promise(resolve=>{
    recoveryResolve=resolve;
    if(window.webkit?.messageHandlers.native)window.webkit.messageHandlers.native.postMessage({action:'reconnect'});
    setTimeout(()=>{if(recoveryResolve===resolve){recoveryResolve=null;recoveryPromise=null;resolve(false)}},10000);
    if(!window.webkit?.messageHandlers.native)setTimeout(()=>resolve(true),500);
  });
  return recoveryPromise;
}
async function api(path,data){
  const retryable=!data;
  for(let attempt=0;attempt<2;attempt++){
    let res;
    try{res=await fetch(path,{method:data?'POST':'GET',headers:{'X-Playroom-Token':token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})})}
    catch(e){const recovered=await recoverConnection();if(retryable&&attempt===0&&recovered)continue;throw new Error(retryable?'Cannot connect yet. Try Find speakers again.':'The connection was interrupted. Check playback before trying that control again.')}
    if(res.status===403&&attempt===0&&await recoverConnection())continue;
    const result=await res.json();if(!res.ok)throw new Error(result.error||'Could not connect.');return result;
  }
  throw new Error('Connection is recovering. Please try again.');
}
async function command(action,extra={}){try{const r=await api('/api/action',{action,...extra});if(r.message)notice(r.message);return r}catch(e){notice(e.message,true);throw e}finally{setTimeout(refresh,350)}}
function run(action,extra){return command(action,extra).catch(()=>{})}

// Sliders send while you drag: one request in flight, the newest value wins.
function setupSlider(el,callback,display,live=false){
  let sending=false,pending=null,released=false;
  const settle=()=>{if(released&&!sending&&pending===null)editing.delete(el)};
  const send=async v=>{if(sending){pending=v;return}sending=true;try{await callback(v)}catch{}finally{sending=false;if(pending!==null){const next=pending;pending=null;send(next)}else settle()}};
  el.addEventListener('pointerdown',()=>{released=false;editing.add(el)});
  el.addEventListener('input',()=>{editing.add(el);fill(el);if(display)display(el.value);if(live)send(+el.value)});
  el.addEventListener('change',()=>{released=true;if(!live||!sending)send(+el.value);else pending=+el.value});
  el.addEventListener('pointercancel',()=>{released=true;settle()});el.addEventListener('blur',()=>{released=true;settle()});fill(el);
}
function setSlider(el,value,max){if(editing.has(el))return;if(max!==undefined)el.max=Math.max(1,max);el.value=value;fill(el)}
function nudgeVolume(delta){const value=Math.max(0,Math.min(100,(state.volume||0)+delta));state.volume=value;render();run('volume',{value})}

// ---- tabs
function tab(name){
  if(name!=='speakers'&&arranger.active){if(arranger.dirty){notice('Save or cancel your map changes first.');return}arranger.stop()}
  $$('nav.tabs button').forEach(b=>b.classList.toggle('active',b.dataset.tab===name));
  $$('.tab').forEach(s=>s.classList.toggle('active',s.id===name));
  if(name==='music')loadLibrary();
  if(name!=='visual')ambient(false);
  placeStage(name);
  $('main').scrollTop=0;render();
}
$$('nav.tabs button').forEach(b=>b.onclick=()=>tab(b.dataset.tab));

// ---- player
$('#previous').innerHTML=icon('previous');$('#next').innerHTML=icon('next');$('#play').innerHTML=icon('play');$('#miniPlay').innerHTML=icon('play');$('#mute').innerHTML=icon('volume');
setupSlider($('#volume'),value=>{state.volume=value;return command('volume',{value})},v=>$('#volumeValue').textContent=v,true);
setupSlider($('#seek'),seconds=>command('seek',{seconds}),v=>$('#elapsed').textContent=clock(+v));
$('#mute').onclick=()=>run('mute',{value:!state.muted});
$('#play').onclick=$('#miniPlay').onclick=()=>run(state.playing?'pause':'play');
$('#previous').onclick=()=>run('previous');$('#next').onclick=()=>run('next');
$('#back').onclick=()=>run('seek',{seconds:Math.max(0,(state.position||0)-15)});$('#forward').onclick=()=>run('seek',{seconds:(state.position||0)+15});
$('#jumpGo').onclick=()=>{const value=$('#jump').value.trim();if(!/^\d+(:[0-5]\d){1,2}$/.test(value)){notice('Enter a time like 24:30 or 1:04:30.',true);return}run('seek',{seconds:value.split(':').map(Number).reduce((a,b)=>a*60+b,0)})};
$('#jump').onkeydown=e=>{if(e.key==='Enter')$('#jumpGo').click()};
$('#bookmark').onclick=()=>run('bookmark');
let finding=false, findingError='';
async function reconnect(){if(finding)return;finding=true;findingError='';render();try{await command('reconnect');await refresh()}catch(e){findingError=e.message}finally{finding=false;render()}}
$('#connection').onclick=$('#reconnect').onclick=$('#findSpeakers').onclick=reconnect;
$('#pin').onclick=()=>{pinned=!pinned;$('#pin').classList.toggle('selected',pinned);window.webkit?.messageHandlers.native.postMessage({action:'pin',value:pinned})};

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
const setup=Setup.create({root:$('#setup'),command,getState:()=>state,getPlan:()=>homePlan,loadHome:()=>loadHome(true),find:reconnect,external:url=>openExternal(url),native:message=>window.webkit?.messageHandlers.native.postMessage(message),done:()=>{tab('speakers');refresh()}});
$('#setupAgain').onclick=()=>{if(!mapInUse())setup.open()};
const arranger=Arrange.create({view:homeView,panel:$('#arrangePanel'),getPlan:()=>homePlan,
  save:(plan,message)=>mapWrite(async()=>{await command('blueprint',{text:JSON.stringify(plan),keep:true});if(message)notice(message);await loadHome(true,true,true)}),
  onchange:active=>{document.body.classList.toggle('arranging',active);$('#arrange').setAttribute('aria-pressed',String(active));$('#arrange').textContent=active?'Arranging…':'Arrange';$('#arrangePanel').hidden=!active}});
const editMap=()=>{if(arranger.active)arranger.cancel();else if(homePlan?.rooms){$('main').scrollTop=0;arranger.start()}};
$('#arrange').onclick=$('#mapEdit').onclick=editMap;
$('#settings').onclick=()=>{tab('speakers');$('#mapSettings').open=true;$('#mapSettings').scrollIntoView({block:'start',behavior:calmMotion.matches?'auto':'smooth'})};
// Small changes to the plan are saved straight away; what plays where stays as it was.
const mapInUse=()=>{if(arranger.active)notice('Save or cancel your map changes first.');return arranger.active};
const savePlan=(change,message)=>mapWrite(async()=>{
  if(mapInUse())throw new Error('editing');
  const {automatic,error,...plan}=structuredClone(homePlan);change(plan);await command('blueprint',{text:JSON.stringify(plan),keep:true});notice(message);await loadHome(true,true);
});
$('#mapAngle').onclick=()=>{const angle=homeView.angle();savePlan(plan=>plan.view=angle,'The map will open from this angle.').catch(()=>{})};
let namesSignature='',removing='';
// The rooms themselves: rename, resize, add, remove. The server works out what has to move.
const editRoom=(change,message)=>mapWrite(async()=>{if(mapInUse())throw new Error('editing');await command('editRoom',change);if(message)notice(message);await loadHome(true,true)}).catch(()=>{});
function renderRoomNames(){
  const list=homePlan?.rooms||[],box=$('#roomNames'),shapes=!!(homePlan?.autoWalls);
  const span=(r,i)=>{const v=r.poly.map(p=>p[i]);return Math.max(...v)-Math.min(...v)};
  const signature=JSON.stringify([shapes,removing,list.map(r=>[r.id,r.name,span(r,0),span(r,1)])]);if(signature===namesSignature||/INPUT|SELECT/.test(document.activeElement?.tagName)&&box.contains(document.activeElement))return;namesSignature=signature;
  const focus=box.contains(document.activeElement)?document.activeElement.dataset.key:'';
  const make=(tag,className,text)=>{const e=document.createElement(tag);if(className)e.className=className;if(text)e.textContent=text;return e};
  const rows=list.map(r=>{
    const row=make('div','room-edit'),input=make('input');input.value=r.name;input.maxLength=60;input.setAttribute('aria-label','Name of '+r.name);
    input.onkeydown=e=>{if(e.key==='Enter')input.blur()};input.onchange=()=>{const name=input.value.trim();if(!name){input.value=r.name;return}savePlan(plan=>plan.rooms.find(p=>p.id===r.id).name=name,'Renamed to '+name+'.').catch(()=>{input.value=r.name})};row.append(input);
    if(shapes){
      for(const [axis,i] of [['width',0],['depth',1]]){
        const size=span(r,i),group=make('span','room-size'),step=by=>{const b=make('button','secondary',by<0?'−':'+');b.dataset.key=[r.id,axis,by].join();b.setAttribute('aria-label',`${r.name}: ${axis} ${by<0?'smaller':'larger'}`);b.disabled=size+by<4||size+by>200;b.onclick=()=>editRoom({op:'resize',id:r.id,axis,value:Math.round(size+by)});return b};
        group.append(step(-1),make('output','',(i?'D ':'W ')+Math.round(size*10)/10),step(1));row.append(group);
      }
      const remove=make('button','text-button',removing===r.id?'Really remove?':'Remove');remove.dataset.key=r.id+',remove';remove.setAttribute('aria-label',(removing===r.id?'Really remove ':'Remove ')+r.name);remove.disabled=list.length<2;
      remove.onclick=()=>{if(removing===r.id){removing='';editRoom({op:'remove',id:r.id},r.name+' is off the map.')}else{removing=r.id;renderRoomNames();setTimeout(()=>{if(removing===r.id){removing='';renderRoomNames()}},4000)}};input.after(remove);
    }
    return row});
  const add=make('div','room-add');
  if(shapes){
    const type=make('select');type.setAttribute('aria-label','Kind of room to add');for(const [v,t] of Setup.TYPES){const o=make('option','',t);o.value=v;type.append(o)}type.value='bedroom';
    const size=make('select');size.setAttribute('aria-label','Size of the room to add');for(const [v,,hint] of Setup.SIZES){const o=make('option','',v[0].toUpperCase()+v.slice(1)+' · '+hint.split(' (')[0]);o.value=v;size.append(o)}size.value='medium';
    const go=make('button','secondary','+ Add room');go.onclick=()=>editRoom({op:'add',type:type.value,size:size.value,name:type.selectedOptions[0].textContent},'Added to the right of your home.');add.append(type,size,go);
  }else add.append(make('p','footnote','This blueprint draws its own walls, so room sizes are changed in the file.'));
  box.replaceChildren(make('span','eyebrow',shapes?'ROOMS · SIZES IN FEET':'ROOM NAMES'),...rows,add);if(focus)box.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus();
}
$('#viewDrift').onclick=()=>{homeView.setDrift(!homeView.drift);viewTools()};
$('#viewTop').onclick=()=>homeView.look({tilt:84});$('#viewReset').onclick=()=>homeView.reset();
const viewTools=()=>{$('#viewDrift').classList.toggle('on',homeView.drift);$('#viewDrift').setAttribute('aria-pressed',String(homeView.drift))};viewTools();
function ambient(on){document.body.classList.toggle('ambient',on);homeView.start()}
$('#viewFill').onclick=()=>{ambient(true);notice('Esc brings the controls back.')};

// ---- Christmas: on by itself in December, and yours to switch off
function dress(){
  const on=Season.on,c=Season.colors(on),css=v=>`rgb(${v.join()})`,root=document.documentElement.style;
  document.body.classList.toggle('xmas',on);$('#season').classList.toggle('selected',on);$('#season').setAttribute('aria-pressed',String(on));$('#garland').hidden=!on;
  root.setProperty('--bass',css(c.bass));root.setProperty('--mids',css(c.mids));root.setProperty('--highs',css(c.highs));
  homeView.refresh();Viz.dress();garland(performance.now());
}
$('#season').onclick=()=>Season.toggle();Season.onchange=()=>dress();
let garlandAt=0,garlandRaf=0;
function garland(now){
  garlandRaf=0;const el=$('#garland');if(!Season.on||document.hidden||!el.clientWidth)return;
  if(now-garlandAt>=(calmMotion.matches?1000:state.playing?40:90)){
    garlandAt=now;const dpr=devicePixelRatio||1,w=el.clientWidth,h=el.clientHeight,left=el.getBoundingClientRect().left;
    if(el.width!==Math.round(w*dpr)||el.height!==Math.round(h*dpr)){el.width=Math.round(w*dpr);el.height=Math.round(h*dpr)}
    el.getContext('2d').setTransform(dpr,0,0,dpr,0,0);
    const hooks=[...$$('nav.tabs button').map(b=>b.getBoundingClientRect().left-left),w];
    Season.garland(el,{hooks,levels:state.playing?Viz.levels():null,playing:!!state.playing,time:now/1000});
  }
  if(state.playing)garlandRaf=requestAnimationFrame(garland);else garlandRaf=setTimeout(()=>requestAnimationFrame(garland),homeView.asleep?2000:90);
}
const calmMotion=matchMedia('(prefers-reduced-motion: reduce)');
document.addEventListener('visibilitychange',()=>{if(!garlandRaf)garland(performance.now())});
let homeKey='';
async function loadHome(force=false,keepView=false,own=false){
  const key=(state.rooms||[]).map(r=>r.id).join();if(!force&&(homeAsked&&key===homeKey||arranger.active))return;homeAsked=true;homeKey=key;
  try{const plan=await api('/api/home');if(arranger.active&&!own){homeAsked=false;return}homePlan=plan;homeView.setHome(homePlan,{keepView});chipSignature='';render()}catch{homeAsked=false}
}
// Blueprints: import a JSON file, export the current one as a starting point, or go back to the starter layout.
window.importBlueprint=text=>mapWrite(async()=>{if(mapInUse())return;await command('blueprint',{text});await loadHome(true)}).catch(()=>{});
$('#blueprintImport').onclick=()=>{if(window.webkit?.messageHandlers.native)window.webkit.messageHandlers.native.postMessage({action:'blueprint'});else $('#blueprintFile').click()};
$('#blueprintFile').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(file)window.importBlueprint(await file.text())};
$('#blueprintExport').onclick=()=>{const {automatic,error,...plan}=homePlan||{},text=JSON.stringify(plan,null,1),name=slugify(plan.name||'home')+'.blueprint.json';if(window.webkit?.messageHandlers.native){window.webkit.messageHandlers.native.postMessage({action:'saveBlueprint',text,name});return}const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
const slugify=t=>String(t).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'home';
$('#blueprintReset').onclick=()=>mapWrite(async()=>{if(mapInUse())return;await command('blueprintReset');await loadHome(true)}).catch(()=>{});
function renderHome(){
  const rooms=state.connected?(state.rooms||[]):[],playing=playingRooms(),places={};
  if(state.connected)loadHome();
  for(const r of rooms){const entry=state.layout?.[r.id];if(entry?.place)places[entry.place]={name:r.name,on:playing.includes(r.id),pending:!!roomTarget,online:r.online,pair:!!r.pair,side:r.side||'both',first:entry.first||'left'}}
  homeView.update({places,playing:!!state.playing});
  $('#arrange').hidden=!homePlan?.rooms;renderRoomNames();
  const signature=JSON.stringify([rooms.map(r=>[r.id,r.name,r.online,r.side,!!r.pair]),playing,state.layout,!!roomTarget,!!homePlan]);
  if(signature===chipSignature)return;chipSignature=signature;
  const box=$('#chips');box.replaceChildren();
  for(const r of rooms){
    const on=playing.includes(r.id),chip=document.createElement('button');
    chip.className='chip'+(on?' on':'');chip.textContent=r.name;chip.setAttribute('aria-pressed',String(on));chip.disabled=!r.online;chip.onclick=()=>toggleRoom(r.id);box.append(chip);
    if(r.pair&&on)box.append(sidePicker(r));
  }
  // Setup: which room on the map each Sonos room is, and which paired speaker is by the window.
  const place=$('#placement');place.replaceChildren();
  if(homePlan?.rooms)for(const r of rooms){
    const label=document.createElement('label');label.className='check';label.textContent=r.name+' is the';
    const select=document.createElement('select');select.setAttribute('aria-label',r.name+' place on the map');
    for(const p of [{id:'',name:'(not on the map)'},...homePlan.rooms.filter((p,i,all)=>all.findIndex(q=>q.name===p.name)===i)]){const o=document.createElement('option');o.value=p.id;o.textContent=p.name;select.append(o)}
    select.value=state.layout?.[r.id]?.place||'';select.onchange=()=>run('place',{id:r.id,place:select.value});label.append(select);place.append(label);
    if(r.pair){const [a,b]=speakerLabels(r),swap=document.createElement('button');swap.className='text-button';swap.textContent=`Swap ${r.name}: ${a} ↔ ${b} speakers`;swap.onclick=()=>run('place',{id:r.id,first:other(firstSide(r))});place.append(swap)}
  }
  $('#blueprintInfo').textContent=homePlan?(homePlan.error||(homePlan.automatic?'Starter layout, made from your Sonos rooms. Import a blueprint to draw your real home.':`Blueprint: ${homePlan.name} · ${homePlan.rooms.length} rooms · ${homePlan.speakers.length} speakers`)):'';
  $('#blueprintReset').hidden=!homePlan||!!homePlan.automatic&&!homePlan.error;
}

// ---- sound: profiles for everything playing, then one card per room
const PROFILES={balanced:[0,0,true],warm:[2,-1,true],bass:[8,1,true],voice:[-2,2,false]};
$$('[data-preset]').forEach(b=>b.onclick=async()=>{
  const [bass,treble,loudness]=PROFILES[b.dataset.preset];
  for(const r of state.rooms||[])if(playingRooms().includes(r.id))Object.assign(r,{bass,treble,loudness});
  soundSignature='';render();
  try{await command('preset',{preset:b.dataset.preset})}catch{}
});
$('#trueplayHelp').onclick=()=>{const url='https://support.sonos.com/article/tune-your-sonos-speakers-with-trueplay';if(window.webkit?.messageHandlers.native)window.webkit.messageHandlers.native.postMessage({action:'openURL',url});else window.open(url,'_blank','noopener')};
let soundSignature='';
function profileOf(r){return Object.keys(PROFILES).find(k=>{const [b,t,l]=PROFILES[k];return r.bass===b&&r.treble===t&&!!r.loudness===l})||''}
function renderSound(){
  const playing=playingRooms(),rooms=(state.connected?(state.rooms||[]):[]).slice().sort((a,b)=>playing.includes(b.id)-playing.includes(a.id));
  const active=rooms.filter(r=>playing.includes(r.id)),current=new Set(active.map(profileOf));
  $$('[data-preset]').forEach(b=>{b.setAttribute('aria-pressed',String(current.size===1&&current.has(b.dataset.preset)));b.disabled=!active.some(r=>!r.local)});
  $('#soundWhere').textContent=active.length?'Playing in '+active.map(r=>r.name).join(' + '):'';
  if(!$('#sound').classList.contains('active'))return;
  if([...editing].some(e=>$('#rooms').contains(e))||$$('#rooms select').includes(document.activeElement))return;
  const signature=JSON.stringify([rooms,playing,state.layout]);if(signature===soundSignature)return;soundSignature=signature;
  const box=$('#rooms');box.replaceChildren();
  if(!rooms.length){const p=document.createElement('p');p.className='empty';p.textContent='Your rooms will appear here when Sonos is nearby.';box.append(p);return}
  for(const r of rooms){
    const on=playing.includes(r.id),card=document.createElement('article');card.className='room-card'+(on?' on':'');
    const head=document.createElement('div');head.className='room-head';
    head.innerHTML='<div><strong></strong><small></small></div>';
    head.querySelector('strong').textContent=r.name;
    head.querySelector('small').textContent=!r.online?'Not reachable':on?(r.pair?'Playing · stereo pair':'Playing'):'Not playing';
    const toggle=document.createElement('button');toggle.className='chip'+(on?' on':'');toggle.textContent=on?'On':'Off';toggle.setAttribute('aria-pressed',String(on));toggle.setAttribute('aria-label',(on?'Stop playing in ':'Play in ')+r.name);toggle.disabled=!r.online;toggle.onclick=()=>toggleRoom(r.id);head.append(toggle);
    card.append(head);
    if(r.pair&&on){const row=document.createElement('div');row.className='control-row';const label=document.createElement('span');label.textContent='Speakers';row.append(label,sidePicker(r));card.append(row)}
    const slider=(label,field,min,max,value,send,format,centered)=>{
      const row=document.createElement('div');row.className='control-row slider-row';
      const name=document.createElement('label');name.textContent=label;
      const input=document.createElement('input');input.type='range';input.min=min;input.max=max;input.value=value;input.disabled=!r.online;input.setAttribute('aria-label',r.name+' '+label.toLowerCase());if(centered)input.classList.add('centered');
      const out=document.createElement('output');out.textContent=format(value);
      setupSlider(input,send,v=>{out.textContent=format(+v);r[field]=+v},true);
      if(centered)input.ondblclick=()=>{input.value=0;fill(input);out.textContent=format(0);r[field]=0;send(0)};
      row.append(name,input,out);return row;
    };
    const signed=v=>(v>0?'+':'')+v;
    card.append(slider('Volume','volume',0,100,r.volume||0,v=>command('volume',{id:r.id,value:v}),v=>v+'%'));
    if(r.local){box.append(card);continue}   // this Mac: its own sound output, no Sonos tuning
    card.append(slider('Bass','bass',-10,10,r.bass||0,v=>command('tune',{id:r.id,field:'bass',value:v}),signed,true));
    card.append(slider('Treble','treble',-10,10,r.treble||0,v=>command('tune',{id:r.id,field:'treble',value:v}),signed,true));
    const switches=document.createElement('div');switches.className='switches';
    for(const [field,title,hint] of [['loudness','Loudness','Fuller bass at low volume'],['trueplay','Trueplay','Your measured room tuning']]){
      if(field==='trueplay'&&!r.calibrated)continue;
      const label=document.createElement('label');label.className='switch';label.title=hint;
      const input=document.createElement('input');input.type='checkbox';input.checked=!!r[field];input.disabled=!r.online;input.onchange=()=>{r[field]=input.checked;run('tune',{id:r.id,field,value:input.checked})};
      label.append(input,document.createTextNode(title));switches.append(label);
    }
    const reset=document.createElement('button');reset.className='text-button';reset.textContent='Reset to flat';reset.disabled=!r.online;
    reset.onclick=async()=>{Object.assign(r,{bass:0,treble:0});soundSignature='';renderSound();await run('tune',{id:r.id,field:'bass',value:0});await run('tune',{id:r.id,field:'treble',value:0})};
    switches.append(reset);card.append(switches);box.append(card);
  }
  const calibrated=rooms.filter(r=>playing.includes(r.id)&&r.calibrated).length;
  $('#trueplayInfo').textContent=calibrated?'Saved room tuning is available. Switch it on in the room card.':'Measure your room in the Sonos phone app. You can switch the saved tuning on here afterwards.';
}

// ---- music library
$('#addFolder').onclick=()=>{if(window.webkit?.messageHandlers.native)window.webkit.messageHandlers.native.postMessage({action:'folder'});else notice('Open the Mac app to choose a folder.')};
window.addMusicFolder=path=>command('folder',{path}).then(()=>loadLibrary()).catch(()=>{});
$('#rescan').onclick=async()=>{try{notice('Finding music…');const r=await command('scan');notice(`${r.count} music files found.`);loadLibrary()}catch{}};
let queryTimer;
$('#query').oninput=()=>{++queryVersion;clearTimeout(queryTimer);queryTimer=setTimeout(loadLibrary,160)};
$('#searchForm').onsubmit=e=>{e.preventDefault();clearTimeout(queryTimer);loadLibrary()};
let source=localStorage.getItem('playroom-source')==='spotify'?'spotify':'local',spotifyWas=null;
const spotifyReady=()=>!!state.spotify?.connected;
function openExternal(url){if(window.webkit?.messageHandlers.native)window.webkit.messageHandlers.native.postMessage({action:'openURL',url});else window.open(url,'_blank','noopener')}
function renderSource(){
  $$('#source button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===source)));
  const spotify=source==='spotify',ready=spotifyReady();
  if(state.spotify){const now=!!state.spotify.ready;if(spotifyWas===false&&now){if(spotify)setTimeout(loadLibrary)}spotifyWas=now}
  const panel=$('#spotifySetup'),show=spotify&&!ready,signature=show?JSON.stringify(state.spotify):'';panel.hidden=!show;
  if(show&&panel.dataset.signature!==signature)panel.replaceChildren(Setup.SpotifyPanel(state,{command,external:openExternal}));panel.dataset.signature=signature;
  $('#searchForm').hidden=$('#library').hidden=$('#searchInfo').hidden=show;
  $('#spotifyDisconnect').hidden=!spotify||!ready;$('#localTools').hidden=spotify;
  $('#query').placeholder=spotify?'Search songs, albums, playlists':'Search artists, sets, years';
}
$$('#source button').forEach(b=>b.onclick=()=>{source=b.dataset.value;localStorage.setItem('playroom-source',source);libraryItems=[];renderSource();loadLibrary()});
$('#spotifyDisconnect').onclick=async()=>{try{await command('spotifyDisconnect');state.spotify={...state.spotify,connected:false};libraryItems=[];renderSource();renderLibrary()}catch{}};
async function loadLibrary(){
  const version=++queryVersion,spotify=source==='spotify',q=$('#query').value;renderSource();
  if(spotify&&!spotifyReady())return;
  if(spotify&&!state.spotify.ready){libraryItems=[];renderLibrary();$('#searchInfo').textContent='Starting Spotify…';return}
  if(spotify)$('#searchInfo').textContent=q.trim()?'Searching Spotify…':'Loading your playlists…';
  try{const r=await api((spotify?'/api/spotify/search?q=':'/api/library?q=')+encodeURIComponent(q));if(version!==queryVersion)return;libraryItems=r.items;if(!spotify){carols=r.musicBox||[];renderCarols()}renderLibrary();$('#searchInfo').textContent=spotify&&!q.trim()?'Your Spotify library':state.scanning&&!spotify?'Looking for music…':`${r.items.length} ${q.trim()?'match':'file'}${r.items.length===1?'':q.trim()?'es':'s'} · ${spotify?'on Spotify':'on this Mac'}`}catch(e){if(version===queryVersion){$('#searchInfo').textContent=spotify?'Spotify':'Music on this Mac';notice(e.message,true)}}
}
async function playSpotify(item){try{await command('spotifyPlay',{uri:item.uri});tab('playing')}catch{}}
async function playItem(item,withVideo=false){
  if(state.preparation?.active)return;
  if(withVideo&&item.id===state.currentId){nativeVideoAction('showVideo');tab('playing');return}
  try{const result=await command('playFile',{id:item.id,video:withVideo});if(result.preparing)state.preparation={active:true,id:item.id,title:item.title,progress:0};tab('playing')}catch{}
}
// Carols from the built-in music box: shown at Christmas, or while one is playing.
let carols=[];
function renderCarols(){
  $('#musicBox').hidden=!carols.length||source==='spotify'||!(Season.on||carols.some(c=>c.id===state.currentId));
  $('#carols').replaceChildren(...carols.map(c=>{const b=document.createElement('button');b.className='carol'+(c.id===state.currentId?' current':'');b.textContent=c.title;b.setAttribute('aria-label','Play '+c.title);b.disabled=!!state.preparation?.active||!state.connected;b.onclick=()=>playItem(c);return b}));
}
$('#carolsAll').onclick=async()=>{const [first,...rest]=carols;if(!first)return;try{await api('/api/action',{action:'queueClear'});for(const c of rest)await api('/api/action',{action:'queueAdd',id:c.id});await playItem(first)}catch(e){notice(e.message,true)}};
// Up next: what plays when this track ends.
let queueSignature='';
$('#queueClear').onclick=()=>run('queueClear');
function renderQueue(){
  const queue=state.connected?state.queue||[]:[],signature=JSON.stringify(queue);$('#queue').hidden=!queue.length;if(signature===queueSignature)return;queueSignature=signature;
  $('#queueList').replaceChildren(...queue.map(item=>{
    const row=document.createElement('li'),play=document.createElement('button'),remove=document.createElement('button');
    play.className='queue-play';play.textContent=item.title;play.title='Play now';play.onclick=()=>run('queuePlay',{key:item.key});
    remove.className='queue-remove';remove.textContent='×';remove.setAttribute('aria-label','Remove '+item.title+' from up next');remove.onclick=()=>run('queueRemove',{key:item.key});
    row.append(play,remove);return row}));
}
function renderLibrary(){
  const list=$('#library');list.replaceChildren();
  if(!libraryItems.length){const p=document.createElement('p');p.className='empty';p.textContent=source==='spotify'?($('#query').value.trim()?'Nothing on Spotify by that name.':state.spotify?.ready?'Type to search Spotify.':'One moment…'):$('#query').value.trim()?'No matches. Try another name.':state.scanning?'Looking for music…':'No music yet. Add a folder, or save something from a link below.';list.append(p)}
  for(const item of libraryItems){
    if(item.uri){
      const row=document.createElement('div');row.className='song-row';const b=document.createElement('button');b.className='song';
      b.innerHTML='<span class="record"></span><span><span class="song-name"></span><span class="song-meta"></span></span><span class="arrow">▶</span>';
      b.querySelector('.song-name').textContent=item.title;b.querySelector('.song-meta').textContent=item.meta;
      if(item.image){const art=document.createElement('img');art.src=item.image;art.alt='';art.loading='lazy';art.className='thumb';art.onerror=()=>art.remove();b.querySelector('.record').replaceChildren(art);b.querySelector('.record').classList.add('has-art')}
      if(item.duration){const time=document.createElement('span');time.className='song-time';time.textContent=clock(item.duration);b.append(time)}
      b.setAttribute('aria-label','Play '+item.title+' from Spotify');b.onclick=()=>playSpotify(item);row.append(b);list.append(row);continue;
    }
    const row=document.createElement('div');row.className='song-row';
    const b=document.createElement('button');b.className='song'+(item.id===state.currentId?' current':'');
    b.innerHTML='<span class="record"></span><span><span class="song-name"></span><span class="song-meta"></span></span><span class="arrow">▶</span>';
    b.querySelector('.song-name').textContent=item.title;b.querySelector('.song-meta').textContent=item.folder+' · '+item.format;
    b.setAttribute('aria-label','Play '+item.title);b.disabled=!!state.preparation?.active;b.onclick=()=>playItem(item);row.append(b);
    if(item.hasVideo){const v=document.createElement('button');v.className='video-choice';v.textContent='Video';v.setAttribute('aria-label','Play '+item.title+' with synced silent video');v.disabled=!!state.preparation?.active;v.onclick=()=>playItem(item,true);row.append(v)}
    const later=document.createElement('button');later.className='video-choice';later.textContent='+ Next';later.setAttribute('aria-label','Add '+item.title+' to up next');later.onclick=async()=>{try{await command('queueAdd',{id:item.id});notice(item.title+' plays next in line.')}catch{}};row.append(later);
    list.append(row);
  }
}

// ---- video (native player above the controls)
let nativeVideo=null;
function nativeVideoAction(action){if(window.webkit?.messageHandlers.native)window.webkit.messageHandlers.native.postMessage({action});else notice('Open Play Room on your Mac to show video.')}
function renderVideo(){
  const v=nativeVideo||state.video||{};
  $('#openVideo').textContent=v.active?'Hide video · ⇧⌘V':'Show video · ⇧⌘V';
  $('#openVideo').setAttribute('aria-pressed',String(!!v.active));
  $('#videoControls').hidden=!v.active;
  $('#videoStatus').textContent=v.message||'Sound stays on Sonos.';
}
window.setVideoLayout=visible=>{document.body.classList.toggle('video-mode',visible);if(visible)tab('playing')};
window.nativeVideoChanged=value=>{nativeVideo=value;renderVideo()};
$('#openVideo').onclick=()=>nativeVideoAction('toggleVideo');
$('#videoOffset').onchange=()=>{const value=Number($('#videoOffset').value);if(Number.isFinite(value))run('videoOffset',{value})};

// ---- save from a link (yt-dlp). Choices are remembered on this Mac.
const linkChoice={kind:'audio',quality:'best',...JSON.parse(localStorage.getItem('playroom-link')||'{}')};
function segmented(id,key){
  const group=$('#'+id),sync=()=>group.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===linkChoice[key])));
  group.querySelectorAll('button').forEach(b=>b.onclick=()=>{linkChoice[key]=b.dataset.value;saveLinkChoice();sync();linkHint()});sync();
}
function saveLinkChoice(){linkChoice.fmt=$('#fmt').value;linkChoice.size=$('#sizeLimit').value;localStorage.setItem('playroom-link',JSON.stringify(linkChoice))}
const VIDEO_FORMAT='<option value="mp4">MP4 · H.264, plays smoothly here</option>';let audioFormats=$('#fmt').innerHTML;
function linkHint(){
  const video=linkChoice.kind==='video';
  if(video&&$('#fmt').value!=='mp4'){audioFormats=$('#fmt').innerHTML;$('#fmt').innerHTML=VIDEO_FORMAT}
  if(!video&&$('#fmt').value==='mp4'){$('#fmt').innerHTML=audioFormats;$('#fmt').value=linkChoice.fmt&&linkChoice.fmt!=='mp4'?linkChoice.fmt:'m4a'}
  const lossless=['flac','wav'].includes($('#fmt').value);
  $('#quality').querySelectorAll('button').forEach(b=>b.disabled=!video&&lossless);
  const sizes={low:'about 0.5 MB a minute',medium:'about 1 MB a minute',best:'about 2 MB a minute'},pictures={low:'480p',medium:'720p',best:'up to 1080p'};
  $('#linkHint').textContent=video?`Video at ${pictures[linkChoice.quality]}, with sound. Plays on your speakers with the picture here.`:lossless?'Lossless keeps the original sound exactly. Files are large; quality does not apply.':`Music only, ${sizes[linkChoice.quality]}.`;
}
segmented('kind','kind');segmented('quality','quality');
if(linkChoice.size)$('#sizeLimit').value=linkChoice.size;
if(linkChoice.kind==='video')linkHint();else if(linkChoice.fmt&&linkChoice.fmt!=='mp4')$('#fmt').value=linkChoice.fmt;
$('#fmt').onchange=$('#sizeLimit').onchange=()=>{saveLinkChoice();linkHint()};linkHint();
$('#linkForm').onsubmit=async e=>{
  e.preventDefault();saveLinkChoice();
  try{await command('download',{url:$('#link').value.trim(),kind:linkChoice.kind,fmt:$('#fmt').value,quality:linkChoice.quality,size:$('#sizeLimit').value,playlist:$('#playlist').checked});$('#link').value='';refresh()}catch{}
};
$('#downloadCancel').onclick=()=>run('cancelDownload');
let lastDownload='';
function renderDownload(){
  const d=state.download||{},box=$('#downloadStatus');
  box.hidden=!d.active&&!d.message;
  $('#downloadTitle').textContent=d.active?'Saving from your link':d.error?'Download needs attention':'Download finished';
  $('#downloadProgress').hidden=!d.active;$('#downloadProgress').value=d.progress||0;
  $('#downloadCopy').textContent=d.message||'';$('#downloadCancel').hidden=!d.active;$('#linkGo').disabled=!!d.active;
  const key=JSON.stringify([d.active,d.files]);
  if(!d.active&&d.files?.length&&lastDownload&&key!==lastDownload&&$('#music').classList.contains('active'))loadLibrary();
  lastDownload=key;
}

// ---- live spectrum. Ideas from cava (MIT): bars fall under gravity, and each peak spreads into its
// neighbours ("monstercat" smoothing). Drawn as a dot matrix of tiny shapes on a canvas.
const Viz=(()=>{
  const BARS=48,ROWS=26,REFLECT=5,calm=matchMedia('(prefers-reduced-motion: reduce)');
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
      if(res.status===200){meta=JSON.parse(res.headers.get('X-Spectrum'));data=new Uint8Array(await res.arrayBuffer());loadedFor=id;calibrate();message=''}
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
    if(!data||!state.playing||document.hidden){draw(true);mark(true);return}
    if(calm.matches&&now-last<400){raf=requestAnimationFrame(frame);return}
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
    for(let i=0;i<BARS;i++){
      const [R,G,B]=COLOURS[i],x=cw*(i+.5),filled=still?0:level[i]*ROWS,top=still?0:peak[i]*ROWS;
      for(let r=0;r<ROWS;r++){
        const y=base-ch*(r+.5),amount=Math.max(0,Math.min(1,filled-r));
        if(amount<=0){g.fillStyle='#1b1b1b';g.fillRect(x-.6,y-.6,1.2,1.2);continue}   // the empty grid: tiny specks
        const light=.45+.55*(r/ROWS);g.fillStyle=`rgb(${R*light|0},${G*light|0},${B*light|0})`;
        g.beginPath();g.arc(x,y,dot*(.45+.55*amount),0,Math.PI*2);g.fill();
      }
      if(top>filled+.6){const y=base-ch*(Math.min(ROWS-1,Math.floor(top))+.5);g.fillStyle='#f2f2f2';const deep=settled[i]*ch*.5;g.fillRect(x-dot*.8,y-dot*.35-deep,dot*1.6,dot*.7+deep)}   // peak cap, deeper when snow has settled
      for(let r=0;r<REFLECT;r++){   // a faint mirror under the line
        const amount=Math.max(0,Math.min(1,filled-r));if(amount<=0)continue;
        const y=base+ch*(r+1),fade=.22*(1-r/REFLECT);g.fillStyle=`rgba(${R},${G},${B},${fade})`;g.beginPath();g.arc(x,y,dot*.55*amount,0,Math.PI*2);g.fill();
      }
    }
    if(!still)for(const f of flakes){g.fillStyle=`rgba(225,236,250,${.25+.5*f.s})`;const r=dot*(.16+.22*f.s);g.beginPath();g.arc(f.x*cw,base-f.y*ch,r,0,Math.PI*2);g.fill()}
    g.fillStyle='#2a2a2a';g.fillRect(0,base+ch*.25,w,1);
    const msg=$('#vizMessage');msg.textContent=still?message:'';
  }
  // A tiny four-bar spectrum beside the name: the app's heartbeat.
  function mark(still){
    const el=$('#mark');if(!el)return;const [g,w,h]=canvas(el);
    for(let c=0;c<4;c++){
      const v=still?.12:Math.max(level[c*12],level[c*12+4]||0,level[c*12+8]||0),[R,G,B]=colourAt(c/3),bh=Math.max(2,v*h);
      g.fillStyle=still?'#4a4a4a':`rgb(${R},${G},${B})`;g.fillRect(c*(w/4)+1,h-bh,w/4-3,bh);
    }
  }
  function fit(){}
  function update(){
    const id=state.connected&&state.currentId?state.currentId:'';
    if(!id){data=null;loadedFor='';message=state.playing&&state.source?'Live bars need your own music files':'';draw(true);mark(true);return}
    if(id!==loadedFor&&!loading&&Date.now()>retry){message='Listening to the track…';load(id)}
    if(!state.playing){draw(true);mark(true)}
    if(data&&state.playing&&!raf){last=0;raf=requestAnimationFrame(frame)}
    homeView.start();
  }
  addEventListener('resize',()=>draw(!state.playing));document.addEventListener('visibilitychange',update);
  return {update,fit,bandsAt,dress,levels};
})();

// ---- cover of what a speaker is playing. The server fetches it; the page only ever asks for "the current one".
let coverKey='',coverUrl='';
async function renderCover(key){
  if(key===coverKey)return;coverKey=key;const img=$('#cover');img.hidden=true;document.body.classList.remove('streaming');if(coverUrl)URL.revokeObjectURL(coverUrl);coverUrl='';if(!key)return;
  try{const r=await fetch('/api/cover?'+key,{headers:{'X-Playroom-Token':token}});if(!r.ok)return;const blob=await r.blob();if(key!==coverKey)return;coverUrl=URL.createObjectURL(blob);img.src=coverUrl;img.hidden=false;document.body.classList.toggle('streaming',!state.currentId)}catch{}
}

// ---- render everything from the latest state
function render(){
  const connected=state.connected,prep=state.preparation||{},onMac=(state.rooms||[]).some(r=>r.local),blocked=connected&&onMac&&['blocked','offline'].includes(state.discovery);
  renderSource();setup.update();
  $('#preparation').hidden=!prep.active&&!prep.error;
  $('#preparationTitle').textContent=prep.error?'Playback needs attention':'Preparing '+(prep.title||'audio');
  $('#preparationProgress').hidden=!prep.active;$('#preparationProgress').value=prep.progress||0;
  $('#preparationCopy').textContent=prep.error||(prep.progress>=100?'Starting your speakers…':`${prep.progress||0}% · The first play can take a few minutes. Next time will be faster.`);
  $$('.song-row button').forEach(b=>b.disabled=!!prep.active||!connected);
  $('#openVideo').hidden=!state.hasVideo;$('#openVideo').disabled=!connected||!!prep.active;
  renderVideo();
  if(document.activeElement!==$('#videoOffset'))$('#videoOffset').value=state.videoOffset||0;
  $('#connection').classList.toggle('online',!!connected);
  $('#connection span').textContent=finding?'Finding…':connected?onMac?'This Mac':'Connected':'Reconnect';
  $('#connection').disabled=finding;
  $('#connectionHelp').hidden=!!connected&&!finding&&!blocked;
  $('#connectionTitle').textContent=finding?'Finding nearby Sonos…':blocked?'Playing through this Mac':'Let’s connect';
  $('#connectionCopy').textContent=finding?'Checking the speakers on this Wi-Fi.':blocked?(state.discovery==='blocked'?'To reach your Sonos, turn on Local Network for Play Room in System Settings › Privacy & Security.':'This Mac is not on a network. Join your Wi-Fi to reach your Sonos.'):findingError||'Join the same Wi-Fi as your Sonos. We’ll connect automatically.';
  for(const id of ['reconnect','findSpeakers']){$('#'+id).disabled=finding;$('#'+id).textContent=finding?'Finding speakers…':id==='reconnect'?'Find speakers again':'Find speakers'}
  const here=(state.rooms||[]).filter(r=>playingRooms().includes(r.id)).map(r=>r.name),where=connected?(here.join(' + ')||'Choose a room'):'Not connected';
  $('#roomName').textContent=roomTarget?'Moving the music…':where;
  $('#whereLine').textContent=connected&&here.length?'in '+here.join(' + '):'';
  $('#groupLabel').textContent=!connected?'Connect on this Wi-Fi to choose rooms.':roomTarget?'Moving the music…':'Tap a room or a speaker to play there. The music moves with you.';
  renderHome();renderSound();
  if(!editing.has($('#volume')))$('#volumeValue').textContent=connected?state.volume:'—';
  setSlider($('#volume'),state.volume||0);$('#volume').disabled=!connected;
  $('#mute').innerHTML=icon(state.muted?'mute':'volume');$('#mute').setAttribute('aria-label',state.muted?'Unmute':'Mute');
  for(const id of ['play','miniPlay']){$('#'+id).innerHTML=icon(state.playing?'pause':'play');$('#'+id).setAttribute('aria-label',state.playing?'Pause':'Play');$('#'+id).disabled=!connected}
  const title=connected?state.title||'A little music?':'A little music?';
  $('#playState').textContent=!connected||!state.source&&!state.playing?'READY WHEN YOU ARE':state.playing?'NOW PLAYING':'PAUSED';
  $('#title').textContent=title;$('#miniTitle').textContent=connected&&(state.currentId||state.source)?title:'Nothing playing';
  const by=connected?[state.artist,state.album].filter(Boolean).join(' · '):'';$('#artistLine').textContent=by;$('#artistLine').hidden=!by;renderCover(connected?state.cover||'':'');
  setSlider($('#seek'),state.position||0,state.duration||1);$('#seek').disabled=!connected||!state.duration;
  if(!editing.has($('#seek')))$('#elapsed').textContent=clock(state.position);$('#duration').textContent=clock(state.duration);
  for(const id of ['previous','next','back','forward','jumpGo'])$('#'+id).disabled=!connected||(['previous','next'].includes(id)&&!!prep.active);
  $('#bookmark').disabled=!connected||!state.currentId;
  $('#statusLine').textContent=state.busy||(connected?'Ready · '+state.libraryCount+' music files':'Looking for your Sonos');
  const marks=$('#bookmarks'),signature=JSON.stringify(state.bookmarks||[]);
  if(marks.dataset.signature!==signature){marks.dataset.signature=signature;marks.replaceChildren();for(const m of state.bookmarks||[]){const b=document.createElement('button');b.textContent=m.name;b.title='Play from '+clock(m.time)+' · Option-click to remove';b.onclick=e=>e.altKey?run('removeBookmark',{time:m.time}):run('seek',{seconds:m.time});marks.append(b)}}
  renderDownload();renderQueue();renderCarols();Viz.fit();Viz.update();
}
let refreshing=false;
async function refresh(){if(refreshing)return;refreshing=true;try{state=await api('/api/state');if(state.updated&&Date.now()/1000-state.updated>15){state.connected=false;state.error='Checking your speakers…'}render()}catch(e){state.connected=false;state.error='Connecting to your controls…';render()}finally{refreshing=false}}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&document.body.classList.contains('ambient')){ambient(false);e.preventDefault();return}
  if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)||e.metaKey||e.ctrlKey||e.altKey||!state.connected)return;
  const keys={'v':()=>$('#openVideo').click(),' ':()=>$('#play').click(),ArrowLeft:()=>$('#back').click(),ArrowRight:()=>$('#forward').click(),ArrowUp:()=>nudgeVolume(2),ArrowDown:()=>nudgeVolume(-2),'1':()=>tab('playing'),'2':()=>tab('music'),'3':()=>tab('speakers'),'4':()=>tab('sound'),'5':()=>tab('visual'),f:()=>{const on=!document.body.classList.contains('ambient');if(on)tab('visual');ambient(on)}};
  if(keys[e.key]){e.preventDefault();keys[e.key]()}
});
dress();
// Deep link: ?tab=sound opens that tab (handy for docs and screenshots).
{const start=new URLSearchParams(location.search).get('tab');const names={listen:'playing',music:'music',rooms:'speakers',sound:'sound',visual:'visual'};if(names[start])tab(names[start])}
setInterval(refresh,1800);refresh();

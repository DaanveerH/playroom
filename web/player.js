'use strict';
// ---- tabs
function tab(name){
  if(name!=='speakers'&&arranger.active){if(arranger.dirty){notice('Save or cancel your map changes first.');return}arranger.stop()}
  $$('nav.tabs button').forEach(b=>{const on=b.dataset.tab===name;b.classList.toggle('active',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
  document.body.classList.toggle('in-settings',name==='settings');
  $$('.tab').forEach(s=>s.classList.toggle('active',s.id===name));
  if(name==='music')loadLibrary();
  if(name!=='visual')ambient(false);
  placeStage(name);
  $('main').scrollTop=0;render();
}
$$('nav.tabs button').forEach(b=>b.onclick=()=>tab(b.dataset.tab));

// ---- player
$('#previous').innerHTML=icon('previous');$('#next').innerHTML=icon('next');$('#play').innerHTML=icon('play');$('#miniPlay').innerHTML=icon('play');$('#mute').innerHTML=icon('volume');$('#openVideo').innerHTML=icon('video');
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
$('#connection').onclick=()=>Settings.open('speakers');$('#findSpeakers').onclick=reconnect;

// Saved moments: a button each, and a tick on the seek bar.
let momentSignature='';
function renderMoments(){
  const marks=state.connected?state.bookmarks||[]:[],signature=JSON.stringify([marks,state.duration]);if(signature===momentSignature)return;momentSignature=signature;
  keepFocus($('#bookmarks'),()=>$('#bookmarks').replaceChildren(...marks.map(m=>el('span',{className:'moment'},
    button((m.recording?clock(m.time)+' · ':'')+m.name,()=>run('seek',{seconds:m.time}),'',{title:'Play from '+clock(m.time)}),
    m.recording&&button('ID',()=>TrackID.recall(m),'quiet-button',{'aria-label':'Show saved ID for '+m.name}),
    button('×',()=>run('removeBookmark',{time:m.time}),'moment-remove',{'aria-label':'Forget '+m.name})))));
  $('#seekMarks').replaceChildren(...(state.duration?marks.map(m=>{const t=el('i');t.style.left=m.time/state.duration*100+'%';return t}):[]));
}

// ---- video (native player above the controls)
let nativeVideo=null;
function nativeVideoAction(action){if(!native({action}))notice('Open Play Room on your Mac to show video.')}
function renderVideo(){
  const v=nativeVideo||state.video||{};
  const label=v.active?'Hide video · ⇧⌘V':'Show video · ⇧⌘V';
  $('#openVideo').setAttribute('aria-label',label);$('#openVideo').title=label;
  $('#openVideo').setAttribute('aria-pressed',String(!!v.active));
  $('#videoControls').hidden=!v.active;
  $('#videoStatus').textContent=v.message||'Sound stays on Sonos.';
}
window.setVideoLayout=visible=>{document.body.classList.toggle('video-mode',visible);if(visible)tab('playing')};
window.nativeVideoChanged=value=>{nativeVideo=value;renderVideo()};
$('#openVideo').onclick=()=>nativeVideoAction('toggleVideo');
$('#videoOffset').onchange=()=>{const value=Number($('#videoOffset').value);if(Number.isFinite(value))run('videoOffset',{value})};

// ---- cover of what a speaker is playing. The server fetches it; the page only ever asks for "the current one".
let coverKey='',coverUrl='',coverRetry=0;
async function renderCover(key){
  if(key===coverKey||key&&Date.now()<coverRetry)return;coverKey=key;
  const show=url=>{const old=coverUrl;coverUrl=url;const img=$('#cover');if(url)img.src=url;img.hidden=!url;document.body.classList.toggle('streaming',!!url&&!state.currentId);if(old)URL.revokeObjectURL(old)};
  if(!key){show('');return}
  let url='';
  try{   // the old cover stays up until the new one is ready to draw
    const r=await fetch('/api/cover?'+key,{headers:{'X-Playroom-Token':token}});if(!r.ok)throw new Error('no cover');
    url=URL.createObjectURL(await r.blob());const probe=new Image();probe.src=url;await probe.decode();
    if(key===coverKey)show(url);else URL.revokeObjectURL(url);
  }catch{if(url)URL.revokeObjectURL(url);if(key===coverKey){show('');coverKey='';coverRetry=Date.now()+8000}}
}

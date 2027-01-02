'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
let token=location.hash.slice(1)||sessionStorage.getItem('playroom-token')||'';
sessionStorage.setItem('playroom-token',token);history.replaceState(null,'',location.pathname+location.search);
let state={}, editing=new Set(), libraryItems=[], noticeTimer, queryVersion=0;
const paths={play:'M8 5v14l11-7z',pause:'M7 5h3v14H7z M14 5h3v14h-3z',previous:'M6 5v14 M18 5L8 12l10 7z',next:'M18 5v14 M6 5l10 7-10 7z',volume:'M4 9v6h4l5 4V5L8 9z M17 8c3 2 3 6 0 8',mute:'M4 9v6h4l5 4V5L8 9z M17 9l5 6 M22 9l-5 6',video:'M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M16 10l5-3v10l-5-3z'};
function icon(n){return `<svg viewBox="0 0 24 24" fill="${['play','pause'].includes(n)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[n]}"></path></svg>`}
function clock(n){n=Math.max(0,Math.floor(n||0));return n>=3600?`${Math.floor(n/3600)}:${String(Math.floor(n/60)%60).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`:`${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`}
function fill(el){
  const min=+el.min,max=+el.max,p=(+el.value-min)/(max-min||1)*100;
  if(el.classList.contains('centered')){const zero=(0-min)/(max-min)*100;el.style.setProperty('--from',Math.min(zero,p)+'%');el.style.setProperty('--to',Math.max(zero,p)+'%')}
  el.style.setProperty('--fill',p+'%');
}
function notice(message,error=false){$('#notice').textContent=message;$('#notice').className='notice visible'+(error?' error':'');clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('#notice').className='notice',error?7000:3500)}

// ---- small helpers every other file uses
const calmMotion=matchMedia('(prefers-reduced-motion: reduce)');
function native(message){const host=window.webkit?.messageHandlers.native;if(host)host.postMessage(message);return !!host}   // false in a plain browser
function openExternal(url){if(!native({action:'openURL',url}))window.open(url,'_blank','noopener')}
function el(tag,props={},...children){const e=document.createElement(tag);for(const [k,v] of Object.entries(props))k in e?e[k]=v:e.setAttribute(k,v);e.append(...children.filter(c=>c!=null&&c!==false));return e}
const button=(text,onclick,className='secondary',more={})=>el('button',{type:'button',className,textContent:text,onclick,...more});
const choose=(label,options,value,change)=>{const s=el('select',{'aria-label':label},...options.map(([v,t])=>el('option',{value:v,textContent:t})));s.value=value;if(change)s.onchange=()=>change(s.value);return s};
const segmented=(label,options,value,change)=>{
  const box=el('span',{className:'segmented',role:'group','aria-label':label});
  box.append(...options.map(([v,t,hint])=>button(t,e=>{for(const b of box.children)b.setAttribute('aria-pressed',String(b===e.currentTarget));change(v)},'',{'aria-pressed':String(v===value),...(hint?{title:hint,'aria-label':hint}:{})})));return box};
// Rebuild part of the page without losing the keyboard's place in it.
function keepFocus(box,rebuild){
  const name=e=>e.dataset.key||e.getAttribute('aria-label')||e.textContent,all=()=>[...box.querySelectorAll('button,input,select')];
  const active=document.activeElement,inside=box.contains(active)&&active!==box,key=inside&&name(active),place=inside?all().filter(e=>name(e)===key).indexOf(active):-1;
  rebuild();if(place>=0)all().filter(e=>name(e)===key)[place]?.focus({preventScroll:true});
}
// What you chose for this Mac's window.
const Prefs={
  pinned:localStorage.getItem('playroom-pin')==='1',start:localStorage.getItem('playroom-start')||'playing',
  pin(on){Prefs.pinned=on;localStorage.setItem('playroom-pin',on?'1':'0');native({action:'pin',value:on})},
  setStart(tab){Prefs.start=tab;localStorage.setItem('playroom-start',tab)}
};
if(Prefs.pinned)native({action:'pin',value:true});

// Retired themes, legacy views and built-in demos. Everything stays off until switched on in Settings › Archive.
const Archive=(()=>{
  const KEYS=['christmas','musicBox','paperDeck','duoFrame','automixLanes','demoReels'];
  const listeners=[];
  const storageKey=k=>'playroom-archive-'+k;
  const get=k=>{try{return localStorage.getItem(storageKey(k))==='1'}catch{return false}};
  const set=(k,on)=>{
    const v=!!on;
    try{localStorage.setItem(storageKey(k),v?'1':'0')}catch{}
    for(const fn of listeners)try{fn(k,v)}catch{}
    return v;
  };
  const onChange=fn=>{listeners.push(fn)};
  const snapshot=()=>KEYS.map(get);
  return {KEYS,get,set,onChange,snapshot};
})();

// ---- connection to the local controller
let recoveryPromise=null, recoveryResolve=null;
window.reconnectControl=newToken=>{token=newToken;sessionStorage.setItem('playroom-token',token);if(recoveryResolve)recoveryResolve(true);recoveryResolve=null;recoveryPromise=null;refresh()};
function recoverConnection(){
  if(recoveryPromise)return recoveryPromise;
  recoveryPromise=new Promise(resolve=>{
    recoveryResolve=resolve;
    const app=native({action:'reconnect'});
    setTimeout(()=>{if(recoveryResolve===resolve){recoveryResolve=null;recoveryPromise=null;resolve(false)}},10000);
    if(!app)setTimeout(()=>resolve(true),500);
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
let commandCount=0;   // a state asked for before the newest command is old news
function pressed(action){commandCount++;if(state.connected&&(action==='play'||action==='pause')){state.playing=action==='play';render()}}   // drawn at once
window.controlled=(action,done)=>{if(!done){pressed(action);return}commandCount++;refresh();setTimeout(refresh,400)};   // a media key or the menu, by way of the app
async function command(action,extra={}){pressed(action);try{const r=await api('/api/action',{action,...extra});if(r.message)notice(r.message);return r}catch(e){notice(e.message,true);throw e}finally{commandCount++;native({action:'acted'});setTimeout(refresh,350)}}
function run(action,extra){return command(action,extra).catch(()=>{})}

// Sliders send while you drag: one request in flight, the newest value wins.
function setupSlider(el,callback,display,live=false){
  let sending=false,pending=null,released=false;
  const settle=()=>{if(released&&!sending&&pending===null)editing.delete(el)};
  const send=async v=>{if(sending){pending=v;return}sending=true;try{await callback(v)}catch{}finally{sending=false;if(pending!==null){const next=pending;pending=null;send(next)}else settle()}};
  el.addEventListener('pointerdown',()=>{released=false;editing.add(el)});
  el.addEventListener('input',()=>{editing.add(el);fill(el);if(display)display(el.value);if(live)send(+el.value)});
  el.addEventListener('change',()=>{released=true;if(!live||!sending)send(+el.value);else pending=+el.value});
  el.addEventListener('pointerup',()=>setTimeout(()=>{released=true;settle()}));   // a click that changed nothing sends no change event
  el.addEventListener('pointercancel',()=>{released=true;settle()});el.addEventListener('blur',()=>{released=true;settle()});fill(el);
}
function setSlider(el,value,max){if(editing.has(el))return;if(max!==undefined)el.max=Math.max(1,max);el.value=value;fill(el)}
// The volume keys: one request at a time, the newest value wins, and polls do not pull it back meanwhile.
let heldVolume=null,sendingVolume=false;
async function nudgeVolume(delta){
  heldVolume=Math.max(0,Math.min(100,(heldVolume??state.volume??0)+delta));state.volume=heldVolume;render();if(sendingVolume)return;sendingVolume=true;
  let sent;try{do{sent=heldVolume;await api('/api/action',{action:'volume',value:sent})}while(sent!==heldVolume)}catch(e){notice(e.message,true)}
  finally{sendingVolume=false;heldVolume=null;commandCount++;refresh()}
}

let refreshing=false;
async function refresh(){
  if(refreshing)return;refreshing=true;
  try{
    let next,asked;
    do{asked=commandCount;next=await api('/api/state')}while(asked!==commandCount);   // something was pressed meanwhile: ask again
    state=next;if(heldVolume!==null)state.volume=heldVolume;
    if(state.updated&&Date.now()/1000-state.updated>15)state.connected=false;
  }catch{state.connected=false}finally{refreshing=false}
  render();
}

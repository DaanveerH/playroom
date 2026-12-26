'use strict';
// ---- sound: profiles for everything playing, then one card per room
const PROFILES={balanced:[0,0,true],warm:[2,-1,true],bass:[8,1,true],voice:[-2,2,false]};
$$('[data-preset]').forEach(b=>b.onclick=async()=>{
  const [bass,treble,loudness]=PROFILES[b.dataset.preset];
  for(const r of state.rooms||[])if(playingRooms().includes(r.id))Object.assign(r,{bass,treble,loudness});
  soundSignature='';render();
  try{await command('preset',{preset:b.dataset.preset})}catch{}
});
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
  keepFocus($('#rooms'),()=>drawSound(rooms,playing));
}
function drawSound(rooms,playing){
  const box=$('#rooms');box.replaceChildren();
  if(!rooms.length){const p=document.createElement('p');p.className='empty';p.textContent='Your rooms will appear here when Sonos is nearby.';box.append(p);return}
  for(const r of rooms){
    const on=playing.includes(r.id),card=document.createElement('article');card.className='room-card'+(on?' on':'');
    const head=document.createElement('div');head.className='room-head';
    head.innerHTML='<div><strong></strong><small></small></div>';
    head.querySelector('strong').textContent=r.name;
    head.querySelector('small').textContent=!r.online?'Not reachable':on?(r.pair?'Playing · stereo pair':'Playing'):'Not playing';
    const toggle=document.createElement('button');toggle.className='chip'+(on?' on':'');toggle.textContent=on?'On':'Off';toggle.dataset.key='toggle-'+r.id;toggle.setAttribute('aria-pressed',String(on));toggle.setAttribute('aria-label',(on?'Stop playing in ':'Play in ')+r.name);toggle.disabled=!r.online;toggle.onclick=()=>toggleRoom(r.id);head.append(toggle);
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
    const reset=button('Reset to flat',async()=>{Object.assign(r,{bass:0,treble:0});soundSignature='';renderSound();await run('tune',{id:r.id,field:'bass',value:0});await run('tune',{id:r.id,field:'treble',value:0})},'text-button',{'aria-label':'Reset '+r.name+' to flat'});reset.disabled=!r.online||!r.bass&&!r.treble;
    card.append(el('div',{className:'switches'},reset));box.append(card);
  }
}


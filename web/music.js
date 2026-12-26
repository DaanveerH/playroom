'use strict';
// ---- music library
function addFolder(){if(!native({action:'folder'}))notice('Open the Mac app to choose a folder.')}
window.addMusicFolder=path=>command('folder',{path}).then(()=>loadLibrary()).catch(()=>{});
async function refreshMusic(){try{notice('Finding music…');const r=await command('scan');notice(`${r.count} music files found.`);loadLibrary()}catch{}}
let queryTimer;
$('#query').oninput=()=>{++queryVersion;clearTimeout(queryTimer);queryTimer=setTimeout(loadLibrary,160)};
$('#searchForm').onsubmit=e=>{e.preventDefault();clearTimeout(queryTimer);loadLibrary()};

// ---- where to look: this Mac, or Spotify
let source=localStorage.getItem('playroom-source')==='spotify'?'spotify':'local',spotifyWas='',recentItems=[],carols=[];
const spotifyReady=()=>!!state.spotify?.connected;
$('#source').replaceWith(Object.assign(segmented('Search in',[['local','This Mac'],['spotify','Spotify']],source,value=>{source=value;localStorage.setItem('playroom-source',value);libraryItems=[];recentItems=[];renderSource();renderLibrary();loadLibrary()}),{id:'source'}));
function renderSource(){
  const spotify=source==='spotify',show=spotify&&!spotifyReady(),panel=$('#spotifySetup'),signature=show?JSON.stringify(state.spotify):'';
  panel.hidden=!show;if(show&&panel.dataset.signature!==signature)keepFocus(panel,()=>panel.replaceChildren(Setup.SpotifyPanel(state,{command})));panel.dataset.signature=signature;
  $('#searchForm').hidden=$('#library').hidden=$('#searchInfo').hidden=show;$('#localTools').hidden=spotify;
  $('#query').placeholder=spotify?'Search songs, albums, playlists':'Search artists, sets, years';
  const now=JSON.stringify([!!state.spotify?.connected,!!state.spotify?.ready,!!state.scanning]);if(spotifyWas&&spotifyWas!==now&&$('#music').classList.contains('active'))setTimeout(loadLibrary);spotifyWas=now;
}
async function loadLibrary(){
  const version=++queryVersion,spotify=source==='spotify',q=$('#query').value,asked=q.trim(),info=text=>$('#searchInfo').textContent=text;renderSource();
  if(spotify&&!spotifyReady())return;
  if(spotify&&!state.spotify.ready){libraryItems=[];recentItems=[];renderLibrary();info('Starting Spotify…');return}
  if(spotify)info(asked?'Searching Spotify…':'Loading your playlists…');
  try{
    const r=await api((spotify?'/api/spotify/search?q=':'/api/library?q=')+encodeURIComponent(q));if(version!==queryVersion)return;
    libraryItems=r.items;recentItems=r.recent||[];if(!spotify){carols=r.musicBox||[];renderCarols()}renderLibrary();
    const n=r.items.length;info(spotify&&!asked?'Your Spotify library':state.scanning&&!spotify?'Looking for music…':`${n} ${asked?(n===1?'match':'matches'):(n===1?'file':'files')} · ${spotify?'on Spotify':'on this Mac'}`);
  }catch(e){if(version===queryVersion){info(spotify?'Spotify':'Music on this Mac');notice(e.message,true)}}
}
async function playSpotify(item){try{await command('spotifyPlay',{uri:item.uri});tab('playing')}catch{}}
async function playItem(item,{video=false,resume=false}={}){
  if(state.preparation?.active)return;
  if(video&&item.id===state.currentId){nativeVideoAction('showVideo');tab('playing');return}
  try{const result=await command('playFile',{id:item.id,video,resume});if(result.preparing)state.preparation={active:true,id:item.id,title:item.title,progress:0};tab('playing')}catch{}
}

// ---- rows
function songRow(item,play,meta,...actions){
  const record=el('span',{className:'record'});
  if(item.image){const art=el('img',{src:item.image,alt:'',loading:'lazy',className:'thumb'});art.onerror=()=>{art.remove();record.classList.remove('has-art')};record.append(art);record.classList.add('has-art')}
  const main=button('',play,'song'+(item.id&&item.id===state.currentId?' current':''),{'aria-label':'Play '+item.title+(item.uri?' from Spotify':'')});
  main.append(...[record,el('span',{},el('span',{className:'song-name',textContent:item.title}),el('span',{className:'song-meta',textContent:meta})),item.duration>0&&el('span',{className:'song-time',textContent:clock(item.duration)})].filter(Boolean));
  return el('div',{className:'song-row'},main,...actions);
}
function localRow(item){
  const act=(text,label,work)=>button(text,work,'video-choice',{'aria-label':label});
  const add=next=>async()=>{try{await command('queueAdd',{id:item.id,next});notice(item.title+(next?' plays next.':' is at the end of up next.'))}catch{}};
  return songRow(item,()=>playItem(item),item.folder+' · '+item.format,
    item.resume>0&&item.id!==state.currentId&&act('Resume '+clock(item.resume),`Resume ${item.title} at ${clock(item.resume)}`,()=>playItem(item,{resume:true})),
    item.hasVideo&&act('Video','Play '+item.title+' with synced silent video',()=>playItem(item,{video:true})),
    act('Next','Play '+item.title+' next',add(true)),act('+ Queue','Add '+item.title+' to the end of up next',add(false)));
}
const emptyText=()=>{
  const asked=$('#query').value.trim();
  if(source==='spotify')return asked?'Nothing on Spotify by that name.':state.spotify?.ready?'Type to search Spotify.':'One moment…';
  return asked?'No matches. Try another name.':state.scanning?'Looking for music…':'No music yet. Add a folder in Settings, or save something from a link below.';
};
let playingRow='';
function renderLibrary(){
  playingRow=state.currentId||'';const list=$('#library'),heading=text=>el('span',{className:'eyebrow library-heading',textContent:text});
  keepFocus(list,()=>{
    const rows=libraryItems.map(item=>item.uri?songRow(item,()=>playSpotify(item),item.meta):localRow(item));
    list.replaceChildren(...(recentItems.length&&libraryItems.length>recentItems.length?[heading('Recently played'),...recentItems.map(localRow),heading('Everything')]:[]),...(rows.length?rows:[el('p',{className:'empty',textContent:emptyText()})]));
  });
  lockRows();
}
function lockRows(){const off=!!state.preparation?.active||!state.connected;$$('.song-row button').forEach(b=>b.disabled=off)}
function renderRows(){if((state.currentId||'')!==playingRow&&libraryItems.length)renderLibrary();else lockRows()}

// Carols from the built-in music box: shown at Christmas, or while one is playing.
let carolSignature='';
function renderCarols(){
  $('#musicBox').hidden=!carols.length||source==='spotify'||!(Season.on||carols.some(c=>c.id===state.currentId));
  const off=!!state.preparation?.active||!state.connected,signature=JSON.stringify([carols.map(c=>c.id),state.currentId,off]);if(signature===carolSignature)return;carolSignature=signature;
  keepFocus($('#carols'),()=>$('#carols').replaceChildren(...carols.map(c=>{const b=button(c.title,()=>playItem(c),'carol'+(c.id===state.currentId?' current':''),{'aria-label':'Play '+c.title});b.disabled=off;return b})));
}
$('#carolsAll').onclick=async()=>{const [first,...rest]=carols;if(!first)return;try{await api('/api/action',{action:'queueClear'});for(const c of rest)await api('/api/action',{action:'queueAdd',id:c.id});await playItem(first)}catch(e){notice(e.message,true)}};
// Up next: what plays when this track ends.
let queueSignature='';
$('#queueClear').onclick=()=>run('queueClear');
function renderQueue(){
  const queue=state.connected?state.queue||[]:[],signature=JSON.stringify(queue);$('#queue').hidden=!queue.length;if(signature===queueSignature)return;queueSignature=signature;
  keepFocus($('#queueList'),()=>$('#queueList').replaceChildren(...queue.map(item=>{
    const row=document.createElement('li'),play=document.createElement('button'),remove=document.createElement('button');
    play.className='queue-play';play.textContent=item.title;play.title='Play now';play.onclick=()=>run('queuePlay',{key:item.key});
    remove.className='queue-remove';remove.textContent='×';remove.setAttribute('aria-label','Remove '+item.title+' from up next');remove.onclick=()=>run('queueRemove',{key:item.key});
    row.append(play,remove);return row})));
}

// ---- save from a link (yt-dlp). Format, quality and size are in Settings, and remembered on this Mac.
const AUDIO_FORMATS=[['m4a','M4A · plays everywhere'],['mp3','MP3'],['opus','Opus · smallest'],['flac','FLAC · lossless'],['wav','WAV · lossless']];
const linkChoice=(()=>{let saved={};try{saved=JSON.parse(localStorage.getItem('playroom-link'))||{}}catch{}const c={kind:'audio',quality:'best',fmt:'m4a',size:'none',...saved};if(!AUDIO_FORMATS.some(([v])=>v===c.fmt))c.fmt='m4a';return c})();
function setLink(key,value){linkChoice[key]=value;localStorage.setItem('playroom-link',JSON.stringify(linkChoice));linkHint();Settings.render()}
function linkHint(){
  const {kind,quality,fmt,size}=linkChoice,video=kind==='video',lossless=['flac','wav'].includes(fmt);
  const what=video?`MP4 at ${{low:'480p',medium:'720p',best:'up to 1080p'}[quality]}, with sound`:lossless?`${fmt.toUpperCase()}, lossless`:`${fmt.toUpperCase()}, ${{low:'about 0.5 MB',medium:'about 1 MB',best:'about 2 MB'}[quality]} a minute`;
  $('#linkHint').textContent=what+(size==='none'?'.':`. Skips files over ${size==='1000'?'1 GB':size+' MB'}.`);
}
$('#kind').replaceWith(Object.assign(segmented('Save',[['audio','Music'],['video','Music + video']],linkChoice.kind,value=>setLink('kind',value)),{id:'kind'}));
$('#linkSettings').onclick=()=>Settings.open('music');
$('#linkForm').onsubmit=async e=>{
  e.preventDefault();const {kind,quality,fmt,size}=linkChoice;
  try{await command('download',{url:$('#link').value.trim(),kind,fmt:kind==='video'?'mp4':fmt,quality,size,playlist:$('#playlist').checked});$('#link').value='';refresh()}catch{}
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


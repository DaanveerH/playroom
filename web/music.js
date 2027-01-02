'use strict';
// ---- music library
function addFolder(){if(!native({action:'folder'}))notice('Open the Mac app to choose a folder.')}
window.addMusicFolder=path=>command('folder',{path}).then(()=>loadLibrary()).catch(()=>{});
async function refreshMusic(){try{notice('Finding music…');const r=await command('scan');notice(`${r.count} music files found.`);loadLibrary()}catch{}}
let queryTimer;
$('#query').oninput=()=>{++queryVersion;clearTimeout(queryTimer);queryTimer=setTimeout(loadLibrary,160)};
$('#query').onpaste=()=>setTimeout(()=>{clearTimeout(queryTimer);if(linkIn($('#query').value))loadLibrary()});
$('#searchForm').onsubmit=e=>{e.preventDefault();clearTimeout(queryTimer);loadLibrary()};

// ---- where to look: this Mac, or Spotify
let source=localStorage.getItem('playroom-source')==='spotify'?'spotify':'local',spotifyWas='',recentItems=[],carols=[];
const spotifyReady=()=>!!state.spotify?.connected;
$('#source').replaceWith(Object.assign(segmented('Search in',[['local','This Mac'],['spotify','Spotify']],source,value=>{source=value;localStorage.setItem('playroom-source',value);libraryItems=[];recentItems=[];renderSource();renderLibrary();loadLibrary()}),{id:'source'}));
function renderSource(){
  const spotify=source==='spotify',show=spotify&&!spotifyReady(),panel=$('#spotifySetup'),signature=show?JSON.stringify(state.spotify):'';
  panel.hidden=!show;if(show&&panel.dataset.signature!==signature)keepFocus(panel,()=>panel.replaceChildren(Setup.SpotifyPanel(state,{command})));panel.dataset.signature=signature;
  $('#searchForm').hidden=$('#library').hidden=$('#searchInfo').hidden=show;
  $('#query').placeholder=spotify?'Search songs, albums, playlists':'Search, or paste a YouTube or SoundCloud link';
  const now=JSON.stringify([!!state.spotify?.connected,!!state.spotify?.ready,!!state.scanning]);if(spotifyWas&&spotifyWas!==now&&$('#music').classList.contains('active'))setTimeout(loadLibrary);spotifyWas=now;
}
async function loadLibrary(){
  const version=++queryVersion,spotify=source==='spotify',q=$('#query').value,asked=q.trim(),info=text=>$('#searchInfo').textContent=text;renderSource();
  if(takeLink(q))return;
  if(spotify&&!spotifyReady())return;
  if(spotify&&!state.spotify.ready){libraryItems=[];recentItems=[];renderLibrary();info('Starting Spotify…');return}
  if(spotify)info(asked?'Searching Spotify…':'Loading your playlists…');
  try{
    const r=await api((spotify?'/api/spotify/search?q=':'/api/library?q=')+encodeURIComponent(q));if(version!==queryVersion)return;
    libraryItems=r.items;recentItems=r.recent||[];if(!spotify){carols=r.musicBox||[]}renderLibrary();Settings.render();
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
  const act=(text,label,work,secondary=false)=>button(text,work,'video-choice'+(secondary?' row-secondary':''),{'aria-label':label});
  const add=next=>async()=>{try{await command('queueAdd',{id:item.id,next});notice(item.title+(next?' plays next.':' is at the end of up next.'))}catch{}};
  return songRow(item,()=>playItem(item),item.folder+' · '+item.format,
    item.resume>0&&item.id!==state.currentId&&act('Resume '+clock(item.resume),`Resume ${item.title} at ${clock(item.resume)}`,()=>playItem(item,{resume:true})),
    item.hasVideo&&act('Video','Play '+item.title+' with synced silent video',()=>playItem(item,{video:true}),true),
    act('Next','Play '+item.title+' next',add(true),true),act('+ Queue','Add '+item.title+' to the end of up next',add(false),true));
}
const emptyText=()=>{
  const asked=$('#query').value.trim();
  if(source==='spotify')return asked?'Nothing on Spotify by that name.':state.spotify?.ready?'Type to search Spotify.':'One moment…';
  return asked?'No matches. Try another name.':state.scanning?'Looking for music…':'No music yet. Add a folder in Settings, or paste a YouTube or SoundCloud link above.';
};
let playingRow='';
function renderLibrary(){
  playingRow=state.currentId||'';const list=$('#library'),heading=text=>el('span',{className:'eyebrow library-heading',textContent:text});
  keepFocus(list,()=>{
    // Keep small libraries as one clean list without repeating items under two headings.
    const split=recentItems.length&&libraryItems.length>10&&libraryItems.length>recentItems.length;
    const recentIds=split?new Set(recentItems.map(i=>i.id)):null;
    const rest=split?libraryItems.filter(i=>!recentIds.has(i.id)):libraryItems;
    const rows=rest.map(item=>item.uri?songRow(item,()=>playSpotify(item),item.meta):localRow(item));
    list.replaceChildren(...(split?[heading('Recently played'),...recentItems.map(localRow),heading('Library')]:[]),...(rows.length?rows:[el('p',{className:'empty',textContent:emptyText()})]));
  });
  lockRows();
}
function lockRows(){const off=!!state.preparation?.active||!state.connected;$$('.song-row button').forEach(b=>b.disabled=off)}
function renderRows(){if((state.currentId||'')!==playingRow&&libraryItems.length)renderLibrary();else lockRows()}

// Music Box carols are retired into Settings › Archive.
const MusicBox={
  list:()=>carols,
  async ensure(){if(carols.length)return carols;try{const r=await api('/api/library?q=');carols=r.musicBox||[]}catch{}return carols},
  play:item=>playItem(item),
  async playAll(){const [first,...rest]=carols;if(!first)return;try{await api('/api/action',{action:'queueClear'});for(const c of rest)await api('/api/action',{action:'queueAdd',id:c.id});await playItem(first)}catch(e){notice(e.message,true)}}
};
function renderCarols(){}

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

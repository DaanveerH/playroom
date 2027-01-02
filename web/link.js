'use strict';
// Save from a link: paste a YouTube or SoundCloud address into the search box, see what it is, press Save.
const LINK=/^\s*((https?:\/\/)\S+|((www|m|music|on)\.)?(youtube\.com|youtu\.be|soundcloud\.com)\/\S+)\s*$/i;
const linkIn=text=>{const found=LINK.exec(text);return found?(found[2]?'':'https://')+found[1]:''};
const FORMATS=[['m4a','M4A · plays everywhere'],['mp3','MP3'],['opus','Opus · smallest'],['flac','FLAC · large'],['wav','WAV · largest']];
const LIMITS=[['none','No limit'],['50','50 MB'],['200','200 MB'],['1000','1 GB']];
// Remembered on this Mac, so the next link is one press.
const linkChoice=(()=>{let saved={};try{saved=JSON.parse(localStorage.getItem('playroom-link'))||{}}catch{}const c={kind:'audio',quality:'best',fmt:'m4a',size:'none',...saved};if(!FORMATS.some(([v])=>v===c.fmt))c.fmt='m4a';return c})();
const setLink=(key,value)=>{linkChoice[key]=value;localStorage.setItem('playroom-link',JSON.stringify(linkChoice));renderLink()};

const Link={url:'',info:null,error:'',looking:false,more:false,picked:new Set(),start:'',end:'',version:0,drawn:''};
const roughly=bytes=>!bytes?'':bytes>=1e9?`about ${(bytes/1e9).toFixed(1)} GB`:`about ${Math.max(1,Math.round(bytes/1e6))} MB`;

async function lookAt(url,whole=false){
  const version=++Link.version;Object.assign(Link,{url,info:null,error:'',looking:true,start:'',end:'',picked:new Set()});renderLink();
  try{
    const info=await api('/api/link?url='+encodeURIComponent(url)+(whole?'&whole=1':''));if(version!==Link.version)return;
    Link.info=info;if(info.kind==='list')Link.picked=new Set(info.items.map(i=>i.n));if(info.names)fillNames(url,version);
  }catch(e){if(version===Link.version)Link.error=e.message}
  finally{if(version===Link.version){Link.looking=false;renderLink()}}
}
// SoundCloud names the later songs in a set only when asked one by one: show the card first, fill them in after.
async function fillNames(url,version){
  try{
    const {items}=await api('/api/link?names=1&url='+encodeURIComponent(url));if(version!==Link.version||!Link.info?.items)return;
    for(const found of items){const song=Link.info.items.find(i=>i.n===found.n);if(song)Object.assign(song,found)}
    Link.drawn='';const at=$('.link-songs ol')?.scrollTop||0;renderLink();if($('.link-songs ol'))$('.link-songs ol').scrollTop=at;
  }catch{}
}
function closeLink(){Link.version++;Object.assign(Link,{url:'',info:null,error:'',looking:false});renderLink()}
// Called whenever the search box changes. True while it holds a link, so the library is not searched for it.
function takeLink(text){
  const url=linkIn(text);
  if(!url){if(Link.url)closeLink();return false}
  if(url!==Link.url)lookAt(url);return true;
}

async function saveLink(){
  const {info}=Link,video=linkChoice.kind==='video'&&info.video,list=info.kind==='list';
  try{
    await command('download',{url:Link.url,title:info.title,kind:video?'video':'audio',fmt:video?'mp4':linkChoice.fmt,quality:linkChoice.quality,size:linkChoice.size,
      ...(list?{items:[...Link.picked].sort((a,b)=>a-b)}:{start:Link.start.trim(),end:Link.end.trim()})});
    $('#query').value='';closeLink();loadLibrary();
  }catch{}
}

function renderLink(){
  const box=$('#linkCard'),{info,url}=Link,tools=state.tools||{},helper=state.helper||{};
  box.hidden=!url;$('#library')?.classList.toggle('behind-link',!!url);$('#searchInfo')?.classList.toggle('behind-link',!!url);$('#musicBox')?.classList.toggle('behind-link',!!url);
  if(!url){Link.drawn='';return}
  const now=JSON.stringify([url,Link.looking,Link.error,info?.title,linkChoice,Link.more,[...Link.picked],tools.ytdlp,tools.ffmpeg,helper]);
  if(now===Link.drawn)return;Link.drawn=now;
  const missing=!tools.ytdlp?'yt-dlp':!tools.ffmpeg?'ffmpeg':'';
  keepFocus(box,()=>box.replaceChildren(...(missing?needsHelper(missing):Link.looking?[el('p',{className:'link-wait',textContent:'Looking at the link'})]
    :Link.error?[el('strong',{textContent:'This link cannot be saved'}),el('p',{className:'subtle',textContent:Link.error}),el('div',{className:'link-foot'},button('Try again',()=>lookAt(url)))]
    :info?linkCard(info):[])));
}
function needsHelper(name){
  const helper=state.helper||{},busy=helper.busy&&helper.name===name,error=helper.name===name&&helper.error,go=button(busy?'Installing…':'Install',()=>run('getHelper',{name}),'primary');go.disabled=busy;
  return [el('strong',{textContent:'One thing first'}),el('p',{className:'subtle',textContent:`Saving from links needs ${name}, a free program.`+(state.tools?.brew?' Play Room can install it for you through Homebrew.':' In Terminal: brew install '+name)}),
    error&&el('p',{className:'setup-problem',textContent:error}),state.tools?.brew&&el('div',{className:'link-foot'},go)].filter(Boolean);
}
function linkCard(info){
  const list=info.kind==='list',video=linkChoice.kind==='video'&&info.video,q=linkChoice.quality,chosen=info.items?.filter(i=>Link.picked.has(i.n))||[];
  const facts=[info.by,list?`${info.count} ${info.count===1?'song':'songs'}`:info.duration&&clock(info.duration),info.site].filter(Boolean).join(' · ');
  const art=info.image&&el('img',{src:info.image,alt:'',className:'link-art'});if(art)art.onerror=()=>art.remove();
  const line=(label,control)=>el('div',{className:'choice-row'},el('span',{textContent:label}),control),lossless=['flac','wav'].includes(linkChoice.fmt);
  const total=list?'':roughly(info.sizes?.[video?'video':'audio']?.[q]);
  const save=button(list?`Save ${chosen.length} ${chosen.length===1?'song':'songs'}`:video?'Save video':'Save music',saveLink,'primary',{'data-key':'save'});save.disabled=list&&!chosen.length;
  const more=el('details',{className:'link-more',open:Link.more},el('summary',{textContent:'More options'}),
    !video&&line('Format',choose('Format',FORMATS,linkChoice.fmt,v=>setLink('fmt',v))),
    !list&&line('Only a part',el('span',{className:'link-cut'},...[['start','from','0:00'],['end','to',clock(info.duration)]].map(([key,label,hint])=>el('input',{value:Link[key],placeholder:hint,'aria-label':'Save '+label+' this time',oninput:e=>Link[key]=e.target.value})))),
    line('Skip if bigger than',choose('Skip if bigger than',LIMITS,linkChoice.size,v=>setLink('size',v))));
  more.ontoggle=()=>{Link.more=more.open};
  return [el('div',{className:'link-head'},art,el('div',{},el('strong',{textContent:info.title}),el('p',{className:'subtle',textContent:facts}))),
    info.preview&&el('p',{className:'setup-problem',textContent:'SoundCloud only offers a short preview of this one.'}),
    list&&songPicker(info),
    info.video&&line('Save as',segmented('Save as',[['audio','Music'],['video','Music + video']],linkChoice.kind,v=>setLink('kind',v))),
    line('Quality',segmented('Quality',video?[['low','480p'],['medium','720p'],['best','1080p']]:[['low','Small'],['medium','Medium'],['best','Best']],q,v=>setLink('quality',v))),
    more,
    el('div',{className:'link-foot'},info.inList&&button('Show the whole playlist',()=>lookAt(Link.url,true),'text-button'),el('span',{className:'subtle',textContent:lossless&&!video?'larger file, same sound as the site':total}),save),
    el('p',{className:'footnote',textContent:'Goes to Music › Play Room Downloads. Only save what you have the right to keep.'})].filter(Boolean);
}
function songPicker(info){
  const all=Link.picked.size===info.items.length;
  return el('div',{className:'link-songs'},
    el('div',{className:'link-songs-head'},el('span',{className:'eyebrow',textContent:`${Link.picked.size} of ${info.items.length}`+(info.count>info.items.length?` · the first ${info.items.length} of ${info.count}`:'')}),button(all?'None':'All',()=>{Link.picked=new Set(all?[]:info.items.map(i=>i.n));renderLink()},'text-button')),
    el('ol',{},...info.items.map(i=>el('li',{},el('label',{},el('input',{type:'checkbox',checked:Link.picked.has(i.n),'aria-label':i.title,onchange:e=>{if(e.target.checked)Link.picked.add(i.n);else Link.picked.delete(i.n);const at=document.querySelector('.link-songs ol').scrollTop;renderLink();document.querySelector('.link-songs ol').scrollTop=at}}),el('span',{textContent:i.title}),i.duration>0&&el('output',{textContent:clock(i.duration)}))))));
}

// ---- what is being saved, and what was
let saveDrawn='',savedFor='';
function renderDownload(){
  const d=state.download||{},box=$('#downloadStatus'),shown=!!(d.active||d.message);box.hidden=!shown;
  const now=JSON.stringify([shown,d.active,d.title,d.message,d.error,d.waiting,d.ids]);
  $('#downloadProgress').hidden=!d.active;$('#downloadProgress').value=d.progress||0;
  if(now===saveDrawn)return;saveDrawn=now;
  $('#downloadTitle').textContent=d.active?'Saving '+d.title:d.error?'Not saved: '+d.title:d.title||'';
  $('#downloadCopy').textContent=(d.message||'')+(d.waiting?.length?` · ${d.waiting.length} more in line`:'');
  const id=!d.active&&d.ids?.[0];
  keepFocus($('#downloadActions'),()=>$('#downloadActions').replaceChildren(...[
    d.active&&button('Stop',()=>run('cancelDownload'),'text-button'),d.active&&d.waiting?.length>0&&button('Stop everything',()=>run('cancelDownload',{all:true}),'text-button'),
    id&&button('Play',()=>playItem({id,title:d.title}),'primary'),id&&button('Next',async()=>{try{for(const one of [...d.ids].reverse())await command('queueAdd',{id:one,next:true});notice(d.ids.length>1?`${d.ids.length} songs play next.`:d.title+' plays next.')}catch{}}),
    !d.active&&shown&&button('Dismiss',()=>run('dismissDownload'),'text-button')].filter(Boolean)));
  const key=JSON.stringify(d.ids||[]);if(d.ids?.length&&key!==savedFor&&$('#music').classList.contains('active')&&!Link.url)loadLibrary();savedFor=key;
}

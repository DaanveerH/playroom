'use strict';
// The selector has its own clock. Player polls and seeks never move a selection.
const TrackID=(()=>{
  const panel=$('#trackId'),toggle=$('#openTrackId'),range=$('#idRange'),time=$('#idTime'),share=$('#idAudd');
  const visible=()=>!panel.hidden&&$('#playing').classList.contains('active');
  const busy=()=>!!(session?.waiting.length||session?.copying);
  const canCopy=()=>!session.copying&&(!session.waiting.length||session.responses.length>0);
  const valid=()=>state.connected&&state.currentId&&state.source==='local'&&state.duration>=2&&!state.currentId.startsWith('carol-');
  let session=null,needsSpectrum=false;
  const available=()=>!!state.trackIdClient;
  function controls(){
    const off=busy();
    for(const node of [time,range,$('#idNow'),share])node.disabled=off;
    $('#idCopy').disabled=!canCopy();
    $('#idEarlier').disabled=off||session.at<=0;
    $('#idLater').disabled=off||session.at>=session.duration-1;
    $('#idFind').disabled=off||(!available()&&!share.checked);
    $('#idFind').textContent=session.waiting.length?'Checking…':'Find track';
    $('#idShazam').hidden=!available();
    $('#idShazam').title='Using '+state.trackIdClient;
    $('#idInstall').hidden=available();
    $('#idCopy').textContent=session.copying?'Preparing…':'Copy prompt';
    toggle.querySelector('span').textContent=session.waiting.length?'Checking…':panel.hidden&&session.responses.length?'View results':'Track ID';
  }
  function close(){
    panel.hidden=true;toggle.setAttribute('aria-expanded','false');
    $('#playing').classList.remove('identifying');share.checked=false;
    if(!busy())session=null;
    toggle.querySelector('span').textContent=busy()?'Checking…':'Track ID';
    if(!toggle.hidden)toggle.focus({preventScroll:true});
    Viz.update();
  }
  function open(){
    if(!valid())return;
    panel.hidden=false;toggle.setAttribute('aria-expanded','true');
    $('#playing').classList.add('identifying');
    if(!session){
      session={id:state.currentId,title:state.title,duration:state.duration,at:null,responses:[],waiting:[]};
      select(Viz.position());
    }else{controls();draw();results()}
    panel.scrollIntoView({block:'nearest'});time.focus({preventScroll:true});time.select();
  }
  function update(){
    toggle.hidden=!valid();
    if(session&&(toggle.hidden||session.id!==state.currentId)){
      session=null;close();
    }
    if(session&&!panel.hidden){
      controls();
      if(needsSpectrum)draw();
    }
  }

  // A minute and a half of the actual spectrum with the 12-second lookup window highlighted.
  const start=()=>Math.max(0,Math.min(session.at-6,session.duration-12));
  function draw(){
    if(!session||panel.hidden)return;
    const el=$('#idWave'),w=el.clientWidth,h=el.clientHeight,dpr=devicePixelRatio||1;
    if(!w||!h)return;
    el.width=Math.round(w*dpr);el.height=Math.round(h*dpr);
    const g=el.getContext('2d');g.scale(dpr,dpr);
    const lo=+range.min,span=+range.max-lo+1,px=t=>(t-lo)*w/span;
    const begin=start(),end=Math.min(begin+12,session.duration);
    g.fillStyle='#252525';g.fillRect(px(begin),0,px(end)-px(begin),h);
    needsSpectrum=Viz.energy(session.id,lo)==null;
    for(let i=0;i<w;i+=4){
      const t=lo+span*i/w;
      const power=Math.max(Viz.energy(session.id,t)||0,Viz.energy(session.id,t+.1)||0);
      const size=needsSpectrum?2:Math.min(h-6,4+power*(h*1.8));
      g.fillStyle=t>=begin&&t<end?'#ededed':'#666';
      g.fillRect(i,(h-size)/2,2,size);
    }
    const cursor=Math.max(1,Math.min(w-1,px(session.at+.5)));
    g.fillStyle='#fff';g.fillRect(cursor-1,0,2,h);
    $('#idFrom').textContent=clock(lo);$('#idTo').textContent=clock(lo+span);
    $('#idWindow').textContent=clock(begin)+' – '+clock(end);
  }
  function select(at,center=true){
    const s=session;
    at=Math.max(0,Math.min(s.duration-1,Math.floor(at)));
    if(s.at!==at){
      s.at=at;s.responses=[];s.clip=null;s.saved=null;
      const saved=(state.bookmarks||[]).find(m=>m.time===at&&m.recording);
      if(saved){
        s.saved=saved.recording;
        s.responses.push({provider:'saved',attempts:[{start:start(),speed:1,match:saved.recording}]});
      }
      $('#idExport').hidden=true;results();
    }
    if(center){
      const lo=Math.max(0,Math.min(s.duration-90,at-45));
      range.min=lo;range.max=Math.min(s.duration-1,lo+89);
    }
    range.value=at;range.setAttribute('aria-valuetext',clock(at));
    time.value=clock(at);time.setCustomValidity('');draw();controls();
  }
  function readTime(){
    const str=time.value.trim(),value=str.split(':').reduce((n,v)=>n*60+Number(v),0);
    if(!/^\d+(:[0-5]\d){0,2}$/.test(str)||value>=session.duration){
      time.setCustomValidity('Enter a time inside the set, like 24:30 or 1:04:30.');
      time.reportValidity();return false;
    }
    if(value!==session.at)select(value);
    return true;
  }
  toggle.onclick=()=>panel.hidden?open():close();
  $('#idInstall').onclick=()=>Settings.open('music');
  $('#idClose').onclick=close;
  $('#idNow').onclick=()=>select(Viz.position());
  $('#idEarlier').onclick=()=>{if(readTime())select(session.at-10)};
  $('#idLater').onclick=()=>{if(readTime())select(session.at+10)};
  range.oninput=()=>select(+range.value,false);
  time.oninput=()=>time.setCustomValidity('');
  time.onchange=()=>{if(session)readTime()};
  time.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();if(readTime())time.blur()}};
  share.onchange=controls;
  new ResizeObserver(draw).observe($('#idWave'));

  // A repeated Shazam hit and agreement between two catalogues mean different things.
  const providerName=p=>({saved:'Saved ID',audd:'AudD',shazam:'Shazam'})[p];
  const key=v=>v.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  function same(a,b){
    if(a.isrc&&b.isrc)return a.isrc===b.isrc;
    // Two different catalogue IDs are two different recordings, even with the same title.
    if(a.apple&&b.apple)return a.apple===b.apple;
    if(a.spotify&&b.spotify)return a.spotify===b.spotify;
    return key(a.title)===key(b.title)&&key(a.artist)===key(b.artist);
  }
  function matches(){
    const groups=[];
    for(const response of session.responses){
      for(const attempt of response.attempts){
        const hit=attempt.match;if(!hit)continue;
        const sample={...attempt,provider:response.provider};
        const group=groups.find(g=>same(g.hit,hit));
        if(group){
          group.samples.push(sample);
          for(const k of ['apple','spotify','isrc'])if(!group.hit[k])group.hit[k]=hit[k];
        }else groups.push({hit:{...hit},samples:[sample]});
      }
    }
    return groups;
  }
  const caption=text=>el('p',{className:'footnote',textContent:text});
  function releaseLinks(hit){
    const terms=encodeURIComponent((hit.artist+' '+hit.title).replace(/[()[\]]/g,' ').replace(/\s+/g,' ').trim());
    const choices=[['','Open…']];
    if(hit.apple)choices.push(['https://music.apple.com/us/song/'+hit.apple,'Apple Music']);
    choices.push(hit.spotify?['https://open.spotify.com/track/'+hit.spotify,'Spotify']:
      ['https://open.spotify.com/search/'+terms,'Search Spotify']);
    choices.push(['https://bandcamp.com/search?q='+terms+'&item_type=t','Search Bandcamp']);
    if(hit.isrc)choices.push(['https://musicbrainz.org/search?query=isrc%3A'+encodeURIComponent(hit.isrc)+'&type=recording&method=advanced','Check ISRC on MusicBrainz']);
    const other=choose('More release links',choices,'',url=>{other.value='';if(url)openExternal(url)});
    other.options[0].disabled=true;
    return [button('Search Beatport',()=>openExternal('https://www.beatport.com/search?q='+terms),'text-button'),other];
  }
  const shift=speed=>(speed>1?'+':'')+Number(((speed-1)*100).toFixed(2))+'%';
  async function copy(text){
    if(native({action:'copyTrackText',text}))return;
    await navigator.clipboard.writeText(text);
  }
  async function save(hit){
    const s=session,at=s.at;
    try{
      await command('bookmark',{id:s.id,seconds:at,recording:hit});
      if(session===s&&s.at===at){s.saved=hit;results();notice('Saved at '+clock(at)+' in Moments.')}
    }catch{} // command shows the server's explanation
  }
  function card({hit,samples}){
    const names=[...new Set(samples.map(s=>providerName(s.provider)))];
    const base=samples[0],repeat=samples.find(s=>s.provider===base.provider&&s.start!==base.start);
    const evidence=[names.join(' + ')];
    if(repeat&&base.match.offset!=null&&repeat.match.offset!=null){
      const difference=(repeat.match.offset-base.match.offset)-(repeat.start-base.start)/base.speed;
      evidence.push(Math.abs(difference)<1?'matched twice':'timing differs');
    }else if(repeat)evidence.push('2 samples');
    if(base.speed!==1)evidence.push(shift(base.speed)+' speed');
    if(base.start!==start())evidence.push('nearby at '+clock(base.start));
    const name=hit.artist+' — '+hit.title;
    const savedSame=session.saved&&same(session.saved,hit);
    const actions=el('div',{className:'id-links'},
      button(savedSame?'Saved':session.saved?'Saved ID differs':'Save moment',()=>save(hit),'secondary',{disabled:!!session.saved}),
      button('Copy ID',()=>copy(name+(hit.isrc?'\nISRC '+hit.isrc:'')).then(()=>notice('Track ID copied.')).catch(()=>notice('Could not copy.',true)),'text-button'),
      ...releaseLinks(hit));
    return el('article',{className:'id-match'},el('span',{className:'eyebrow',textContent:evidence.join(' · ')}),
      el('h3',{textContent:hit.title}),el('div',{textContent:hit.artist}),
      hit.isrc&&el('code',{textContent:'ISRC '+hit.isrc}),actions);
  }
  function results(){
    const items=[],groups=matches();
    const bpm=session.responses.find(r=>r.bpm)?.bpm;
    $('#idTempo').textContent=bpm?'Set ≈'+Math.round(bpm)+' BPM':'';
    const pending=session.waiting.filter(p=>p!=='shazam'||!session.verifying).map(providerName),errors=[];
    if(pending.length)items.push(caption('Checking '+pending.join(' and ')+' at '+clock(session.at)+'…'));
    if(session.verifying)items.push(caption('Checking a second sample…'));
    if(groups.length>1)items.push(caption('Different IDs near this time. Try either side of the transition.'));
    for(const group of groups)items.push(card(group));
    for(const r of session.responses){
      const provider=providerName(r.provider);
      if(r.warning)errors.push(r.warning);
      if(r.attempts.length&&!r.attempts.some(a=>a.match)){
        const shifts=r.attempts.filter(a=>a.speed!==1).map(a=>shift(a.speed));
        items.push(caption(provider+' found no match'+(shifts.length?' at normal speed or '+shifts.join(' / '):'')+'.'));
      }
    }
    for(const error of errors)items.push(caption(error));
    if(!pending.length&&!groups.length&&session.responses.length)
      items.push(caption('Try a clearer moment, or copy the prompt to investigate the clip.'));
    const box=$('#idResults');
    keepFocus(box,()=>box.replaceChildren(...items));
    const bounds=panel.getBoundingClientRect(),view=$('main').getBoundingClientRect();
    if(visible()&&session.responses.length&&bounds.top<view.bottom&&bounds.bottom>view.top){
      const first=box.querySelector('.id-match')||box;
      first.scrollIntoView({block:'nearest'});
    }
  }

  const request=(s,provider,verifySpeed)=>api('/api/action',{action:'trackId',id:s.id,seconds:s.at,provider,verifySpeed,shareAudio:provider==='audd'});
  async function check(s,provider){
    const response=await request(s,provider).catch(e=>({provider,attempts:[],warning:e.message}));
    if(session!==s)return;
    s.responses.push(response);
    s.responses.sort((a,b)=>b.provider.localeCompare(a.provider));
    if(provider==='shazam'&&response.verifySpeed){
      s.verifying=true;controls();results();
      try{
        const second=await request(s,provider,response.verifySpeed);
        response.attempts.push(...second.attempts);
        if(!second.attempts.some(a=>a.match))response.warning='No match on the second sample.';
      }catch(e){response.warning='The second sample could not be checked.'+(e.message.includes('request limit')?' '+e.message:'')}
      s.verifying=false;
      if(session!==s)return;
    }
    s.waiting=s.waiting.filter(p=>p!==provider);controls();results();
  }
  $('#idFind').onclick=()=>{
    if(busy()||!readTime())return;
    const s=session;
    s.waiting=[...(available()?['shazam']:[]),...(share.checked?['audd']:[])];
    share.checked=false;  // each audio upload requires a fresh choice
    s.responses=[];$('#idExport').hidden=true;results();controls();
    for(const provider of s.waiting)check(s,provider);
  };

  function brief(s,clip){
    const lines=['Which recording and exact mix is playing at '+clock(s.at)+' in this DJ set?',
      'Set title '+JSON.stringify(s.title),'Local audio '+JSON.stringify(clip.path),
      'The clip starts at '+clock(clip.start)+' in the set. The selected moment is '+clock(s.at-clip.start)+' into the clip.',
      'A useful ID includes the artist, title, remix, release link, ISRC if available, and evidence for the match.'];
    const bpm=s.responses.find(r=>r.bpm)?.bpm;
    if(bpm)lines.push('Estimated set tempo near the selection is '+bpm+' BPM. The release tempo may differ.');
    if(s.waiting.length)lines.push('Still checking '+s.waiting.map(providerName).join(' and ')+'.');
    for(const result of s.responses){
      for(const a of result.attempts){
        const hit=a.match,details=hit?[hit.artist,hit.title,hit.isrc,hit.offset!=null?'recording offset '+hit.offset+'s':''].filter(Boolean):null;
        const where=result.provider==='saved'?' at '+clock(s.at):' at '+clock(a.start)+' in set, speed '+a.speed+'x';
        lines.push(providerName(result.provider)+where+' — '+(hit?JSON.stringify(details):'no match'));
      }
      if(result.warning)lines.push(providerName(result.provider)+' — '+JSON.stringify(result.warning));
    }
    if(clip.extra)lines.push('',clip.extra);
    return lines.join('\n');
  }
  $('#idCopy').onclick=async()=>{
    if(!canCopy()||!readTime())return;
    const s=session;
    s.copying=true;controls();
    try{
      if(!s.clip)s.clip=await request(s,'clip');
      if(session!==s)return;
      await copy(brief(s,s.clip));$('#idExport').hidden=false;
      $('#idReveal').hidden=!window.webkit?.messageHandlers?.native;
      $('#idExport').scrollIntoView({block:'nearest'});
    }catch(e){notice(e.message||'Could not copy the prompt.',true)}
    finally{s.copying=false;if(session===s)controls()}
  };
  $('#idReveal').onclick=()=>{if(session?.clip)native({action:'showTrackClip',name:session.clip.path.split('/').pop()})};
  function recall(mark){
    if(!valid()||busy()){notice('Finish the current lookup first.');return}
    open();select(mark.time);panel.scrollIntoView({block:'nearest'});
  }
  return {update,close,visible,recall};
})();

'use strict';
// The settings page: sections on the left, rows on the right. Changes apply at once; there is no Save.
// Rule for what lives here: things you set now and then. Retired themes and legacy views live in Archive.
const Settings=(()=>{
  const SECTIONS=[['general','General'],['speakers','Speakers'],['map','Home map'],['music','Music'],['spotify','Spotify'],['about','About'],['archive','Archive']];
  let section='general',back='playing',signature='',copies='',confirming='',confirmTimer=0;
  const isOpen=()=>$('#settings').classList.contains('active');

  // ---- building blocks
  const row=(title,copy,...controls)=>el('div',{className:'settings-row'},el('div',{},el('strong',{textContent:title}),copy&&el('p',{className:'subtle',textContent:copy})),el('div',{className:'settings-control'},...controls));
  const group=(title,...rows)=>el('section',{className:'settings-group'},title&&el('h3',{textContent:title}),el('div',{className:'settings-card'},...rows));
  const tick=(label,on,change,disabled=false)=>el('input',{type:'checkbox',checked:!!on,disabled,'aria-label':label,onchange:e=>change(e.target.checked)});
  const copyText=(label,text)=>button('Copy',async()=>{try{await navigator.clipboard.writeText(text);notice('Copied.')}catch{notice(text)}},'secondary',{'aria-label':'Copy: '+label});
  const sure=(key,label,work)=>button(confirming===key?'Click again to confirm':label,()=>{
    if(confirming===key){confirming='';clearTimeout(confirmTimer);work()}
    else{confirming=key;clearTimeout(confirmTimer);confirmTimer=setTimeout(()=>{confirming='';render()},4000)}
    render();
  },'secondary',{'data-key':key});
  const disclosure=(title,...children)=>el('details',{className:'settings-more'},el('summary',{textContent:title}),...children);

  // ---- sections
  const VIEWS={
    general:()=>['How Play Room behaves on this Mac.',
      group('Window',
        row('Keep on top','Stay above other windows.',tick('Keep on top',Prefs.pinned,Prefs.pin)),
        row('Open on','The page you see first.',choose('Open on',[['playing','Listen'],['music','Music'],['speakers','Rooms'],['visual','Visual']],Prefs.start==='sound'?'speakers':Prefs.start,Prefs.setStart)))],

    speakers(){
      const rooms=state.connected?state.rooms||[]:[],sonos=rooms.filter(r=>!r.local),mac=rooms.some(r=>r.local);
      const copy=finding?'Looking…':sonos.length?`${sonos.length} room${sonos.length===1?'':'s'} on this Wi-Fi.`:state.discovery==='offline'?'This Mac is not on a network.':mac?'None found. Playing through this Mac.':'Not connected.';
      const find=button(finding?'Looking…':'Find again',reconnect);find.disabled=finding;
      return ['Your Sonos rooms, and what each one is on the map.',
        group('Connection',row('Sonos',copy,find),
          state.discovery==='blocked'&&row('Local Network access','macOS is not letting Play Room see your speakers. Switch it on, then find again.',button('Open System Settings',()=>native({action:'localNetworkSettings'})))),
        ...sonos.map(r=>group(r.name,
          homePlan?.rooms&&row('Room on the map','',choose(r.name+' on the map',[['','Not on the map'],...homePlan.rooms.map((p,i,all)=>[p.id,all.filter(q=>q.name===p.name).length>1?`${p.name} (${all.slice(0,i+1).filter(q=>q.name===p.name).length})`:p.name])],state.layout?.[r.id]?.place||'',place=>run('place',{id:r.id,place}))),
          r.pair&&row('Left and right',`${speakerLabels(r).map(cap).join(' and ')}. Swap them if they are the wrong way round.`,button('Swap',()=>run('place',{id:r.id,first:other(firstSide(r))}),'secondary',{'aria-label':'Swap the '+r.name+' speakers'})),
          row('Loudness','Fuller bass at low volume.',tick(r.name+' loudness',r.loudness,value=>{r.loudness=value;run('tune',{id:r.id,field:'loudness',value})},!r.online)),
          r.calibrated?row('Trueplay','Your measured room tuning.',tick(r.name+' Trueplay',r.trueplay,value=>{r.trueplay=value;run('tune',{id:r.id,field:'trueplay',value})},!r.online))
            :row('Trueplay','Not measured yet. Do it once in the Sonos phone app, then switch it on here.',button('How to',()=>openExternal('https://support.sonos.com/article/tune-your-sonos-speakers-with-trueplay'),'secondary',{'aria-label':'How to measure '+r.name}))))];
    },

    map(){
      const plan=homePlan;if(!plan?.rooms)return ['Your rooms appear here once speakers are found.'];
      return [plan.error||(plan.automatic?'A starter layout, made from your Sonos rooms.':`${plan.name} · ${plan.rooms.length} rooms · ${plan.speakers.length} speakers`),
        group('Layout',row('Arrange','Move furniture and speakers around in 3D.',button('Open the map',()=>{tab('speakers');editMap()},'primary'))),
        el('section',{className:'settings-group'},el('h3',{textContent:'Rooms'}),roomEditor()),
        group('Blueprint file',
          row('Import','A small JSON file of your rooms, in feet or metres.',button('Import…',importFile)),
          row('Export','Save this map to edit by hand or share.',button('Export…',exportFile)),
          (!plan.automatic||plan.error)&&row('Starter layout','Go back to the automatic map. Yours is kept as home.json.bak.',sure('starter','Use starter layout',()=>mapWrite(async()=>{if(mapInUse())return;await command('blueprintReset');await loadHome(true)}).catch(()=>{}))))];
    },

    music(){
      const roots=state.roots||[];
      return ['Your local library and optional track recognition.',
        group('Folders',...roots.map(path=>row(path.split('/').pop()||path,path,button('Remove',()=>run('folderRemove',{path}).then(()=>loadLibrary()),'text-button',{'aria-label':'Stop looking in '+path}))),
          row(state.scanning||state.busy?'Looking for music…':`${state.libraryCount||0} music file${state.libraryCount===1?'':'s'}`,roots.length?'Removing a folder here never touches its files.':'Add a folder to start.',button('Refresh',refreshMusic),button('Add folder',addFolder,'primary'))),
        group('Track ID',
          row('Shazam',state.trackIdClient?'Find track sends fingerprints through '+state.trackIdClient+', an unofficial client.':'In the project folder, run ./scripts/install-track-id.sh with uv installed, or install SongRec.',
            state.trackIdClient?el('output',{textContent:'Ready'}):copyText('Track ID installer','./scripts/install-track-id.sh')),
          row('AudD','Select AudD for a second opinion. Each check shares up to 12 seconds of audio. The free test token has a daily limit.'),
          row('Local clips','Copy prompt saves up to 24 seconds on this Mac. Clips older than a week are removed on launch or the next export.')),
        group('Storage',row('Prepared copies',(copies?copies+'. ':'')+'Made from your files so speakers can play them. Safe to clear; they are made again when needed.',sure('copies','Clear',async()=>{await run('clearCopies');storage()})))];
    },

    spotify(){
      const sp=state.spotify||{};
      return ['Search Spotify and play it in your rooms. Needs Spotify Premium.',
        sp.connected?group('Account',row(sp.name||'Connected',sp.error||(sp.ready?'Search it, and find your playlists, on the Music tab.':'Starting…'),sure('spotify','Disconnect',async()=>{await run('spotifyDisconnect');libraryItems=[];renderLibrary()})),
            row('In the Sonos app','Rooms play through the Spotify account linked there: Settings › Services.')):Setup.SpotifyPanel(state,{command}),
        sp.connected&&el('p',{className:'footnote',textContent:Setup.SPOTIFY_NOTE})];
    },

    about(){
      const app=state.app||{},tools=state.tools||{},update='git pull && ./install.sh';
      return ['Native macOS player for your rooms and your desk. Not affiliated with Sonos.',
        el('div',{className:'about-hero'},
          el('img',{src:'/icon-3d.png',alt:'Play Room icon',className:'about-icon'}),
          el('div',{},el('strong',{textContent:app.name||'Play Room'}),el('span',{textContent:'Version '+(app.version||'—')}))),
        disclosure('Keyboard shortcuts',
          el('div',{className:'settings-card'},...[['Play or pause','space'],['Media keys from any app','⏮ ⏯ ⏭'],['Back and forward 15 seconds','← →'],['Volume','↑ ↓'],['Identify a track on Listen','I'],['Listen to Visual','1 – 4'],['Fill the window in Visual','F'],['Show or hide video','⇧ ⌘ V'],['Settings','⌘ ,']].map(([what,key])=>row(what,'',el('kbd',{textContent:key}))))),
        disclosure('Helpers & diagnostics',
          el('div',{className:'settings-card'},
            row('Run setup again','Speakers, map, music and Spotify.',button('Run setup',()=>{if(!mapInUse())setup.open()})),
            row('Settings, map and logs','Stored locally on this Mac.',button('Show in Finder',()=>{if(!native({action:'openData'}))notice('Open the Mac app to see the folder.')})),
            row('Update from source',update,copyText('update command',update)),
            ...[['ffmpeg','FFmpeg','Plays your files.',tools.ffmpeg],['yt-dlp','yt-dlp','Saves music from links.',tools.ytdlp],['go-librespot','go-librespot','Connects Spotify.',state.spotify?.installed]].map(([id,name,copy,found])=>{
              const h=state.helper||{},mine=h.name===id,b=button(mine&&h.busy?'Working…':found?'Update':'Install',()=>run('getHelper',{name:id}),found?'secondary':'primary',{'aria-label':(found?'Update ':'Install ')+name});b.disabled=!!h.busy;
              return row(name,mine&&h.error?h.error:mine&&h.done?`${name} ${h.done}.`:found?copy:copy+(tools.brew?' Not installed.':' In Terminal: brew install '+id),tools.brew?b:found?el('output',{textContent:'found'}):copyText(name,'brew install '+id))})))];
    },

    archive(){
      const carols=MusicBox.list(),off=!!state.preparation?.active||!state.connected;
      const musicBoxOn=Archive.get('musicBox');
      return ['Retired themes, legacy views and built-in demos. Everything here stays off until you switch it on.',
        group('Themes & seasonal',
          row('Christmas','Tree, presents, fairy lights, snow, garland and winter palette. Retired from automatic calendar scheduling.',tick('Christmas',Season.on,on=>Season.set(on))),
          row('Music Box','Six synthesized carols. Play them below instead of on the Music tab.',tick('Music Box',musicBoxOn,on=>{Archive.set('musicBox',on);if(on)MusicBox.ensure().then(()=>render())}))),
        musicBoxOn&&el('section',{className:'settings-group'},
          el('div',{className:'archive-carols-head'},el('h3',{textContent:'Music Box carols'}),carols.length&&button('Play all',()=>MusicBox.playAll(),'text-button')),
          el('div',{className:'settings-card archive-carols'},
            carols.length?el('div',{className:'carols'},...carols.map(c=>{const b=button(c.title,()=>MusicBox.play(c),'carol'+(c.id===state.currentId?' current':''),{'aria-label':'Play '+c.title});b.disabled=off;return b}))
              :el('p',{className:'subtle',textContent:'Loading carols…'}))),
        group('Deck & legacy views',
          row('Paper look for the deck','Warm ivory background (#FAF9F5) instead of the unified dark studio.',tick('Paper look for the deck',Archive.get('paperDeck'),on=>Archive.set('paperDeck',on))),
          row('iPhone Duo frame','Simulated foldable bezel and status bar around the deck preview.',tick('iPhone Duo frame',Archive.get('duoFrame'),on=>Archive.set('duoFrame',on))),
          row('Full-screen Automix lanes','Legacy full-stage gain and bass curves canvas.',tick('Full-screen Automix lanes',Archive.get('automixLanes'),on=>Archive.set('automixLanes',on))),
          row('Demo reels','Include built-in study recordings (Umber, Salt Air, Night Ferry) alongside your library.',tick('Demo reels',Archive.get('demoReels'),on=>Archive.set('demoReels',on))))];
    }
  };

  // ---- the rooms on the map: rename, resize, add, remove. The server works out what has to move.
  const editRoom=(change,message)=>mapWrite(async()=>{if(mapInUse())throw new Error('editing');await command('editRoom',change);if(message)notice(message);await loadHome(true,true);render()}).catch(()=>{});
  function roomEditor(){
    const plan=homePlan,card=el('div',{className:'settings-card'}),fixed=!plan.autoWalls||!!plan.error;
    const span=(r,axis)=>{const v=r.poly.map(p=>p[axis]);return Math.max(...v)-Math.min(...v)};
    for(const r of plan.rooms){
      const name=el('input',{value:r.name,maxLength:60,'aria-label':'Name of '+r.name,onkeydown:e=>{if(e.key==='Enter')e.target.blur()},onchange:e=>{
        const value=e.target.value.trim();if(!value){e.target.value=r.name;return}
        savePlan(p=>p.rooms.find(q=>q.id===r.id).name=value,'Renamed to '+value+'.').catch(()=>{e.target.value=r.name})}});
      const sizes=fixed?[]:[['width','W',0],['depth','D',1]].map(([axis,letter,i])=>{
        const size=span(r,i),step=by=>{const b=button(by<0?'−':'+',()=>editRoom({op:'resize',id:r.id,axis,value:Math.round(size+by)}),'secondary',{'aria-label':`${r.name}: ${axis} ${by<0?'smaller':'larger'}`});b.disabled=size+by<4||size+by>200;return b};
        return el('span',{className:'room-size'},step(-1),el('output',{textContent:`${letter} ${Math.round(size*10)/10}`}),step(1))});
      card.append(el('div',{className:'room-edit'},name,...sizes,!fixed&&plan.rooms.length>1&&sure('remove-'+r.id,'Remove',()=>editRoom({op:'remove',id:r.id},r.name+' is off the map.'))));
    }
    if(fixed)card.append(el('p',{className:'footnote room-note',textContent:'This blueprint draws its own walls, so room sizes are changed in the file.'}));
    else{
      const kind=choose('Kind of room to add',Setup.TYPES,'bedroom'),size=choose('Size of the room to add',Setup.SIZES.map(([v,,hint])=>[v,cap(v)+' · '+hint.split(' (')[0]]),'medium');
      card.append(el('div',{className:'room-add'},kind,size,button('+ Add room',()=>editRoom({op:'add',type:kind.value,size:size.value,name:kind.selectedOptions[0].textContent},'Added to the right of your home.'))));
    }
    return el('div',{},card,!fixed&&el('p',{className:'footnote',textContent:'W is width and D is depth, in feet.'}));
  }
  function importFile(){if(!native({action:'blueprint'}))$('#blueprintFile').click()}
  function exportFile(){
    const {automatic,error,...plan}=homePlan||{},text=JSON.stringify(plan,null,1),name=(String(plan.name||'home').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'home')+'.blueprint.json';
    if(native({action:'saveBlueprint',text,name}))return;
    const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));el('a',{href:url,download:name}).click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  // ---- the page
  async function storage(){try{copies=(await api('/api/storage')).copies;render()}catch{}}
  function show(id){section=SECTIONS.some(([v])=>v===id)?id:'general';confirming='';signature='';render();$('main').scrollTop=0;if(section==='music')storage();if(section==='archive'&&Archive.get('musicBox'))MusicBox.ensure().then(()=>render())}
  function open(id){
    if(setup.active)return;
    if(!isOpen()){back=$('.tab.active')?.id||'playing';if(document.body.classList.contains('video-mode'))native({action:'hideVideo'})}
    tab('settings');if(!isOpen())return;
    show(id||section);$('#settingsNav [aria-current]')?.focus({preventScroll:true});
  }
  function close(){if(!isOpen())return;tab(back);$('#openSettings').focus({preventScroll:true})}
  function render(){
    if(!isOpen())return;
    const now=JSON.stringify([section,confirming,copies,finding,Prefs.pinned,Prefs.start,Season.on,Archive.snapshot(),MusicBox.list().map(c=>c.id),state.currentId,state.helper,state.connected,state.discovery,state.scanning,state.busy,state.libraryCount,state.roots,state.trackIdClient,state.tools,state.app,state.spotify,state.layout,
      (state.rooms||[]).map(r=>[r.id,r.name,r.online,r.loudness,r.trueplay,r.calibrated,!!r.pair]),homePlan]);
    if(now===signature)return;
    const body=$('#settingsBody'),busy=document.activeElement;
    if(signature&&body.contains(busy)&&(busy.tagName==='SELECT'||busy.tagName==='INPUT'&&busy.type!=='checkbox'))return;
    signature=now;
    $('#settingsNav').replaceChildren(button('‹ Back',close,'settings-back',{'aria-label':'Back to the player'}),...SECTIONS.map(([id,name])=>button(name,()=>{show(id);$('#settingsNav [aria-current]').focus({preventScroll:true})},'',id===section?{'aria-current':'page'}:{})));
    const [copy,...parts]=VIEWS[section]();
    $('#settingsNav [aria-current]').scrollIntoView({block:'nearest',inline:'nearest'});
    keepFocus(body,()=>body.replaceChildren(...[el('h1',{textContent:SECTIONS.find(([id])=>id===section)[1]}),el('p',{className:'subtle',textContent:copy}),...parts].filter(Boolean)));
  }
  return {open,close,render,show,get isOpen(){return isOpen()}};
})();
window.openSettings=()=>Settings.isOpen?Settings.close():Settings.open();
$('#openSettings').onclick=()=>Settings.open();
$('#blueprintFile').onchange=async e=>{const file=e.target.files[0];e.target.value='';if(file)window.importBlueprint(await file.text())};

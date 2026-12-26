'use strict';
// First run: speakers, home, music, Spotify, done. Every step can be skipped, and Map settings opens it again.
//   Setup.create({root,command,getState,getPlan,loadHome,find,external,native,done}) -> {open(),update(),active}
const Setup=(()=>{
  const TYPES=[['living','Living room'],['bedroom','Bedroom'],['kitchen','Kitchen'],['dining','Dining room'],['office','Office'],['bathroom','Bathroom'],['hallway','Hallway'],['other','Other']];
  const SIZES=[['small','S','11 × 12 ft (3.4 × 3.7 m)'],['medium','M','13 × 15 ft (4 × 4.6 m)'],['large','L','17 × 20 ft (5.2 × 6.1 m)']];
  const SHAPES=[['regular','Regular'],['long','Long'],['corner','L-shaped']];
  const GUESS=[['living',/living|lounge|family|den\b|tv/i],['bedroom',/bed|nursery|guest|kids/i],['kitchen',/kitchen/i],['dining',/dining/i],['office',/office|study|desk/i],['bathroom',/bath|shower|wc|toilet/i],['hallway',/hall|entry|stairs/i]];
  const guess=name=>(GUESS.find(([,words])=>words.test(name))||['other'])[0];
  const el=(tag,props={},...children)=>{const e=document.createElement(tag);for(const [k,v] of Object.entries(props))k in e?e[k]=v:e.setAttribute(k,v);e.append(...children.filter(c=>c!=null&&c!==false));return e};
  const button=(text,onclick,className='secondary')=>el('button',{type:'button',className,textContent:text,onclick});
  const choose=(label,options,value,change)=>{const s=el('select',{'aria-label':label},...options.map(([v,t])=>el('option',{value:v,textContent:t})));s.value=value;s.onchange=()=>change(s.value);return s};

  function create({root,command,getState,getPlan,loadHome,find,external,native,done}){
    const STEPS=[['speakers','Speakers'],['home','Home'],['music','Music'],['spotify','Spotify'],['ready','Ready']];
    let active=false,step=0,signature='',rows=null,rowsKey='',redraw=false,busy=false,problem='',offered=false,opener=null;
    const go=n=>{step=Math.max(0,Math.min(STEPS.length-1,n));problem='';signature='';root.scrollTop=0;update();root.querySelector('h1')?.focus()};
    async function attempt(work){if(busy)return;busy=true;problem='';signature='';update();try{await work()}catch(e){problem=e.message}finally{busy=false;signature='';update()}}
    const leave=()=>attempt(async()=>{await command('setup',{value:'done'});active=false;root.hidden=true;document.body.classList.remove('setting-up');done();opener?.focus?.()});

    // ---- one row per room: the Sonos ones are known, the rest are yours to add
    function fromSonos(){
      const list=(getState().rooms||[]).map(r=>r.local?{name:'Living Room',type:'living',size:'medium',shape:'regular',speakers:1,sonos:r.id,note:'this Mac'}
        :{name:r.name,type:guess(r.name),size:'medium',shape:'regular',speakers:r.pair?2:1,sonos:r.id,note:r.pair?'stereo pair':'Sonos'});
      return list.length?list:[{name:'Living Room',type:'living',size:'medium',shape:'regular',speakers:0}];
    }
    function rowsNow(){
      const key=(getState().rooms||[]).map(r=>r.id).join();
      if(!rows||key!==rowsKey){const mine=(rows||[]).filter(r=>!r.sonos&&r.added);rows=[...fromSonos(),...mine];rowsKey=key}
      return rows;
    }
    function roomRow(r,i){
      const name=el('input',{value:r.name,maxLength:60,'aria-label':'Room name',className:'setup-name',oninput:e=>r.name=e.target.value});
      const sizes=el('span',{className:'segmented',role:'group','aria-label':'Size of '+r.name},...SIZES.map(([v,t,hint])=>el('button',{type:'button',textContent:t,title:hint,'aria-label':t==='S'?'Small, '+hint:t==='M'?'Medium, '+hint:'Large, '+hint,'aria-pressed':String(r.size===v),onclick:e=>{r.size=v;for(const b of e.target.parentElement.children)b.setAttribute('aria-pressed',String(b===e.target))}})));
      return el('li',{className:'setup-room'},name,
        r.sonos?el('span',{className:'subtle setup-note',textContent:'● '+r.note}):button('Remove',()=>{rows.splice(i,1);signature='';update()},'text-button setup-note'),
        el('div',{className:'setup-choices'},choose('Kind of room',TYPES,r.type,v=>r.type=v),sizes,choose('Shape',SHAPES,r.shape,v=>r.shape=v)));
    }

    // ---- the steps: title, copy, body, and the button that moves on
    const views={
      speakers(s){
        const rooms=(s.rooms||[]).filter(r=>!r.local),look=button(busy?'Looking…':'Look again',()=>attempt(find));look.disabled=busy;
        if(rooms.length)return {title:`Found ${rooms.length} Sonos room${rooms.length===1?'':'s'}`,copy:'Play Room controls these. Nothing changes on them until you press something.',
          body:[el('ul',{className:'setup-list'},...rooms.map(r=>el('li',{textContent:r.name+(r.pair?' · stereo pair':'')})))],next:'Continue'};
        if(s.discovery==='blocked')return {title:'Local Network access looks off',copy:'Your Mac is not letting Play Room see your speakers. Turn it on in System Settings › Privacy & Security › Local Network, then look again.',
          body:[el('div',{className:'setup-actions'},button('Open System Settings',()=>native({action:'localNetworkSettings'})),look)],next:'Continue with this Mac'};
        if(s.discovery==='offline')return {title:'This Mac is not on a network',copy:'Join the Wi-Fi your speakers use, then look again.',body:[look],next:'Continue with this Mac'};
        if(s.discovery==='none')return {title:'No Sonos found',copy:'Play Room will play through this Mac for now, and keep looking. If you do have speakers, check that this Mac is on the same Wi-Fi.',body:[look],next:'Continue with this Mac'};
        return {title:'Finding your speakers',copy:'This takes a few seconds. If macOS asks about the local network, choose Allow.',body:[el('p',{className:'setup-wait',textContent:'looking'})],next:'Continue'};
      },
      home(){
        const plan=getPlan(),mine=plan?.rooms&&!plan.automatic;
        if(mine&&!redraw)return {title:'Your map is already drawn',copy:`${plan.name}, ${plan.rooms.length} room${plan.rooms.length===1?'':'s'}. Keep it, or start again from a blank one.`,body:[button('Draw a new map',()=>{redraw=true;signature='';update()})],next:'Keep my map'};
        const list=rowsNow();
        return {title:'Draw your home',copy:'Rough sizes are fine. You can move furniture and change rooms later.',
          body:[mine&&el('p',{className:'setup-problem',textContent:'This replaces the map you have now.'}),el('ul',{className:'setup-rooms'},...list.map(roomRow)),
            el('div',{className:'setup-actions'},button('+ Add a room',()=>{rows.push({name:'New room',type:'other',size:'medium',shape:'regular',speakers:0,added:true});signature='';update();const names=root.querySelectorAll('.setup-name');names[names.length-1]?.select()}),
              button('Import a blueprint file',()=>{leave().then(()=>{if(!active)document.querySelector('#blueprintImport').click()})},'text-button')),
            el('p',{className:'footnote',textContent:'Rooms without a speaker are fine: they are drawn, and stay quiet.'})],
          next:busy?'Drawing…':'Draw my home',act:()=>attempt(async()=>{await command('drawHome',{rooms:rows.map(({name,type,size,shape,speakers,sonos})=>({name:name.trim(),type,size,shape,speakers,...(sonos?{sonos}:{})}))});await loadHome();redraw=false;rows=null;step++;})};
      },
      music(s){
        const tools=s.tools||{},n=s.libraryCount||0;
        return {title:'Add your music',copy:'Play Room looks in your Music folder. Files stay on this Mac.',
          body:[el('p',{className:'setup-count',textContent:s.scanning?'Looking for music…':n?`${n} music file${n===1?'':'s'} found`:'No music here yet. Add a folder, or use Spotify next.'}),
            button('+ Add a music folder',()=>document.querySelector('#addFolder').click()),
            !tools.ffmpeg&&need('Playing files needs FFmpeg. In Terminal:','brew install ffmpeg'),!tools.ytdlp&&need('Optional, for saving music from links:','brew install yt-dlp')],next:'Continue'};
      },
      spotify(s){
        const sp=s.spotify||{};
        return {title:sp.connected?'Spotify is connected':'Connect Spotify',copy:sp.connected?'Search it, and play your playlists, on the Music tab.':'Optional. Search Spotify and play it in your rooms. Needs Spotify Premium.',
          body:sp.connected?[]:[SpotifyPanel(s,{command,external})],next:sp.connected?'Continue':'Not now',quiet:!sp.connected};
      },
      ready(s){
        const pair=(s.rooms||[]).some(r=>r.pair);
        return {title:'Your home is ready',copy:'Click a room to play there. Drag the map to look around.',body:[pair&&el('p',{className:'subtle',textContent:'Is a stereo pair the wrong way round? Swap it under Settings.'}),el('p',{className:'subtle',textContent:'You can run this again from Settings.'})],next:'Open Play Room',act:leave};
      }
    };
    const need=(text,cmd)=>el('div',{className:'setup-need'},el('span',{textContent:text}),el('code',{textContent:cmd}));

    function update(){
      const s=getState();
      if(!active){if(s.setup==='new'&&!offered){offered=true;open()}return}
      const id=STEPS[step][0],now=JSON.stringify([step,busy,problem,redraw,s.discovery,s.scanning,s.libraryCount,s.tools,s.spotify,(s.rooms||[]).map(r=>[r.id,r.name,!!r.pair]),getPlan()?.name,!!getPlan()?.automatic]);
      if(now===signature)return;
      // Do not rebuild a form under someone's fingers.
      if(id==='home'&&signature&&root.contains(document.activeElement)&&/INPUT|SELECT/.test(document.activeElement.tagName))return;
      signature=now;const focused=document.activeElement?.dataset?.key,view=views[id](s);
      const next=button(view.next,view.act||(()=>go(step+1)),view.quiet?'secondary':'primary');next.dataset.key='next';next.disabled=busy;
      const back=button('Back',()=>go(step-1),'text-button');back.dataset.key='back';back.hidden=step===0;
      const skip=button('Skip this step',()=>go(step+1),'text-button');skip.dataset.key='skip';skip.hidden=id!=='home';
      const out=button('Skip setup',leave,'text-button');out.dataset.key='out';out.hidden=id==='ready';
      root.replaceChildren(el('div',{className:'setup-card'},
        el('div',{className:'setup-top'},el('ol',{className:'setup-steps','aria-label':`Step ${step+1} of ${STEPS.length}`},...STEPS.map(([,name],i)=>el('li',{className:i===step?'on':i<step?'past':'',textContent:name,'aria-current':i===step?'step':'false'}))),out),
        el('h1',{textContent:view.title,tabIndex:-1}),el('p',{className:'subtle',textContent:view.copy}),el('div',{className:'setup-body'},...view.body.filter(Boolean)),
        problem&&el('p',{className:'setup-problem',role:'alert',textContent:problem}),el('div',{className:'setup-foot'},back,skip,next)));
      if(focused)root.querySelector(`[data-key="${focused}"]`)?.focus();
    }
    function open(){opener=document.activeElement;active=true;step=0;rows=null;redraw=false;problem='';signature='';root.hidden=false;document.body.classList.add('setting-up');update();root.querySelector('h1')?.focus()}
    // Space, arrows and digits belong to the form here, not to the music. Tab stays inside.
    document.addEventListener('keydown',e=>{
      if(!active)return;e.stopImmediatePropagation();
      if(e.key!=='Tab')return;
      const all=[...root.querySelectorAll('button,input,select')].filter(b=>!b.disabled&&b.getClientRects().length),first=all[0],last=all.at(-1);
      if(e.shiftKey&&(document.activeElement===first||!all.includes(document.activeElement))){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}
    },true);
    return {open,update,get active(){return active}};
  }

  // Connecting Spotify, shared by setup and the Music tab: install, connect, approve in the browser.
  let asked=false,openedUrl='';
  function SpotifyPanel(s,{command,external}){
    const sp=s.spotify||{},box=el('div',{className:'spotify-setup'});
    if(sp.waiting&&asked&&sp.url&&sp.url!==openedUrl){openedUrl=sp.url;external(sp.url)}
    const start=()=>{asked=true;openedUrl='';command('spotifyLogin').catch(()=>{asked=false})};
    if(!sp.installed)box.append(el('p',{textContent:'Spotify plays through go-librespot, a small open source client. In Terminal:'}),el('code',{textContent:'brew install go-librespot'}),el('p',{className:'footnote',textContent:'This page notices when it is installed.'}));
    else if(sp.waiting)box.append(el('p',{textContent:sp.url?'Approve Play Room in your browser. This page updates by itself.':'Getting your sign-in page…'}),
      el('div',{className:'setup-actions'},sp.url&&button('Open the page again',()=>{asked=true;openedUrl=sp.url;external(sp.url)}),button('Cancel',()=>{asked=false;command('spotifyDisconnect',{quiet:true}).catch(()=>{})},'text-button')));
    else box.append(el('p',{textContent:'One approval in your browser. No password is typed here.'}),button('Connect Spotify',start,'primary'));
    if(sp.error)box.append(el('p',{className:'setup-problem',textContent:sp.error}));
    box.append(el('p',{className:'footnote',textContent:'go-librespot is not made or approved by Spotify, whose terms do not allow unofficial clients. It can stop working, and Spotify could limit an account that uses it.'}));
    return box;
  }
  return {create,SpotifyPanel,TYPES,SIZES,SHAPES};
})();

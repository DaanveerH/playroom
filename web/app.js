'use strict';
// Ties the page together: draw everything from the latest state, keyboard, and starting up.
// Load order: core, player, rooms, sound, music, link, viz, trackid, settings, app. They share one scope; there is no build step.

function renderConnection(){
  const connected=!!state.connected,onMac=(state.rooms||[]).some(r=>r.local),blocked=connected&&onMac&&['blocked','offline'].includes(state.discovery);
  $('#connection').classList.toggle('online',connected);
  $('#connection span').textContent=finding?'Finding…':connected?onMac?'This Mac':'Connected':'Not connected';
  $('#connectionHelp').hidden=connected&&!finding&&!blocked;
  $('#connectionTitle').textContent=finding?'Finding nearby Sonos…':blocked?'Playing through this Mac':'Let’s connect';
  $('#connectionCopy').textContent=finding?'Checking the speakers on this Wi-Fi.'
    :blocked?(state.discovery==='blocked'?'To reach your Sonos, turn on Local Network for Play Room in System Settings › Privacy & Security.':'This Mac is not on a network. Join your Wi-Fi to reach your Sonos.')
    :findingError||'Join the same Wi-Fi as your Sonos. We’ll connect automatically.';
  $('#findSpeakers').disabled=finding;$('#findSpeakers').textContent=finding?'Finding speakers…':'Find speakers';
  $('#statusLine').textContent=state.busy||(connected?'Ready':'Looking for your Sonos');
}
function renderPreparation(){
  const prep=state.preparation||{};
  $('#preparation').hidden=!prep.active&&!prep.error;
  $('#preparationTitle').textContent=prep.error?'Playback needs attention':'Preparing '+(prep.title||'audio');
  $('#preparationProgress').hidden=!prep.active;$('#preparationProgress').value=prep.progress||0;
  $('#preparationCopy').textContent=prep.error||(prep.progress>=100?'Starting your speakers…':`${prep.progress||0}% · The first play can take a few minutes. Next time will be faster.`);
}
function renderPlayer(){
  const connected=!!state.connected,preparing=!!state.preparation?.active,playing=connected&&!!state.playing,something=connected&&!!(state.currentId||state.source);
  const here=(state.rooms||[]).filter(r=>playingRooms().includes(r.id)).map(r=>r.name),title=connected&&state.title||'A little music?',by=connected?[state.artist,state.album].filter(Boolean).join(' · '):'';
  $('#playState').textContent=!something&&!playing?'READY WHEN YOU ARE':playing?'NOW PLAYING':'PAUSED';
  $('#title').textContent=title;$('#miniTitle').textContent=something?title:'Nothing playing';
  $('#artistLine').textContent=by;$('#artistLine').hidden=!by;
  $('#whereLine').textContent=connected&&here.length?'in '+here.join(' + '):'';
  $('#roomName').textContent=roomTarget?'Moving the music…':connected?here.join(' + ')||'Choose a room':'Not connected';
  $('#groupLabel').textContent=!connected?'Connect on this Wi-Fi to choose rooms.':roomTarget?'Moving the music…':'Tap a room or a speaker to play there. The music moves with you.';
  renderCover(connected?state.cover||'':'');
  for(const id of ['play','miniPlay']){const b=$('#'+id),want=playing?'pause':'play';if(b.dataset.icon!==want){b.dataset.icon=want;b.innerHTML=icon(want)}b.setAttribute('aria-label',playing?'Pause':'Play');b.disabled=!connected}
  const quiet=state.muted?'mute':'volume';if($('#mute').dataset.icon!==quiet){$('#mute').dataset.icon=quiet;$('#mute').innerHTML=icon(quiet)}$('#mute').setAttribute('aria-label',state.muted?'Unmute':'Mute');
  if(!editing.has($('#volume')))$('#volumeValue').textContent=connected?state.volume:'—';
  setSlider($('#volume'),state.volume||0);$('#volume').disabled=!connected;
  setSlider($('#seek'),state.position||0,state.duration||1);$('#seek').disabled=!connected||!state.duration;
  if(!editing.has($('#seek')))$('#elapsed').textContent=clock(state.position);$('#duration').textContent=clock(state.duration);
  for(const id of ['previous','next','back','forward','jumpGo'])$('#'+id).disabled=!connected||(['previous','next'].includes(id)&&preparing);
  $('#bookmark').disabled=!connected||!state.currentId;$('#videoOffset').disabled=!connected;
  $('#openVideo').hidden=!state.hasVideo;$('#openVideo').disabled=!connected||preparing;
  if(document.activeElement!==$('#videoOffset'))$('#videoOffset').value=state.videoOffset||0;
}
function render(){
  setup.update();
  renderConnection();renderPreparation();renderPlayer();renderMoments();renderVideo();
  renderHome();renderSound();
  renderSource();renderRows();renderCarols();renderQueue();renderLink();renderDownload();
  Settings.render();Viz.update();TrackID.update();if(typeof Visual!=='undefined')Visual.update();
  if(Season.on&&!garlandRaf)garland(performance.now());   // it stops itself while hidden
}

$('#openMix').onclick=()=>{
  if(arranger.active && arranger.dirty){notice('Save or cancel your map changes first.');return}
  location.assign('/mix.html');
};

// ---- keyboard
document.addEventListener('keydown',e=>{
  const typing=/INPUT|TEXTAREA|SELECT/.test(e.target.tagName),body=document.body.classList;
  if((e.metaKey||e.ctrlKey)&&e.key===','){e.preventDefault();window.openSettings();return}
  if(e.key==='Escape'){
    if(TrackID.visible()){e.preventDefault();TrackID.close();return}
    if(typing){e.target.blur();return}
    if(body.contains('ambient'))ambient(false);else if(body.contains('video-mode'))native({action:'hideVideo'});else if(Settings.isOpen)Settings.close();else return;
    e.preventDefault();return;
  }
  if(typing&&e.target.type!=='checkbox'||e.metaKey||e.ctrlKey||e.altKey||!state.connected)return;
  if(e.key.toLowerCase()==='i'&&$('#playing').classList.contains('active')&&!$('#openTrackId').hidden){if(!e.repeat)$('#openTrackId').click();e.preventDefault();return}
  if(e.key===' '&&e.target.closest('button,summary,a,input'))return;   // Space presses what has the focus
  const steady={ArrowUp:()=>nudgeVolume(2),ArrowDown:()=>nudgeVolume(-2)};   // these may repeat while held
  const once={' ':()=>$('#play').click(),ArrowLeft:()=>$('#back').click(),ArrowRight:()=>$('#forward').click(),v:()=>{if(state.hasVideo)$('#openVideo').click()},
    '1':()=>tab('playing'),'2':()=>tab('music'),'3':()=>tab('speakers'),'4':()=>tab('visual'),f:()=>{const on=!body.contains('ambient');if(on)tab('visual');ambient(on)}};
  const work=steady[e.key]||once[e.key];if(!work)return;
  e.preventDefault();if(!e.repeat||steady[e.key])work();
});

// ---- start
dress();
{ // ?tab=rooms opens that tab, ?tab=settings&section=archive that section
  const ask=new URLSearchParams(location.search),names={listen:'playing',music:'music',rooms:'speakers',sound:'speakers',visual:'visual'},want=ask.get('tab');
  const start=Prefs.start==='sound'?'speakers':Prefs.start;
  if(want==='settings')Settings.open(ask.get('section'));else tab(names[want]||(Object.values(names).includes(start)?start:'playing'));
}
let ticks=0;setInterval(()=>{if(!document.hidden||++ticks%5===0)refresh()},1800);refresh();   // slower while nobody is looking

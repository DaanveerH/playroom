'use strict';
// What the automix view may truthfully say. Everything here comes from the
// current plan, the audio clock and what the listener is doing: no timers and
// no random motion. mixpanel.js draws it; mixrig.js stays the illustrative 3D view.
const MixView=(()=>{
  const clamp01=v=>Math.min(1,Math.max(0,v));
  const PROVENANCE=[
    {id:'live',name:'Live',detail:'Position from the audio clock, play and pause, which decks are sounding, volume and mute.'},
    {id:'planned',name:'Planned',detail:'Crossfader, channel gain, bass handoff, tempo match and bar position from the current mix plan.'},
    {id:'estimated',name:'Estimated',detail:'Level meters estimate each source peak envelope times its planned gain. They are not measured output.'},
    {id:'illustrative',name:'Illustrative',detail:'3D lighting, shadows, Follow camera moves and beat-synced pad flashes. They never change the sound.'}
  ];
  const MANUAL={cross:'Crossfader',jogA:'Deck A jog',jogB:'Deck B jog',seek:'Position'};
  const OVER={gain:'gain',cut:'bass',mid:'mid',high:'high',tempo:'tempo'};
  const PACE={normal:33,still:400};   // ms between redraws; still follows prefers-reduced-motion
  function cadence(reducedMotion){return reducedMotion?{interval:PACE.still,glow:false,follow:false}:{interval:PACE.normal,glow:true,follow:true};}
  function status(frame,plan,state){
    if(!plan)return state&&state.loading?'Preparing the decks…':'Open Music to choose two recordings.';
    if(frame.t>=plan.duration-.01)return 'Set complete';
    if(!frame.transition)return 'Final track';
    if(frame.blending){
      const decks=frame.index%2?'B → A':'A → B';
      if(frame.bass>.08&&frame.bass<.92)return decks+'  ·  Bass swap';
      const left=Math.max(1,Math.ceil((frame.transition.end-frame.t)/plan.bar));
      return decks+'  ·  '+left+(left===1?' bar left':' bars left');
    }
    const bars=Math.max(1,Math.ceil((frame.transition.start-frame.t)/plan.bar));
    return frame.transition.bars+'-bar blend in '+bars+' bar'+(bars===1?'':'s');
  }
  function transitionOf(frame,plan){
    const t=frame&&frame.transition;if(!t||!plan)return null;
    const out=plan.items[t.index],inc=plan.items[t.index+1];
    if(!out||!inc)return null;
    return {index:t.index,bars:t.bars,start:t.start,end:t.end,outgoing:out,incoming:inc,
      from:out.channel?'B':'A',to:inc.channel?'B':'A'};
  }
  // Which pad matches the bar that is sounding. Pads map to floor(k*bars/8).
  function padAt(item,t,plan){
    if(!item||!plan||t<item.start||t>=item.end)return -1;
    const bars=Math.max(1,Math.round((item.end-item.start)/plan.bar)),bar=Math.floor((t-item.start)/plan.bar);
    let found=-1,best=-1;
    for(let k=0;k<8;k++){
      const target=Math.floor(k*bars/8);
      if(target<=bar&&target>=best){best=target;found=k}
    }
    return found;
  }
  function deckView(letter,d,frame,playing,plan){
    const item=d&&d.item,track=d&&(d.track||(item&&item.track));
    const t=Number.isFinite(frame.t)?frame.t:0;
    const live=!!item&&item.start<=t&&item.end>t;
    const duration=track&&track.duration||0;
    const start=item?item.start:0,end=item?item.end:0;
    const sec=d?d.sec:0;
    return {letter,title:track&&track.title||('Deck '+letter),live,
      state:!item?'Idle':live?(playing?'On air':'Paused'):(t<start?'Next':'Idle'),
      gain:live&&d?d.gain:0,cut:live&&d?d.cut:0,pitch:d?d.pitch:0,meter:live&&d?d.meter:0,
      sec:sec,sourceTime:sec+(track&&track.start||0),duration,
      start,end,bars:item?item.bars:0,rate:d&&Number.isFinite(d.rate)?d.rate:(item?item.rate:1),
      bpm:track&&track.bpm||0,confidence:track&&Number.isFinite(track.confidence)?track.confidence:1,
      progress:end>start?clamp01((t-start)/(end-start)):0,
      mid:d&&Number.isFinite(d.mid)?d.mid:0,high:d&&Number.isFinite(d.high)?d.high:0,
      tempoTrim:d&&Number.isFinite(d.tempoTrim)?d.tempoTrim:1,
      pad:padAt(item,t,plan)};
  }
  function create(){
    let prev=null,lastKey='',manualCount=0;
    function update(frame,plan,state){
      state=state||{};
      const now=Number.isFinite(state.now)?state.now:0;
      const loading=!!state.loading;
      const playing=!!state.playing&&!loading;
      const manual=state.manual||null;
      const info=transitionOf(frame,plan);
      const blending=!!(frame&&frame.blending&&frame.transition&&plan);
      const dt=prev&&now>prev.now?Math.min(.5,now-prev.now):0;
      const movingNow=playing&&!manual&&prev&&prev.playing&&!prev.manual&&dt>0;
      const delta=movingNow?{
        cross:(frame.cross-prev.cross)/dt,
        a:(frame.left.gain-prev.a)/dt,
        b:(frame.right.gain-prev.b)/dt,
        bass:(frame.bass-prev.bass)/dt
      }:{cross:0,a:0,b:0,bass:0};
      const moving={cross:movingNow&&Math.abs(delta.cross)>.015,a:movingNow&&Math.abs(delta.a)>.015,
        b:movingNow&&Math.abs(delta.b)>.015,bass:movingNow&&Math.abs(delta.bass)>.03};
      const strength=(rate,ref)=>clamp01(Math.abs(rate)/ref);
      const controls=[];let mode='idle',label='',detail='';
      const over=state.overrides||null,overControls=[];
      if(over)for(const letter of ['A','B']){
        const o=over[letter]||{},d=letter==='A'?frame.left:frame.right;
        if(o.gain!==null&&o.gain!==undefined)overControls.push({key:'gain'+letter,channel:letter,control:'gain',label:'Fader '+letter,value:d?d.gain:o.gain,strength:1,moving:true,manual:true});
        if(o.cut!==null&&o.cut!==undefined)overControls.push({key:'cut'+letter,channel:letter,control:'cut',label:'Bass '+letter,value:d?d.cut:o.cut,strength:1,moving:true,manual:true});
        if(o.mid!==null&&o.mid!==undefined)overControls.push({key:'mid'+letter,channel:letter,control:'mid',label:'Mid '+letter,value:d?d.mid:o.mid,strength:1,moving:true,manual:true});
        if(o.high!==null&&o.high!==undefined)overControls.push({key:'high'+letter,channel:letter,control:'high',label:'High '+letter,value:d?d.high:o.high,strength:1,moving:true,manual:true});
        if(o.tempo!==null&&o.tempo!==undefined)overControls.push({key:'tempo'+letter,channel:letter,control:'tempo',label:'Tempo '+letter,value:o.tempo,strength:1,moving:true,manual:true});
      }
      const scrub=manual&&MANUAL[manual]?{key:manual,label:MANUAL[manual],value:manual==='cross'?frame.cross:manual==='seek'?frame.t:manual==='jogA'?frame.left.sec:frame.right.sec,strength:1,moving:true,manual:true}:null;
      if(overControls.length||scrub){
        mode='manual';
        if(scrub)controls.push(scrub);
        for(const c of overControls)controls.push(c);
        label='Manual · '+[...overControls.map(c=>c.label),...(scrub?[scrub.label]:[])].join(' · ');
      } else if(blending&&info){
        mode='automix';
        const auto=[
          {key:'cross',label:'Crossfader',value:frame.cross,strength:strength(delta.cross,.06),moving:moving.cross},
          {key:'channelA',label:'Channel fader A',value:frame.left.gain,strength:strength(delta.a,.05),moving:moving.a},
          {key:'channelB',label:'Channel fader B',value:frame.right.gain,strength:strength(delta.b,.05),moving:moving.b}
        ];
        if(frame.bass>.02&&frame.bass<.98)auto.push({key:'bass',label:'Bass handoff '+info.from+' → '+info.to,
          value:frame.bass,strength:strength(delta.bass,.2),moving:moving.bass});
        for(const c of auto)controls.push({...c,automated:true});
        const active=auto.filter(c=>c.moving).map(c=>c.key==='cross'?'Crossfader':c.key==='bass'?'Bass → '+info.to:c.key==='channelA'?'Fader A':'Fader B');
        label=playing?(active.length?'Automating · '+active.join(' · '):'Automating · Blend '+info.from+' → '+info.to):'Paused · Blend '+info.from+' → '+info.to;
        detail=info.bars+' bars · '+info.from+' → '+info.to;
      } else {
        mode=playing?'playing':'paused';
        label=loading?'Preparing the decks…':!plan?'No mix loaded':status(frame,plan,state);
        detail=plan&&plan.style?plan.style.name:'';
      }
      const announcements=[];
      const say=(key,text)=>{if(key!==lastKey){lastKey=key;announcements.push(text)}};
      const planKey=plan?plan.items.map(x=>x.key||(x.track&&(x.track.key||x.track.id))||'').join(',')+'|'+plan.items.length:'none';
      if(loading)say('loading','Preparing the decks…');
      else if(!plan)say('noplan','Open Music to choose two recordings.');
      else if(prev&&prev.planKey!==planKey)say('plan-'+planKey,`Mix ready · ${plan.items.length} tracks`);
      if(plan&&!loading&&prev){
        const samePlan=prev.planKey===planKey;
        const manualChanged=!!(manual&&prev.manual!==manual)||!!(!manual&&prev.manual);
        if(prev.playing!==playing&&!manualChanged)say('play-'+playing,playing?'Playing':'Paused');
        if(manual&&prev.manual!==manual){manualCount++;say('manual-'+manualCount,'Manual · '+MANUAL[manual])}
        else if(!manual&&prev.manual){manualCount++;say('manual-end-'+manualCount,playing?'Automix resumed':'Paused')}
        if(samePlan){
          if(info&&blending){
            if(prev.infoIndex!==info.index||!prev.blending)
              say('blend-'+info.index,`Blending ${info.outgoing.track.title} into ${info.incoming.track.title}, ${info.bars} bars`);
            if(frame.bass>=.5&&prev.bass<.5)say('bass-'+info.index,`Bass on ${info.incoming.track.title}`);
          }
          if(prev.blending&&!blending&&prev.infoIndex!=null&&plan.items[prev.infoIndex+1]
              &&frame.t>=plan.items[prev.infoIndex].end-.05&&frame.t-prev.t<1)
            say('blendend-'+prev.infoIndex,`Blend complete · ${plan.items[prev.infoIndex+1].track.title}`);
          if(frame.t>=plan.duration-.01&&prev.t<plan.duration-.01)say('complete','Set complete');
        }
        if(state.styleId&&prev.styleId&&state.styleId!==prev.styleId)say('style-'+state.styleId,'Style · '+(state.styleName||state.styleId));
        if(over){
          const prevOver=prev.overrides||{A:{},B:{}};
          for(const letter of ['A','B']){
            const was=prevOver[letter]||{},now=over[letter]||{};
            const names=['gain','cut','mid','high','tempo'];
            const wasOn=names.filter(c=>was[c]!=null),nowOn=names.filter(c=>now[c]!=null);
            if(wasOn.length&&nowOn.length===0&&wasOn.length>1)say('over-'+letter+'-all-off','Deck '+letter+' · back on automix');
            else{
              for(const c of names){
                if(was[c]==null&&now[c]!=null)say('over-'+letter+'-'+c+'-on','Deck '+letter+' '+OVER[c]+' · manual');
                else if(was[c]!=null&&now[c]==null)say('over-'+letter+'-'+c+'-off','Deck '+letter+' '+OVER[c]+' · automix');
              }
            }
          }
        }
      }
      const announcement=announcements.join(' · ');
      const model={
        t:Number.isFinite(frame.t)?frame.t:0,duration:plan?plan.duration:0,ready:!!plan&&!loading,
        playing,loading,manual,status:status(frame,plan,state),mode,label,detail,controls,
        blending,bass:frame.bass||0,cross:frame.cross||0,bar:frame.bar||1,bpm:frame.bpm||0,master:frame.master||0,
        info:info?{index:info.index,from:info.from,to:info.to,bars:info.bars,start:info.start,end:info.end,
          outgoing:info.outgoing.track.title,incoming:info.incoming.track.title}:null,
        left:deckView('A',frame.left,frame,playing,plan),right:deckView('B',frame.right,frame,playing,plan),
        transitions:plan?plan.transitions.length:0,items:plan?plan.items.length:0,
        styleName:plan&&plan.style?plan.style.name:(state.styleName||''),
        overrides:over?{A:{...over.A},B:{...over.B}}:null,
        announcement,reducedMotion:!!state.reducedMotion,sources:PROVENANCE
      };
      prev={now,playing,cross:frame.cross||0,a:frame.left.gain||0,b:frame.right.gain||0,bass:frame.bass||0,
        t:model.t,infoIndex:info?info.index:null,blending,manual,styleId:state.styleId||'',planKey,
        overrides:over?{A:{...over.A},B:{...over.B}}:null};
      return model;
    }
    return {update};
  }
  const MP=typeof MixPlan!=='undefined'?MixPlan:(typeof require==='function'?require('./mixplan.js'):null);
  function padTarget(item,k,plan){return item.start+Math.floor(k*Math.max(1,Math.round((item.end-item.start)/plan.bar))/8)*plan.bar;}
  // What a deck control asks the real transport to do. These are the same moves
  // the 3D surface sends, so keyboard, touch and pointer stay in step.
  function deckIntent(kind,i,value,frame,plan){
    if(!plan||!frame)return null;
    const d=i?frame.right:frame.left,item=d&&d.item;
    if(!item)return null;
    const t=Number.isFinite(frame.t)?frame.t:0;
    if(kind==='play')return t>=item.start&&t<item.end?{action:'toggle'}:{action:'move',t:item.start,running:true};
    if(kind==='cue')return {action:'move',t:item.start,running:false};
    if(kind==='pad')return {action:'move',t:padTarget(item,value,plan),running:true};
    if(kind==='jog')return {action:'scrub',t:item.start+clamp01(value)*(item.end-item.start)};
    return null;
  }
  function crossIntent(value,frame,plan){
    if(!plan||!frame||!MP)return null;
    const tr=frame.transition||plan.transitions[plan.transitions.length-1];
    return tr?{action:'scrub',t:MP.timeForCross(plan,tr,clamp01(value))}:null;
  }
  return {create,status,transitionOf,padAt,padTarget,deckIntent,crossIntent,cadence,PROVENANCE,MANUAL,PACE};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=MixView;

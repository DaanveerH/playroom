'use strict';
// The automix panel and its deck controls. Numbers come from MixView and the
// shared plan; every operable control sends a real transport or mixer move to
// mix.js. Gain, bass cut and tempo override the engine per deck and stay
// manual until Resume automix; read-only values are labelled auto or manual.
const MixPanel=(()=>{
  const $=s=>document.querySelector(s);
  const fmtTime=n=>{n=Math.max(0,Math.floor(n||0));return Math.floor(n/60)+':'+(n%60+'').padStart(2,'0')};
  const pct=v=>Math.round(Math.min(1,Math.max(0,v||0))*100)+'%';
  const signed=v=>(v>=0?'+':'')+v.toFixed(1)+'%';
  let actions={},tracker=null,currentPlan=null,lastKey='',held=new Set(),bigCanvas=null,stripCanvas=null;
  const out={};
  function text(node,value){const next=String(value);if(node&&node.textContent!==next)node.textContent=next}
  function mk(tag,props={},...children){
    const e=document.createElement(tag);
    for(const [k,v] of Object.entries(props)){if(k==='text')e.textContent=v;else if(k==='className')e.className=v;else e.setAttribute(k,v)}
    e.append(...children.filter(c=>c!=null));
    return e;
  }
  function buildReadout(letter){
    const readout=(name,cls,barId,valId,val,tagId)=>mk('span',{className:'readout'+(cls?' '+cls:'')},
      mk('span',{className:'readoutName',text:name}),mk('span',{className:'bar'+(cls?' '+cls:'')},mk('i',{id:barId})),
      mk('output',{id:valId,text:val}),tagId?mk('em',{className:'autoTag',id:tagId,text:'auto'}):null);
    return mk('div',{className:'deckReadout','data-deck':letter,role:'group','aria-label':'Deck '+letter+' status'},
      mk('span',{className:'deckLetter',text:letter}),
      mk('strong',{className:'deckTitle',id:'automixTitle'+letter,text:'Deck '+letter}),
      mk('span',{className:'deckState',id:'automixState'+letter,text:'Idle'}),
      mk('span',{className:'deckTime',id:'automixTime'+letter,text:'0:00'}),
      readout('Gain','','gainBar'+letter,'gainVal'+letter,'0%','gainTag'+letter),
      readout('Bass','bass','bassBar'+letter,'bassVal'+letter,'open','bassTag'+letter),
      readout('Mid','bass','midBar'+letter,'midVal'+letter,'open','midTag'+letter),
      readout('High','bass','highBar'+letter,'highVal'+letter,'open','highTag'+letter),
      mk('span',{className:'readout'},mk('span',{className:'readoutName',text:'Tempo'}),mk('output',{id:'tempoVal'+letter,text:'0.0%'}),mk('em',{className:'autoTag',id:'tempoTag'+letter,text:'auto'})),
      readout('Level (est.)','meter','meterBar'+letter,'meterVal'+letter,'0%',null));
  }
  function buildDeckControls(letter,index){
    const box=document.createElement('div');
    box.className='deckControl';box.dataset.deck=letter;box.setAttribute('role','group');box.setAttribute('aria-label','Deck '+letter+' controls');
    const main=document.createElement('div');main.className='deckControlMain';
    const tag=document.createElement('span');tag.className='deckLetter';tag.textContent=letter;
    const play=document.createElement('button');play.type='button';play.id='deckPlay'+letter;play.className='deckBtn';play.textContent='Play';
    play.setAttribute('aria-label','Deck '+letter+': Play');
    const cue=document.createElement('button');cue.type='button';cue.id='deckCue'+letter;cue.className='deckBtn';cue.textContent='Cue';
    cue.setAttribute('aria-label','Deck '+letter+': Return to cue');
    const jogWrap=document.createElement('label');jogWrap.className='jog';
    const jogName=document.createElement('span');jogName.textContent='Jog';
    const jog=document.createElement('input');jog.type='range';jog.id='jog'+letter;jog.min='0';jog.max='1';jog.step='0.002';jog.value='0';
    jog.setAttribute('aria-label','Deck '+letter+' jog');
    jogWrap.append(jogName,jog);
    const pads=document.createElement('div');pads.className='pads';pads.setAttribute('role','group');pads.setAttribute('aria-label','Deck '+letter+' pads');
    const padButtons=[];
    for(let k=0;k<8;k++){
      const b=document.createElement('button');b.type='button';b.id='pad'+letter+k;b.className='pad';b.dataset.deck=letter;b.dataset.pad=String(k);b.textContent=String(k+1);
      b.setAttribute('aria-label','Deck '+letter+' pad '+(k+1));pads.append(b);padButtons.push(b);
    }
    main.append(tag,play,cue,jogWrap,pads);
    // Manual overrides: real engine controls, latched until Resume automix.
    const manualRow=document.createElement('div');manualRow.className='manualRow';manualRow.setAttribute('role','group');manualRow.setAttribute('aria-label','Deck '+letter+' manual controls');
    const control=(name,id,ctl,min,max,step,label)=>{
      const wrap=document.createElement('label');wrap.className='manualCtl';
      const range=document.createElement('input');range.type='range';range.id=id+letter;range.min=String(min);range.max=String(max);range.step=String(step);
      range.setAttribute('aria-label','Deck '+letter+' '+label);
      wrap.append(mk('span',{className:'manualName',text:name}),range);
      out[id+letter]=range;
      range.addEventListener('input',()=>{if(actions.control)actions.control(index,ctl,Number(range.value))});
      return wrap;
    };
    const resume=document.createElement('button');resume.type='button';resume.id='resume'+letter;resume.className='resumeBtn';resume.textContent='Resume automix';
    resume.setAttribute('aria-label','Deck '+letter+': return gain, bass, mid, high and tempo to automix');
    out['resume'+letter]=resume;
    resume.addEventListener('click',()=>{if(actions.control)actions.control(index,null)});
    manualRow.append(control('Gain','ctrlGain','gain',0,1,.01,'channel fader'),control('Bass','ctrlCut','cut',0,1,.01,'bass cut'),control('Mid','ctrlMid','mid',0,1,.01,'mid cut'),control('High','ctrlHigh','high',0,1,.01,'high cut'),control('Tempo','ctrlTempo','tempo',.92,1.08,.005,'tempo trim'),resume);
    box.append(main,manualRow);
    out['play'+letter]=play;out['cue'+letter]=cue;out['jog'+letter]=jog;out['pads'+letter]=padButtons;
    play.addEventListener('click',()=>actions.deck&&actions.deck('play',index));
    cue.addEventListener('click',()=>actions.deck&&actions.deck('cue',index));
    for(const b of padButtons)b.addEventListener('click',()=>actions.deck&&actions.deck('pad',index,Number(b.dataset.pad)));
    wireRange(jog,'jog'+letter,(value,phase)=>{if(actions.deck)actions.deck('jog',index,value,phase)});
    return box;
  }
  function buildCross(){
    const box=document.createElement('div');
    box.className='crossControl';box.setAttribute('role','group');box.setAttribute('aria-label','Crossfader');
    const a=document.createElement('span');a.className='crossEnd';a.textContent='A';
    const range=document.createElement('input');range.type='range';range.id='crossfader';range.min='0';range.max='1';range.step='0.01';range.value='0.5';
    range.setAttribute('aria-label','Crossfader, A to B');
    const b=document.createElement('span');b.className='crossEnd';b.textContent='B';
    box.append(a,range,b);out.cross=range;
    wireRange(range,'cross',(value,phase)=>{if(actions.cross)actions.cross(value,phase)});
    return box;
  }
  function wireRange(range,key,send){
    range.addEventListener('pointerdown',()=>held.add(key));
    range.addEventListener('input',()=>{held.add(key);send(Number(range.value),'move')});
    range.addEventListener('change',()=>{held.delete(key);send(Number(range.value),'end')});
    range.addEventListener('pointercancel',()=>{if(held.delete(key))send(Number(range.value),'end')});
    range.addEventListener('blur',()=>{if(held.delete(key))send(Number(range.value),'end')});
  }
  function init(options={}){
    actions=options.actions||{};
    tracker=MixView.create();
    stripCanvas=$('#automixStrip');bigCanvas=$('#automixStageCanvas');
    const readout=$('#automixReadout');if(readout&&!readout.childElementCount){readout.append(buildReadout('A'),buildReadout('B'))}
    const controls=$('#deckControls');
    if(controls&&!controls.childElementCount){
      const decks=document.createElement('div');decks.className='deckControlRow';
      decks.append(buildDeckControls('A',0),buildDeckControls('B',1));
      controls.append(decks,buildCross());
    }
    const sources=$('#automixSources');
    if(sources&&!sources.childElementCount){
      for(const s of MixView.PROVENANCE){
        const p=document.createElement('p');const b=document.createElement('b');b.textContent=s.name+'. ';p.append(b,document.createTextNode(s.detail));sources.append(p);
      }
    }
    for(const id of ['automixTitleA','automixTitleB','automixStateA','automixStateB','automixTimeA','automixTimeB',
      'gainBarA','gainBarB','gainValA','gainValB','bassBarA','bassBarB','bassValA','bassValB',
      'midBarA','midBarB','midValA','midValB','highBarA','highBarB','highValA','highValB',
      'tempoValA','tempoValB','meterBarA','meterBarB','meterValA','meterValB',
      'gainTagA','gainTagB','bassTagA','bassTagB','midTagA','midTagB','highTagA','highTagB','tempoTagA','tempoTagB','automixMode','automixStatus','automixFocus','automixDetail'])
      out[id]=$('#'+id);
    out.live=$('#automixLive');
    return out;
  }
  function bassTextOf(cut){return cut<.01?'open':cut>.99?'−24 dB':'−'+Math.round(cut*24)+' dB'}
  function tag(node,manual){if(!node)return;text(node,manual?'manual':'auto');node.className=manual?'autoTag manual':'autoTag'}
  function setDeck(letter,deck,model){
    const title=out['automixTitle'+letter],state=out['automixState'+letter],time=out['automixTime'+letter];
    text(title,deck.title);if(title&&title.title!==deck.title)title.title=deck.title;
    text(state,deck.state);
    text(time,fmtTime(deck.sourceTime)+(deck.duration?' / '+fmtTime(deck.duration):''));
    const over=(model.overrides&&model.overrides[letter])||{gain:null,cut:null,mid:null,high:null,tempo:null};
    const gain=out['gainVal'+letter],bass=out['bassVal'+letter],tempo=out['tempoVal'+letter],meter=out['meterVal'+letter];
    text(gain,pct(deck.gain));if(out['gainBar'+letter])out['gainBar'+letter].style.width=pct(deck.gain);
    const bassText=!deck.live?'—':bassTextOf(deck.cut);
    text(bass,bassText);if(out['bassBar'+letter])out['bassBar'+letter].style.width=pct(1-deck.cut);
    const mid=out['midVal'+letter],high=out['highVal'+letter];
    text(mid,bassTextOf(deck.mid||0));if(out['midBar'+letter])out['midBar'+letter].style.width=pct(1-(deck.mid||0));
    text(high,bassTextOf(deck.high||0));if(out['highBar'+letter])out['highBar'+letter].style.width=pct(1-(deck.high||0));
    text(tempo,signed((deck.rate-1)*100));if(tempo)tempo.title='Plays at '+(model.bpm?model.bpm.toFixed(1):'—')+' BPM, source '+deck.bpm.toFixed(1)+' BPM';
    text(meter,pct(deck.meter));if(out['meterBar'+letter])out['meterBar'+letter].style.width=pct(deck.meter);
    tag(out['gainTag'+letter],over.gain!==null&&over.gain!==undefined);
    tag(out['bassTag'+letter],over.cut!==null&&over.cut!==undefined);
    tag(out['midTag'+letter],over.mid!==null&&over.mid!==undefined);
    tag(out['highTag'+letter],over.high!==null&&over.high!==undefined);
    tag(out['tempoTag'+letter],over.tempo!==null&&over.tempo!==undefined);
    const disabled=!model.ready;
    const play=out['play'+letter],cue=out['cue'+letter],jog=out['jog'+letter];
    if(play){play.disabled=disabled;const label=deck.live&&model.playing?'Pause':'Play';text(play,label);play.setAttribute('aria-label','Deck '+letter+': '+label)}
    if(cue)cue.disabled=disabled;
    if(jog){
      jog.disabled=disabled;
      if(!held.has('jog'+letter))jog.value=String(deck.progress);
      jog.setAttribute('aria-valuetext','Deck '+letter+' at '+fmtTime(deck.sourceTime)+(deck.duration?' of '+fmtTime(deck.duration):''));
    }
    for(const [k,b] of (out['pads'+letter]||[]).entries()){
      b.disabled=disabled;
      if(deck.pad===k)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current');
      const bars=deck.bars||0,target=bars?Math.floor(k*bars/8)+1:0;
      b.setAttribute('aria-label','Deck '+letter+' pad '+(k+1)+(target?' · bar '+target:''));
    }
    const cg=out['ctrlGain'+letter],cc=out['ctrlCut'+letter],cm=out['ctrlMid'+letter],ch=out['ctrlHigh'+letter],ct=out['ctrlTempo'+letter],resume=out['resume'+letter];
    if(cg){cg.disabled=disabled;cg.value=String(over.gain!=null?over.gain:deck.gain);cg.setAttribute('aria-valuetext',pct(Number(cg.value)))}
    if(cc){cc.disabled=disabled;cc.value=String(over.cut!=null?over.cut:deck.cut);cc.setAttribute('aria-valuetext',bassTextOf(Number(cc.value)))}
    if(cm){cm.disabled=disabled;cm.value=String(over.mid!=null?over.mid:(deck.mid||0));cm.setAttribute('aria-valuetext',bassTextOf(Number(cm.value)))}
    if(ch){ch.disabled=disabled;ch.value=String(over.high!=null?over.high:(deck.high||0));ch.setAttribute('aria-valuetext',bassTextOf(Number(ch.value)))}
    if(ct){ct.disabled=disabled;ct.value=String(over.tempo!=null?over.tempo:1);ct.setAttribute('aria-valuetext',signed((Number(ct.value)-1)*100))}
    const anyManual=over.gain!=null||over.cut!=null||over.mid!=null||over.high!=null||over.tempo!=null;
    if(resume)resume.disabled=disabled||!anyManual;
  }
  function render(model){
    text(out.automixMode,model.mode==='manual'?'Manual':model.loading?'Loading':model.playing?'Live':model.ready?'Paused':'—');
    text(out.automixStatus,model.status);
    text(out.automixFocus,model.label);
    text(out.automixDetail,model.detail);
    if(model.announcement&&out.live){
      const next=out.live.textContent===model.announcement?model.announcement+' ':model.announcement;
      out.live.textContent=next;
    }
    setDeck('A',model.left,model);setDeck('B',model.right,model);
    if(out.cross){
      out.cross.disabled=!model.ready||!model.transitions;
      if(!held.has('cross'))out.cross.value=String(model.cross);
      out.cross.setAttribute('aria-valuetext',Math.round((1-model.cross)*100)+'% A, '+Math.round(model.cross*100)+'% B');
    }
    const cross=model.controls.find(c=>c.key==='cross'),ca=model.controls.find(c=>c.key==='channelA'),
      cb=model.controls.find(c=>c.key==='channelB'),bass=model.controls.find(c=>c.key==='bass');
    const focus={cross,channelA:ca,channelB:cb,bass,manual:model.manual};
    out._focus=focus;
  }
  function short(s,n){s=String(s||'');return s.length>n?s.slice(0,n-1)+'…':s}
  function paint(canvas,model,plan,large){
    if(!canvas||!canvas.clientWidth||!canvas.clientHeight)return;
    const dpr=Math.min(2,window.devicePixelRatio||1),w=canvas.clientWidth,h=canvas.clientHeight;
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
    const g=canvas.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);
    const ink='#1b1b19',quiet='#6a6860',hair='#d9d7cc',fire='#e94a13',wash='#efede6';
    const padL=large?46:30,padR=large?18:10,top=large?30:10,padB=large?22:8,crossH=large?36:22,gap=large?12:6;
    const laneH=Math.max(16,(h-top-padB-crossH-gap*2)/2);
    const laneA=top,laneB=top+laneH+gap,crossY=top+2*laneH+gap*2+crossH/2;
    const font=large?13:10,mono=large?12:10;
    const ax=t=>padL+(plan&&plan.duration?Math.min(1,Math.max(0,t/plan.duration)):0)*(w-padL-padR);
    const focus=out._focus||{};
    g.textBaseline='middle';
    if(!plan){
      g.strokeStyle=hair;g.lineWidth=1;g.beginPath();g.moveTo(padL,crossY);g.lineTo(w-padR,crossY);g.stroke();
      g.fillStyle=quiet;g.font=font+'px -apple-system,BlinkMacSystemFont,sans-serif';g.textAlign='left';
      g.fillText('No mix loaded',padL,crossY);return;
    }
    const over=model.overrides||{A:{},B:{}};
    const p=plan.style;
    for(const tr of plan.transitions){
      const x1=ax(tr.start),x2=ax(tr.end);if(x2-x1<.5)continue;
      const active=model.info&&model.info.index===tr.index&&model.blending;
      g.fillStyle=active?'rgba(233,74,19,.10)':'rgba(239,237,230,.8)';
      g.fillRect(x1,laneA,x2-x1,2*laneH+gap);
      const b1=ax(tr.start+(p.swap-p.soft/2)*(tr.end-tr.start)),b2=ax(tr.start+(p.swap+p.soft/2)*(tr.end-tr.start));
      g.fillStyle='rgba(27,27,25,.07)';g.fillRect(b1,laneA,b2-b1,2*laneH+gap);
    }
    for(const item of plan.items){
      const x1=ax(item.start),x2=ax(item.end);if(x2-x1<1)continue;
      const lane=item.channel?laneB:laneA,live=item.start<=model.t&&item.end>model.t;
      g.fillStyle=live?'rgba(250,249,245,.9)':'rgba(250,249,245,.5)';
      g.fillRect(x1,lane,x2-x1,laneH);
      g.strokeStyle=hair;g.lineWidth=1;g.beginPath();g.moveTo(x1,lane+laneH+.5);g.lineTo(x2,lane+laneH+.5);g.stroke();
      const step=2,base=lane+laneH-1;
      g.beginPath();g.moveTo(x1,base);
      for(let x=x1;x<=x2;x+=step){
        const t=((x-padL)/(w-padL-padR))*plan.duration;
        const [gain]=MixPlan.at(item.auto,t);
        g.lineTo(x,base-gain*(laneH-4));
      }
      g.lineTo(x2,base);g.closePath();
      g.fillStyle=live?(model.playing?'rgba(233,74,19,.34)':'rgba(27,27,25,.16)'):'rgba(27,27,25,.10)';
      g.fill();
      g.strokeStyle=live&&model.playing?fire:'rgba(27,27,25,.42)';g.lineWidth=live?1.4:1;
      g.beginPath();
      for(let x=x1;x<=x2;x+=step){
        const t=((x-padL)/(w-padL-padR))*plan.duration;
        const [gain]=MixPlan.at(item.auto,t);
        if(x===x1)g.moveTo(x,base-gain*(laneH-4));else g.lineTo(x,base-gain*(laneH-4));
      }
      g.stroke();
      for(let x=x1;x<=x2;x+=step){
        const t=((x-padL)/(w-padL-padR))*plan.duration;
        const [,cut]=MixPlan.at(item.auto,t);
        g.fillStyle='rgba(27,27,25,.38)';
        g.fillRect(x,lane+laneH-3,step,3*(1-cut));
      }
      if(x2-x1>46){
        g.save();g.beginPath();g.rect(x1+2,lane,x2-x1-4,laneH);g.clip();
        g.fillStyle=quiet;g.font=font+'px -apple-system,BlinkMacSystemFont,sans-serif';g.textAlign='left';
        g.fillText(short(item.track.title,Math.max(3,Math.floor((x2-x1-8)/(font*.58)))),x1+5,lane+font+1);
        g.restore();
      }
    }
    const laneFocus={A:focus.channelA,B:focus.channelB};
    const manual={A:{gain:false,cut:false},B:{gain:false,cut:false}};
    for(const letter of ['A','B']){
      if(over[letter].gain!=null){manual[letter].gain=true;if(!laneFocus[letter])laneFocus[letter]={strength:1}}
      if(over[letter].cut!=null)manual[letter].cut=true;
    }
    for(const [letter,lane] of [['A',laneA],['B',laneB]]){
      g.fillStyle=ink;g.font='700 '+mono+'px ui-monospace,"SF Mono",Menlo,monospace';g.textAlign='left';
      g.fillText(letter,6,lane+mono);
      const f=laneFocus[letter];
      if(f){
        const s=f.strength||0;
        g.strokeStyle=s>0?fire:'rgba(27,27,25,.45)';
        g.lineWidth=model.reducedMotion?1.5:1+s*1.8;
        g.globalAlpha=s>0?(model.reducedMotion?1:.35+.65*s):1;
        g.beginPath();g.roundRect?g.roundRect(3,lane-1,padL-9,laneH+2,4):g.rect(3,lane-1,padL-9,laneH+2);g.stroke();
        g.globalAlpha=1;
      }
    }
    if(focus.bass){
      const s=focus.bass.strength||0;
      g.strokeStyle=s>0?fire:'rgba(27,27,25,.45)';g.lineWidth=model.reducedMotion?1.5:1+s*1.8;
      g.globalAlpha=s>0?(model.reducedMotion?1:.35+.65*s):1;
      g.strokeRect(padL+1,laneA+laneH-4,w-padL-padR-2,laneB+laneH-laneA-laneH+7);
      g.globalAlpha=1;
    }
    for(const [letter,lane] of [['A',laneA],['B',laneB]]){
      if(!manual[letter].cut)continue;
      g.strokeStyle=fire;g.lineWidth=model.reducedMotion?1.5:2.2;g.globalAlpha=1;
      g.strokeRect(padL+1,lane+laneH-4,w-padL-padR-2,4);
    }
    const px=ax(model.t);
    g.strokeStyle=ink;g.lineWidth=large?2:1.5;g.beginPath();g.moveTo(px,laneA-2);g.lineTo(px,laneB+laneH+2);g.stroke();
    g.fillStyle=ink;g.beginPath();g.moveTo(px-4,laneA-2);g.lineTo(px+4,laneA-2);g.lineTo(px,laneA+3);g.closePath();g.fill();
    // Manual override markers sit at the effective value under the playhead.
    for(const [letter,lane,d] of [['A',laneA,model.left],['B',laneB,model.right]]){
      if(over[letter].gain!=null){g.fillStyle=fire;g.fillRect(px-3,lane+laneH-1-d.gain*(laneH-4)-3,6,6)}
      if(over[letter].cut!=null){g.fillStyle=fire;g.fillRect(px-3,lane+laneH-3-(1-d.cut)*3-1,6,5)}
    }
    g.strokeStyle=hair;g.lineWidth=2;g.beginPath();g.moveTo(padL,crossY);g.lineTo(w-padR,crossY);g.stroke();
    g.fillStyle=quiet;g.font=mono+'px ui-monospace,"SF Mono",Menlo,monospace';g.textAlign='right';g.fillText('A',padL-7,crossY);
    g.textAlign='left';g.fillText('B',w-padR+7,crossY);
    const cx=padL+Math.min(1,Math.max(0,model.cross))*(w-padL-padR),r=large?6.5:4.5;
    if(focus.cross){
      const s=focus.cross.strength||0;
      g.strokeStyle=s>0?fire:'rgba(27,27,25,.45)';
      g.lineWidth=model.reducedMotion?2:1.5+s*1.5;
      g.globalAlpha=s>0?(model.reducedMotion?1:.3+.7*s):1;
      g.beginPath();g.arc(cx,crossY,r+(model.reducedMotion?4:4+s*5),0,Math.PI*2);g.stroke();
      g.globalAlpha=1;
    }
    g.fillStyle=ink;g.beginPath();g.arc(cx,crossY,r,0,Math.PI*2);g.fill();
    if(large){
      g.fillStyle=quiet;g.font=font+'px -apple-system,BlinkMacSystemFont,sans-serif';g.textAlign='center';
      g.fillText(model.styleName||'',w/2,12);
    }
  }
  function update(frame,plan,state={}){
    if(!tracker)return null;
    const model=tracker.update(frame,plan,state);
    currentPlan=plan;
    render(model);
    const over=model.overrides||{A:{},B:{}};
    const key=JSON.stringify([Math.round(model.t*20),Math.round(model.cross*200),
      Math.round(model.left.gain*200),Math.round(model.left.cut*100),Math.round(model.left.meter*50),
      Math.round(model.right.gain*200),Math.round(model.right.cut*100),Math.round(model.right.meter*50),
      Math.round(model.bass*100),model.blending,model.manual,model.mode,model.ready,model.reducedMotion,
      [over.A.gain,over.A.cut,over.A.mid,over.A.high,over.A.tempo,over.B.gain,over.B.cut,over.B.mid,over.B.high,over.B.tempo].map(v=>v==null?null:Math.round(v*1000)),
      model.controls.map(c=>[c.key,c.moving,Math.round((c.strength||0)*10)]),
      plan?plan.duration:0,plan?plan.items.length:0,state.big?1:0]);
    if(key!==lastKey){
      lastKey=key;
      paint(stripCanvas,model,plan,false);
      if(state.big&&bigCanvas&&bigCanvas.clientWidth)paint(bigCanvas,model,plan,true);
    }
    return model;
  }
  function invalidate(){lastKey=''}
  return {init,update,invalidate};
})();

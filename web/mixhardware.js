'use strict';
// Panel coordinates in mm from the rear left corner. The two DDJ transports
// translate across the chassis. In particular, Cue is on the left on BOTH sides.
const MixHardware = (() => {
  const tau=Math.PI*2, black='#11121a', charcoal='#282931', shell='#e4e5e5',
    orange='#ff4806', steel='#a1a4ae', ivory='#fff5d8', led='#ffb330';
  function build(m,canvas,clear,maxSize,rigId) {
    const id=rigId||(clear?'clear':'ow');
    if(id==='technics'&&typeof RigTechnics!=='undefined')return RigTechnics.build(m,canvas,maxSize);
    if(id==='te'&&typeof RigTE!=='undefined')return RigTE.build(m,canvas,maxSize);
    clear=id==='clear';
    const width=clear?1629:708,depth=clear?414.4:361.4,travel=clear?60:46,cross=clear?39:24;
    const density=Math.min(clear?2.5:5,maxSize/width);
    const panel=canvas(Math.floor(width*density),Math.floor(depth*density));
    const print=panel.getContext('2d');
    print.scale(panel.width/width,panel.height/depth);
    print.textAlign='center';print.textBaseline='middle';
    const front=canvas(clear?4:Math.min(2832,maxSize),clear?4:280);
    const box=m.box.bind(m),lathe=m.turn.bind(m),face=m.face.bind(m);
    let ink='#57595e';
    function label(s,x,y,size=3.1,color=ink,bold=500,face='Arial',limit=999) {
      print.fillStyle=color;print.font=bold+' '+size+'px '+face;
      print.fillText(s,x,y,limit);
    }
    function rect(x,y,w,h,color,r=0) {
      print.fillStyle=color;
      if(r){print.beginPath();print.roundRect(x-w/2,y-h/2,w,h,r);print.fill()}
      else print.fillRect(x-w/2,y-h/2,w,h);
    }
    function line(x,y,u,v,col=ink,weight=.23) {
      print.beginPath();print.lineWidth=weight;print.strokeStyle=col;
      print.moveTo(x,y);print.lineTo(u,v);print.stroke();
    }
    function arc(x,y,r,color=ink,thick=.28,start=0,end=tau){
      print.beginPath();print.lineWidth=thick;print.strokeStyle=color;
      print.arc(x,y,r,start,end);print.stroke();
    }
    function shadow(x,y,w,h,r=1,strength=.38,blur=3,shift=1.5) {
      print.save();
      print.shadowColor='rgba(20,14,10,'+strength+')';print.shadowBlur=blur*density;
      print.shadowOffsetX=shift*density;print.shadowOffsetY=shift*1.15*density;
      rect(x,y,w,h,'rgba(29,21,19,.79)',r);print.restore();
    }
    function under(x,y,r,z=0) {
      shadow(x,y,r*1.96,r*1.96,r,r>12?.37:.54,r>12?2.4:r*.79,r>12?1.1:r*.53);
      lathe(x,y,[r*1.06,z,r*1.06,z+.4,r*.89,z+.98,0,z+.98],'#373338',0,0,36);
    }
    function knob(x,y,r=7.6,part=0,style='eq',z=0) {
      const browse=style==='browse', color=style==='color';
      const cap=clear?ivory:(browse?'#15151c':'#111117');
      const top=z+(browse?20.4:color?18.2:19.45);
      under(x,y,r+.1,z);
      if(clear || color||browse)lathe(x,y,[r*1.15,z+.6,r*1.11,z+1.4,r*.86,z+2.2],clear?'#d6dfde':steel,2,0,40);
      lathe(x,y,[r,z+1,r,z+3.3,r*.88,z+4.3,r*.82,top-1.4,r*.8,top-.47,r*.72,top,0,top],cap,3,0,40);
      // Fine flutes on the rubber skirt.
      if(!clear)for(let k=0;k<12;k++){
        let a=k*tau/12;
        box(x+Math.cos(a)*r*.841,y+Math.sin(a)*r*.841,z+4.9,.9,.9,top-z-6,.28,charcoal,0,0,.2);
      }
      if(browse&&!clear){
        lathe(x,y,[r*.76,top,r*.71,top+.03,0,top+.03],'#211f25',8,0,48);
      } else if(!clear) {
        box(x,y-r*.36,top+.06,1.35,r*.81,.19,.45,'#f4f4f0',5,part,.1,[x,y]);
        box(x,y-r*.838,top-6.5,1.34,.51,6.38,.14,'#e9edf3',5,part,.1,[x,y]);
      } else if(part) {
        // Engraved graphite index mark so rotary EQ movement is legible on the clear rig.
        box(x,y-r*.36,top+.06,1.35,r*.81,.2,.42,'#262a36',3,part,.1,[x,y]);
        box(x,y-r*.838,top-6.2,1.3,.52,6.0,.14,'#262a36',3,part,.1,[x,y]);
      }
    }
    function dial(x,y,s,part=0,range=['−26','+6'],r=7.6) {
      label(s,x,y-12.3,3.22);
      for(let j=-5;j<=5;j++){
        let a=j*.5;rect(x+Math.sin(a)*9.95,y-Math.cos(a)*9.95,.6,j===0?2.3:.61,ink);
      }
      label(range[0],x-7.2,y+11.4,2.5);label(range[1],x+7.2,y+11.4,2.5);
      knob(x,y,r,part,s==='COLOR'?'color':'eq');
    }
    function fader(x,y,part=0,wide=false,tempo=false) {
      const range=tempo?106:wide?cross*2+7:travel+6;
      if(tempo&&!clear){
        rect(x,y,23,range+25,ink,2.8);rect(x,y,22.3,range+24,'#00000012',2.5);
        rect(x,y,21.6,range+23,ink==='#ffffff'?'#ef4100':'#d5d6d8',2.4);
      }
      const count=tempo?50:10;
      if(!clear)for(let i=0;i<=count;i++) {
        let a=(i/count-.5)*(range-6),b=tempo?(i%5?7.7:9):11.4;
        if(wide)line(x+a,y-b,x+a,y+b,ink,.23);
        else {
          line(x-b,y+a,x+b,y+a,ink,.21);
          if(!tempo)label(10-i,x+14.2,y+a,2.25);
        }
      }
      const w=wide?3.2:tempo?1.9:2.8;
      box(x,y,.02,wide?range:w,wide?w:range,.45,.4,'#111013',0,0,.18);
      // Park unused channel faders cleanly at zero (bottom of travel) instead of half open.
      const fy=(!wide&&!tempo&&part===0)?y+travel*.5:y;
      let cw=wide?10:tempo?18.4:20.5,ch=wide?20:tempo?19.8:9;
      face(x+3.2,fy+4.2,1,cw+22,ch+21,14,[0,0,1,1],0,part);
      box(x,fy,.48,wide?2.1:cw*.56,wide?ch*.56:2.2,8,.55,'#313137',0,part);
      box(x,fy,7.4,cw,ch,7.6,1.05,clear?'#f8f4de':black,3,part,1);
      box(x,fy,15,cw-.4,ch-.4,.84,.48,clear?ivory:charcoal,3,part);
      if(!clear){
        for(let v of [-1,1])box(x+(wide?v*cw*.35:0),fy+(wide?0:v*ch*.35),15.81,wide?2.6:cw,wide?ch:tempo?4:2.3,.65,.4,'#15141b',3,part);
        box(x,fy,15.91,wide?1.15:cw,wide?ch:1.12,.21,.18,'#fffdf8',5,part,.1);
      }
    }
    function key(x,y,w,h,text='',rim=null,size=2.8,part=0) {
      shadow(x,y,w,h,.95,.42,1.35,.53);
      box(x,y,.02,w+.6,h+.55,1,.78,rim||'#322f34',rim?5:0,part);
      const body=clear?'#faf0c7':'#13131b';
      box(x,y,1,w-.7,h-.6,1.85,.72,body,3,0,.55);
      if(clear || !text)return;
      // Re-use the same region of the silk screen for the elevated button face.
      rect(x,y,w-.75,h-.68,body,.65);
      if(rim)rect(x,y,w-1.25,h-1.15,rim,.48);
      rect(x,y,w-2,h-2,body,.38);
      label(text,x,y+.08,size,rim||'#e9e9ed',700,'Arial',w-3);
      face(x,y,2.87,w-1.6,h-1.55,1,[(x-(w-1.6)/2)/width,(y-(h-1.55)/2)/depth,(w-1.6)/width,(h-1.55)/depth]);
    }
    function roundKey(x,y,r,s='',halo=null,size=3.4,part=0) {
      under(x,y,r);
      const ri=r-(halo?Math.min(3,r*.19):.55);
      lathe(x,y,[r,1,r,2.3,r-.6,2.95,ri,2.95],halo||'#423f42',halo?5:3,part,60);
      lathe(x,y,[ri,2.2,ri-.35,3.55,ri-.76,4,0,4],clear?ivory:'#121218',8,0,68);
      if(!clear&&s){
        rect(x,y,r*1.39,r*.64,'#17171d');
        label(s,x,y,size,'#f1f2f3',700,'Arial',ri*1.4);
        const w=ri*1.43,h=Math.min(size*1.25,r*.67);
        face(x,y,4.02,w,h,15,[(x-w/2)/width,(y-h/2)/depth,w/width,h/depth]);
      }
    }
    function meter(x,y,part,n=10,pitch=7.2) {
      for(let i=0;i<n;i++){
        const h=y-i*pitch;
        rect(x,h,2.5,pitch-.84,'#22242c27',.45);
        box(x,h,.16,1.81,pitch-1.64,.46,.32,i>=n-2?'#ff4725':i>=n-5?'#ffb300':'#eeed91',5,10+part,.16,null,(i+.45)/n);
      }
    }
    function jog(x,y,index) {
      const right=index===1,mat=clear?'#cbd5da':right?'#ff3600':'#e4e6e8',wall=clear?'#bdc8d4':right?'#ff610b':'#edf0ef';
      shadow(x,y,211,211,105.5,.48,6.5,3.45);
      lathe(x,y,[110,.14,109.5,.75,107.4,.43,104,.1],clear?'#dfe2ea':right?'#fe5307':'#e5e6e9',3,0,168);
      lathe(x,y,[104.1,.14,104,.6,102.65,.74,100,.61],!clear&&right?'#931e08':'#85858a',0,0,176);
      if(clear){
        lathe(x,y,[102,.5,100,3,92,5,85,9,71,12,48,12,40,9,0,6],'#162b38',3,0,164);
        lathe(x,y,[100,3.5,95,6,88,8,85,7],'#bbdbef',2,0,144);
        for(let r of [43,49,63,74,81,85])lathe(x,y,[r+1,11,r,12.5,r-.9,12.7],
          r<60?'#a4b2b9':'#deedfb',2,0,160);
        lathe(x,y,[59,12,56,15,55,15,46,14],'#192335',3,0,152);
        lathe(x,y,[76,14,74,15,73,15.2],'#b0cff4',5,0,160);
        for(let k=0;k<36;k++){
          let a=tau*k/36;
          lathe(x+94*Math.cos(a),y+94*Math.sin(a),[3,4,3,7,0,7],k%6?'#adb6b8':'#f6ffff',k%6?2:5,0,12);
          lathe(x+64*Math.cos(a),y+64*Math.sin(a),[2.2,9,1.75,12.9,0,13],k%4?'#697d85':'#d7e4ed',3,0,10);
        }
      }
      const h=clear?5:0;
      lathe(x,y,[103,1,103,2+h,101,5+h,88.4,14.1+h,86.3,14.8+h],wall,clear?12:7,40+index,216);
      lathe(x,y,[87.9,13.6+h,87.45,14.85+h,86.33,16.1+h,85.2,16.5+h,84.2,16.48+h,83.8,16.3+h],steel,2,0,216);
      lathe(x,y,[84.4,15.7+h,84,16.4+h,83.2,16.5+h,41.25,16.5+h,40.3,16.05+h],mat,clear?11:8,0,192);
      lathe(x,y,[40.8,15.84+h,40.23,16.19+h,39.5,16.23+h,0,16.23+h],'#151217',3,0,160);
      m.screen(x,y,16.27+h,39.62,index);
    }
    function deck(dx,i) {
      ink=i?'#ffffff':'#55585e';
      const x=dx+122.6,y=146.6;
      jog(x,y,i);
      arc(x,y,114,ink,.32,3.84,4.36);arc(x,y,114,ink,.28,.98,1.22);arc(x,y,114,ink,.28,1.92,2.15);
      print.save();print.translate(x,y);print.rotate(-.61);label('◀   GRID ADJUST / SLIDE   ▶',0,-116,3.15);print.restore();
      label('REV',dx+72,256);label('FWD',dx+176,256);
      for(let [j,s] of ['IN • 1/2X','OUT • 2X'].entries()){
        let xx=dx+19+j*25;
        label(s,xx,10,3.3,ink,600);roundKey(xx,22.8,8.45,'','#ffb128');
        lathe(xx,22.8,[7.7,3.9,7.28,4.41,0,4.41],'#fff2a1',5,0,40);
        label(j?'OUT ADJUST / RELOOP':'IN ADJUST',xx,35.1,2.28);
      }
      key(dx+77.5,22.8,33,9.1,'4 BEAT LOOP / EXIT',led,3.2);
      label('• ACTIVE LOOP •',dx+77.5,31,2.5);
      key(dx+162.2,22.8,15.1,9.2,'QUANTIZE','#ff5040');key(dx+183.6,22.8,15,9.2,'SLIP','#ff5340',3);
      label('WAKE UP',dx+162.2,31,2.5);label('VINYL',dx+183.6,31,2.5);
      if(i)label('⬡ rekordbox',dx+121,23.7,6.45,'#fff7f1',700);
      else label('⏻',dx+98,10.1,5);
      knob(dx+219.6,22.8,10.7,0,'browse');
      label('• LOAD / •• INST. DOUBLES',dx+219.6,39.4,2.58);
      label('− TAG TRACK',dx+226,44.2,2.72);
      for(let j of [0,1]){
        let xx=dx+210+j*19;
        key(xx,50.6,15.2,7.55,j?'VIEW':'BACK');label(j?'RELATED':'PLAYLIST',xx,57.3,2.5);
        label(j?'TRACKS':'PALETTE',xx,60.1,2.5);
      }
      dial(dx+229.2,79.4,'JOG ADJUST',0,['LIGHT','HEAVY'],7.15);
      key(dx+24.4,50.3,24.6,7.4,'SLIP REVERSE','#ff5c46');label('REVERSE',dx+24.4,57,2.77);
      label('DECK',dx+19.3,65.8);label('SELECT',dx+19.3,69.9);
      roundKey(dx+19.3,80.8,6.6,i?'2 / 4':'3 / 1');
      label('SHIFT',dx+16.4,200.3,2.9);roundKey(dx+16.4,208,4.75);
      label('CUE / LOOP  DEL',dx+23.8,217.8,2.7);key(dx+23.8,224.2,15.6,7.4,'MEMORY');
      label('SEARCH',dx+31.4,234.7);roundKey(dx+23.8,245,5.84,'◀◀');roundKey(dx+39.8,245,5.84,'▶▶');
      label('CUE / LOOP CALL',dx+31.4,255.7,2.8);
      roundKey(dx+31.4,281.4,17.7,'CUE','#ffbb36',4.2,36+i);
      label('PLAY / PAUSE',dx+31.4,307.6,3.05);
      roundKey(dx+31.4,328.5,17.7,'▶ / Ⅱ','#30efac',4.2,42+i);
      label('PAD MODE',dx+106,262.9);line(dx+62,262.9,dx+95,262.9);line(dx+117,262.9,dx+153,262.9);
      label('PAGE',dx+172.5,262.9);key(dx+165,270,10.8,7.4,'◀','#ff6448');key(dx+179.5,270,10.8,7.4,'▶','#ff6448');
      label('◀   SAMPLER BANK   ▶',dx+172.6,277.3,2.43);
      const shades=['#ffa9c7','#9ce5ff','#a1ffbf','#c6bcff','#6ff6f5','#ffb79f','#a1baff','#ffe299'];
      for(let j=0;j<4;j++){
        let px=dx+71.3+j*24.35;
        key(px,270,19.8,7.4,['HOT CUE','PAD FX1','BEAT JUMP','SAMPLER'][j],'#afa6fb',3.1);
        label(['KEYBOARD','PAD FX 2','BEAT LOOP','KEY SHIFT'][j],px,277.3,2.49);
        for(let row of [0,1]){
          let a=dx+75.3+j*32.2,b=300+row*32.7,index=j+row*4;
          shadow(a,b,28.75,28.7,2.14,.4,1.76,.6);
          box(a,b,0,28.5,28.5,1.6,2.2,'#c2c5cd',3);
          box(a,b,1,27.95,27.95,1.74,1.85,shades[index],5,20+i*8+index,.62);
        }
      }
      roundKey(dx+231,207.6,5.78,'SYNC','#ffffff',2.45);label('MASTER',dx+231,216,2.54);
      fader(dx+223.8,284.5,4+i,false,true);label('TEMPO',dx+223.8,342,2.88);
      key(dx+199.5,269.5,14.5,9.4,'MASTER','#ff5946',2.39);label('±  TEMPO',dx+199.5,278.5,2.52);
      key(dx+199.5,306,14.5,9.4,'KEY SYNC','#5ba6fc',2.65);
      key(dx+199.5,326,14.5,9.5,'RESET');
    }
    function selector(x,y) {
      rect(x,y,20.2,12.2,'#cabfb6',2.45);rect(x,y,19.65,11.56,'#eeedeb',2);
      box(x,y,.09,15.7,7.5,.98,.94,black);box(x,y,.71,6.9,6.85,3,.81,charcoal);
      box(x,y,3.72,.7,5.45,.1,.1,'#e4e6ef');
    }
    function mixer() {
      ink='#555960';
      const stripe=print.createPattern((()=>{
        let c=canvas(6,6),b=c.getContext('2d');b.fillStyle='#5c577737';b.fillRect(1,1,1.7,1.7);b.fillRect(4,4,1.7,1.7);return c;
      })(),'repeat');
      print.save();print.scale(.2,.2);
      rect(354*5,172.5*5,214*5,32*5,stripe);
      for(let x of [264.5,444.7])rect(x*5,11.7*5,31*5,8.1*5,stripe);
      print.restore();
      for(let j=0;j<5;j++)line(282.1+j*36,11.1,282.1+j*36,312.2,'#7d7d84',.21);
      label('Pioneer DJ',354,12.3,7.9,'#5a5d63','italic 900','Arial');
      for(let i=0;i<4;i++){
        let x=300+i*36,part=i===1||i===2?i+1:0;
        label('PHONO /',x,17.8,2.57);label('USB A       LINE       USB B',x,20.95,2.61);
        selector(x,28.3);
        for(let [j,name] of ['TRIM','HI','MID','LOW'].entries()){
          let y=49.6+j*29.52;
          const eqPart=j===3&&part?part+4:j===2&&part?(part===2?15:17):j===1&&part?(part===2?16:18):0;
          dial(x,y,name,eqPart,j===0?['−∞','+9']:['−26','+6']);
        }
        line(x+13.2,80,x+13.2,138);label('EQ',x+13.8,109.1,2.5);
        meter(x-14.05,115.1,part?part-2:4,10,7.13);
        dial(x,173.7,'COLOR',0,['LOW','HI']);arc(x,173.7,9.1,ink,1.03,2.26,7.16);
        label([3,1,2,4][i],x,196.8,8.7);
        key(x,207.6,25.1,7.35,'CUE',part?led:null,3.23,part?36+(part-2):38);label('TAP',x,215,2.6);
        fader(x,253.8,part);
        label('A    THRU    B',x,286.7,2.68);selector(x,298.2);
      }
      const x=264.1;
      label('MIC',x,12,3.6);label('OFF    ON    TALK OVER',x,20.5,2.7);selector(x,28.3);
      for(let [j,s] of ['MIC 1','MIC 2','HI','LOW'].entries())dial(x,49.5+j*29.52,s,0,j<2?['−∞','0']:['−12','+12']);
      for(let j=0;j<4;j++)key(x+(j%2?7.1:-7.1),163+Math.floor(j/2)*18.4,10.3,7.2,['D.ECHO','PITCH','NOISE','FILTER'][j],'#f5f6f7',2.1);
      label('SOUND COLOR FX',x,172.2,2.9);
      label('SAMPLER',x,196,3.7);key(x,207.6,24.8,7.55,'CUE',led);
      dial(x,229.9,'SAMPLER VOL',0,['−∞','0']);label('HEADPHONES',x,247,3.2);
      dial(x,264.8,'Ω MIXING',0,['CUE','MASTER']);dial(x,297,'Ω LEVEL',0,['−∞','0']);
      const fx=444.1;
      label('MASTER',fx,12.3,3.54);dial(fx,30.5,'LEVEL',0,['−∞','0']);
      meter(fx-8.3,115,2);meter(fx+8.3,115,3);
      for(let j=0;j<10;j++)label(['−24','−18','−12','−6','0','3','6','9','12','15'][j],fx,115-j*7.2,2.55);
      label('L       dB       R',fx,121.4,2.97);dial(fx,138,'BOOTH MONITOR',0,['−∞','0']);
      key(fx,159,25.4,7.45,'CUE',led,3.2);
      label('BEAT FX',fx,171.2,3.89);rect(fx,186.2,32.5,12.9,black,.46);
      label('LOW CUT ECHO',fx,183.6,4.1,'#e4edf4');label('AUTO             1          CH 1',fx,189.65,2.4,'#e4edf4');
      label('BEAT',fx,199.9,3.14);
      for(let j of [-1,1]){key(fx+j*6.9,207.6,10.6,7.3,j<0?'◀':'▶');label(j<0?'AUTO':'TAP',fx+j*6.9,215,2.64)}
      for(let j=0;j<12;j++){
        let a=j*.43-2.42;
        label(['ECHO','DELAY','SPIRAL','MT DELAY','REVERB','TRANS','FILTER','FLANGER','PHASER','PITCH','ROLL','MOBIUS'][j],fx+Math.sin(a)*12.9,232.4-Math.cos(a)*11.4,1.87,ink,500,'Arial',8.3);
      }
      knob(fx,233,7.67,0,'color');dial(fx,265,'1    2    3    4',0,['MIC','MST']);
      dial(fx,297,'LEVEL/DEPTH',0,['MIN','MAX']);label('ON / OFF',fx,321.2);
      roundKey(fx,335.1,10.65,'','#bbf8fb');lathe(fx,335.1,[9.4,3.9,9.1,4.3,0,4.3],'#60eaff',5);
      label('RELEASE FX',fx,351.3,2.56);
      line(287,312,333,312);line(375,312,423,312);label('CROSS FADER ASSIGN',354,312,3.22);
      label('MAGVEL FADER',354,321.5,3.7,ink,'italic 700');
      fader(354,340.7,1,true);
      label('A',321.4,340.7,4.14);label('B',386.6,340.7,4.14);
      label('PIONEER DJ c/o VIRGIL ABLOH™',274.8,332.4,2.92);
      label('“Sound Engineering”',281.5,339.1,7,ink,'italic 500','Georgia');
      label('YOKOHAMA, JAPAN     ©2019',272.6,346.5,2.65);
      label('PERFORMANCE',409.8,334.5,2.95);label('DJ CONTROLLER',409.8,338.4,2.95);
      label('DDJ-1000',411.2,345.4,5.65);
    }
    // Rear labels occupy the lower half of the fascia texture. Sockets are
    // separate solids with their axes directed out of the back panel.
    function rear(f) {
      const w=width,metal='#b7b7b7',dark='#25262c',gold='#e6c488';
      function port(x,y,rings,color,mat=0) {
        const ox=w-3.5-x*(w-7)/w,oz=-2.275-y*32.15/35;
        m.begin(color,mat,0);
        for(let i=2;i<rings.length;i+=2){
          const first=m.count,r=rings[i-2],t=rings[i-1],dr=rings[i]-r,dt=rings[i+1]-t;
          const len=Math.hypot(dr,dt)||1;
          for(let j=0;j<32;j++){
            let a=tau*j/32,c=Math.cos(a),s=Math.sin(a),k=first+2*j,l=first+2*((j+1)%32);
            for(let n of [0,1])m.point(ox+(r+dr*n)*c,.53-t-dt*n,oz+(r+dr*n)*s,dt*c/len,dr/len,dt*s/len);
            m.quad(k,l,l+1,k+1);
          }
        }
      }
      const text=(s,x,y,size=2.8,c='#494a50',italic=false)=>{
        f.fillStyle=c;f.font=(italic?'italic 900 ':'500 ')+size+'px Arial';f.fillText(s,x,y);
      };
      const panel=(x,n,s,sub='')=>{
        const color=x>240?'#444755':'#ffe8d7';
        f.fillStyle=color;f.strokeStyle=color;f.lineWidth=.32;
        f.beginPath();f.roundRect(x,1.7,n,31.5,1.2);f.stroke();
        f.beginPath();f.roundRect(x,1.7,n,4.5,[1,1,0,0]);f.fill();
        text(s,x+n/2,4.1,3.44,x>240?'white':orange);
        if(sub)text(sub,x+n/2,9.5,2.58,color);
      };
      const jack=(x,y,r,ring=metal)=>{
        port(x,y,[r,0,r,1.4,r*.91,2,r*.52,2.3,r*.51,.4,0,.4],dark,3);
        port(x,y,[r*.92,1.82,r*.78,2.45,r*.59,2.51,r*.52,1.63],ring,2);
        port(x,y,[r*.54,1.61,0,1.61],'#101015');
      };
      const stereo=(x,y)=>{
        for(let i of [-1,1]){
          const xx=x+i*7;
          text(i<0?'R':'L',xx,13.4,2.5,x>240?'#4a494a':'#fff4f0');
          port(xx,y,[6.95,0,6.95,.68,6.45,1.3,0,1.3],metal,2);
          jack(xx,y,5.96,gold);
          port(xx,y,[4.64,2.6,4.03,3.01,2.32,3,2.18,2.31],i<0?'#d33419':'#f6f4ef',3);
          port(xx,y,[2.26,2.7,1.93,2.86,1.69,2.44],gold,2);
        }
      };
      function xlr(x,y,mic=false) {
        port(x,y,[11.5,0,11.4,.89,10.66,1.34,9.87,1.55,9.53,.75,0,.75],dark,3);
        port(x,y,[9.6,.78,9.1,1.15,0,1.15],'#100f13');
        if(mic){jack(x,y,5.44,'#303035');return}
        for(let [a,b] of [[-3.7,-1.2],[3.7,-1.2],[0,3.2]])
          port(x+a,y+b,[.84,1.16,.84,3.6,.6,4,0,4],gold,2);
      }
      f.save();f.translate(0,35);
      f.fillStyle='#e5e5e7';f.fillRect(0,0,w,35);f.fillStyle=orange;f.fillRect(0,0,241,35);
      f.textAlign='center';f.textBaseline='middle';
      text('Pioneer DJ',31,6.1,9.13,'#fffbed',true);
      port(68,21,[11,0,11,.4,0,.4],'#dddfe2');
      box(w-71,0,-21.6,3.4,2,7,.6,dark);
      panel(89,64,'MASTER 1');xlr(106,16.9);xlr(132,16.9);
      text('1 GND    2 HOT    3 COLD',136,31,2.1,'#fff4e5');
      panel(153,37,'MASTER 2');stereo(171.5,22.4);
      panel(190,42,'BOOTH','BALANCED');jack(201,22.4,6.55,gold);jack(221,22.4,6.55,gold);
      for(let x of [85.8,238,550])jack(x,24,3.78);
      text('SIGNAL',256,8.8);text('GND',256,12.6);jack(256,22.7,7.2);
      for(let [x,n,id,a] of [[269,49,4,7],[318,33,2,0],[351,33,1,0],[384,49,3,-7]]){
        panel(x,n,'CH'+id,a?'LINE / PHONO':'LINE');stereo(x+n/2+a,22.4);
        if(a){
          const xx=x+n/2-2.1*a;
          text('LINE    PHONO',xx,18.4,1.9);
          box(w-3.5-xx*(w-7)/w,-.75,-27,7.1,3,4.6,.4,dark);
        }
      }
      panel(464,53,'USB');
      for(let [x,s] of [[476,'B'],[505,'A']]){
        text(s,x,12.3,5);
        box(w-3.5-x*(w-7)/w,-.14,-30,13.4,1.88,13.32,1.28,metal,2);
        box(w-3.5-x*(w-7)/w,-1.21,-28.36,9.4,1.48,9.72,1.31,'#171719');
        box(w-3.5-x*(w-7)/w,-2.1,-25.8,5.3,1.29,4.26,.67,dark);
      }
      panel(525,62,'MIC');text('MIC 2',536,9.5);text('BALANCED',536,13.4,2.3);
      jack(536,22.4,6.65,gold);xlr(570,15.7,true);text('MIC 1  BALANCED',571,30.7,2.32);
      text('⏻',609,11.5,4);box(708-3.5-609*(w-7)/w,-1.3,-31,17,5,13.6,1.27,dark);
      text('DC IN',638,6);text('⊖   ⊕   12 V',641,11.2,2.57);
      jack(638,22.5,6.9);box(708-3.5-674*(w-7)/w,-2,-26,18.3,6.2,16.8,2.6,dark);
      f.restore();
      face(w/2,.54,-18.35,w-7,32.15,10,[1,1,-1,-.5],-Math.PI*.5);
    }
    function controller(){
      const w=width,h=depth;
      for(let x of [31,w-31])for(let y of [34,h-34])lathe(x,y,[20,-53,20,-43,19,-42,0,-42],'#555459',0,0,32);
      box(w/2,h/2,-46.5,w-15,h-17,13,6,'#c7c6c6',0,0,2.1);
      box(w/2,h/2,-39,w-4.2,h-4.6,6.1,4.5,'#c2c1c4',0,0,1.25);
      box(w/2,h/2,-35.5,w-1.2,h-1.25,33.8,3,shell,0,0,1.1);
      box(w/2,h/2,-2.38,w-.29,h-.34,2.38,2.56,'#c8cacb',3,0,.67);
      rect(w/2,h/2,w,h,'#dfdfe1');
      rect(122.57,h/2,240.8,h-4.5,'#e7e9e8',1.1);
      rect(354,h/2,216.8,h-4.5,'#edeceb',1.1);
      rect(585.6,h/2,240.1,h-4.5,orange,1.1);
      for(let x of [244.32,463.79]){
        line(x,1.2,x,h-1,'#979998',.36);line(x+.41,2,x+.41,h-2,'#ffffff',.45);
      }
      for(let y of [1.3,h-1.3])line(2,y,w-2,y,'#a5a3a6',.44);
      deck(0,0);deck(462.7,1);mixer();
      face(w/2,h/2,.04,w-1.16,h-1.18,1);
      const f=front.getContext('2d');
      f.scale(front.width/w,4);f.fillStyle='#eae9ea';f.fillRect(0,0,w,35);f.fillStyle='#fa4810';f.fillRect(463,0,w-463,35);
      f.fillStyle='white';f.font='italic 700 8px Arial';f.fillText('Off-White™',478,20);
      f.font='4px Arial';f.fillText('PIONEER DJ c/o VIRGIL ABLOH™',600,10);
      f.font='italic 10px Georgia';f.fillText('“Sound Engineering”',599,21);
      f.font='4px Arial';f.fillText('YOKOHAMA, JAPAN                  ©2019',600,28);
      f.fillStyle='#57585c';f.font='3px Arial';f.fillText('PHONES',268,10);
      for(let [x,r] of [[263,5.16],[286,3.6]]){
        for(let [c,k] of [['#8a8888',1.08],['#111014',1],['#978264',.67],['#101016',.51]]){
          f.fillStyle=c;f.beginPath();f.arc(x,19,k*r,0,tau);f.fill();
        }
      }
      face(w/2,h-.54,-18.35,w-7,32.15,10,[0,0,1,.5],Math.PI*.5);
      rear(f);
      for(let j=0;j<2;j++)box(1.1+j*(w-2.2),h*.46,-32,2,119,13,.8,'#bfc0c1');
    }
    function boards(left,w,mix) {
      // Mask, copper traces, through-holes, solder pads and shields visible inside the casing.
      let seed=15431+left;
      const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
      const cx=left+w*.5,cy=depth*.5;
      for(let sx of [-1,1])for(let sy of [-1,1])
        lathe(cx+sx*(w*.5-35),cy+sy*(cy-38),[29,-85,29,-66,23,-59,0,-59],'#9da7a6',3,0,36);
      box(cx,cy,-72,w-11,depth-15,6,12,'#b2bfc0',3);
      rect(cx,cy,w,depth,'#69787c');
      rect(cx,cy,w-12,depth-15,mix?'#323c4c':'#d68830');
      if(!mix){
        rect(cx,212,w-90,369,'#1a2c3f',9);
        rect(left+28,cy,38,389,'#f7d453',3);
        rect(left+282,cy,47,369,'#99692f',4);
        for(let j=0;j<16;j++){
          rect(left+263+j*2.7,cy,1.14,364,j%3?'#f8d997':'#ffecc3');
          rect(left+10+j*2.3,cy,.84,381,j%4?'#ffd078':'#ede856');
        }
        for(let j=0;j<10;j++)rect(cx,51+32*j,213,1.2,j%2?'#8eb2b9':'#ab8944');
      }
      for(let k=0;k<450;k++){
        let x=left+16+rand()*(w-72),y=16+rand()*356,dx=rand()*36,dy=3+rand()*24;
        let c=rand()<.28?'#e8ddba78':'#d7be7460';
        line(x,y,x+dx,y,c,.55);line(x+dx,y,x+dx+8,y+8,c,.59);line(x+dx+8,y+8,x+dx+8,y+dy,c,.59);
        rect(x,y,1.4,1.4,'#b5babc');
        if(k%3===0){
          rect(x,y,5,2.3,'#242930');rect(x-2,y,1.1,2.1,'#e6e1d6');rect(x+2,y,1.1,2.1,'#ede0c8');
        }
      }
      face(cx,cy,-25,w-4,depth-7,1,[left/width,0,w/width,1]);
      if(mix){
        face(cx,cy,-9,w-9,depth-12,16);
        for(let j=0;j<4;j++){
          const x=left+81+45*j;
          box(x,301,-8,36,114,4,2.7,'#2d2834',3);
          box(x,301,-3.8,30,110,3,1.4,'#302230',3);
          for(let side of [-1,1])box(x+side*12,301,-.7,2.15,98,1.15,.77,steel,2);
          for(let y of [254,349])lathe(x,y,[3,-1,3,.8,0,.8],'#c5c8cd',2,0,24);
        }
      }else{
        for(let [x,y,h] of [[31,104,187],[31,304,187],[285,233,307]]){
          box(left+x,y,-17,43,h,14,5,'#ffdc78',11);
          for(let j=-2;j<=2;j++)box(left+x+j*6,y,-16,1.3,h-8,12,1,'#eee3c2',11);
          for(let j=0;j<18;j++){
            let u=left+x-14+rand()*28,v=y-h*.45+rand()*h*.9;
            box(u,v,-19,3+rand()*4,4+rand()*5,6,.7,j%2?'#eaebcc':'#622834',3);
          }
        }
        for(let j=0;j<4;j++){
          const y=42+89*j;
          box(left+47,y,-23,6,76,11,1.5,j%2?'#eb5a3e':'#53b5dd',3);
          for(let i=0;i<8;i++)box(left+47,y-31+i*9,-11,4,4,4,.4,j%3?'#ffe797':'#effcff',5);
        }
        for(let j=0;j<5;j++)box(left+147+j*4.2,182,-12,2,74,10,1,led,3);
      }
      for(let i=0;i<28;i++){
        let x=left+18+rand()*(w-36),y=18+rand()*(depth-36),r=3+rand()*3;
        if(!(i%3))lathe(x,y,[r,-25,r,-13,r-.7,-12,0,-12],i%2?'#cfd7d8':'#2b3546',2,0,16);
        else box(x,y,-25,5+rand()*13,4+rand()*16,3+rand()*4,.9,i%4?'#242732':'#ebe8da',3);
      }
      for(let i=0;i<3;i++)for(let side of [-1,1]){
        let x=cx+side*(w/2-14),y=15+i*(depth/2-15);
        lathe(x,y,[6,-49,6,-3,4,-.3,0,-.3],steel,2,0,20);
        box(x,y,-.25,4,.89,.31,.3,'#333335');
      }
      // Moulded ribs, seams and thin clear skins. The CD slots stay opaque.
      box(cx,cy,-67,w-1,depth-1,67,8.5,'#bcd0d1',6,0,2.5);
      box(cx,cy,-5,w-4,depth-5,5,6,'#e1e8e9',6,0,2);
      for(let i=0;i<=10;i++){
        box(left+8+i*(w-16)/10,depth-4,-67,2,7,62,1,'#b6c8c9',11);
        box(left+8+i*(w-16)/10,4,-67,2,7,62,1,'#b6c8c9',11);
      }
      for(let y of [4,depth-4])for(let z of [-64,-35,-10])box(cx,y,z,w-9,5,2,1,'#adc0c2',11);
      if(!mix){
        box(cx,depth-3,-46,140,5,21,1.2,'#acb2b6');
        box(cx,depth-.45,-35,133,1.1,5.5,.5,'#171b22');
      }
      for(let i=0;i<2;i++)box(left+4+(w-8)*i,cy,-51,5.4,depth-24,49,2,'#d0dfe3',6);
    }
    function player(left,index) {
      boards(left,320,false);
      const cx=left+155;
      for(let j=0;j<5;j++){
        let x=left+31;
        box(x,49+j*35,-6,37,31,7,3,j%2?'#f3b359':'#efe2ad',11);
      }
      const first=m.count;
      box(left+155,79,-22,211,150,18,8,'#b6d5de',6,0,1.3);
      box(left+155,11,-9,167,17.6,11,3.8,'#f7e57b',5);
      box(cx,79,-7,199,146,13,6,'#dce4e5',11);
      box(cx,74,2,191,125,4,3,'#28343b',3);
      face(cx,74,6.25,180,115,4,[index/4,.5,.25,.5]);
      for(let j=0;j<7;j++)key(left+68+j*28,148,24.6,10);
      for(let j=0;j<5;j++)key(left+85+j*35,11,30.1,10);
      m.incline(first,154,.154);
      for(let i=0;i<4;i++)box(left+59+62*i,7,-5,3.5,12,28,1,'#d9eef3',11);
      box(left+282,45,-4,42,68,9,5,'#bdd3da',11);
      knob(left+279,42,14.8,0,'browse',4);
      for(let j=0;j<3;j++)key(left+282,76+19*j,31,12.1);
      knob(left+285,145,8);knob(left+285,179,8);
      for(let j=0;j<3;j++)roundKey(left+30,230+j*25,8.58,'','#fbcc71');
      for(let j=0;j<5;j++)key(left+30,56+j*32,30,13.5,'',j%2?'#ffb965':'#fceba1');
      for(let i=0;i<2;i++)roundKey(left+79+i*30,173,11,'','#ffd26b');
      jog(cx,268,index);
      for(let j=0;j<3;j++)key(left+120+j*35,392,20.6,10);
      for(let j of [0,1]){
        const activePlayer=index<2;
        roundKey(left+34,325+j*51,21.7,'',activePlayer?(j?'#6af1cd':'#ffe196'):null,3.4,activePlayer?(j?42+index:36+index):38);
        roundKey(left+68+j*22,380,8.1,'',activePlayer?'#ddefe0':null,3.4,activePlayer?0:38);
      }
      box(left+288,307,-15,33.4,156,15,3,'#b4b5a8');
      for(let j=-1;j<=1;j++)box(left+288+j*8,307,.1,2,123,.5,.4,'#616067');
      fader(left+288,307,index<2?4+index:0,false,true);
      key(left+287,221,27,11.5);key(left+287,391,16,10.7);
    }
    function djm(left){
      boards(left,333,true);
      for(let j=0;j<4;j++){
        const x=left+81+j*45,part=j===1||j===2?j+1:0;
        for(let [k,y] of [32,75,118,161,206].entries()){
          const kp=k===3&&part?part+4:k===2&&part?(part===2?15:17):k===1&&part?(part===2?16:18):0;
          knob(x,y,k===4?11.1:8.8,kp);
        }
        box(x-15,128,-18,6.2,171,18,1.8,'#292b35');
        meter(x-15,206,part?part-2:4,18,8.6);
        key(x,244,31.2,14.5);
        box(x,308,-16,27,87,16,2,'#a2acb2');fader(x,308,part);key(x,364,18,9);
      }
      for(let i=0;i<6;i++){
        knob(left+29,27+i*35,8.5);
        if(i<4)knob(left+301,224+49*i,9.6);
      }
      for(let i=0;i<3;i++)for(let j=0;j<2;j++)key(left+19+21*j,239+19*i,17.3,13.1);
      for(let i=0;i<3;i++)knob(left+30,309+i*36,8.5);
      knob(left+263,34,11);knob(left+303,34,8.7);
      for(let j=0;j<=1;j++)meter(left+256+j*12,182,2+j,14,8.3);
      box(left+301,99,-16,39,81,17,3,'#19242f');
      face(left+301,99,1.04,36,76,4,[.5,.5,.25,.5]);
      for(let j=0;j<4;j++)key(left+287+j%2*22,156+Math.floor(j/2)*19,18.8,13.4);
      roundKey(left+301,394,12,'','#9adaef');
      box(left+149,392,-12,109,24,12,1.5,'#434950');fader(left+149,392,1,true);
    }
    face(width/2,depth/2,clear?-85.5:-53.1,width+390,depth+390,9);
    if(clear) {
      player(0,2);player(324,0);djm(648);player(985,1);player(1309,3);
    } else controller();
    return {panel,front,width,depth,cross,travel,clear,rigId:id};
  }

  function displays(c,data,clear,rigId,now){
    const id=rigId||(clear?'clear':'ow');
    if(id==='technics'&&typeof RigTechnics!=='undefined'){RigTechnics.displays(c,data,now);return}
    if(id==='te'&&typeof RigTE!=='undefined'){RigTE.displays(c,data,now);return}
    clear=id==='clear';
    c.fillStyle='#0b0c12';c.fillRect(0,0,1024,512);
    c.textAlign='center';c.textBaseline='middle';
    const word=(s,x,y,size,col='#f3f8ff',w=600)=>{
      c.fillStyle=col;c.font=w+' '+size+'px Arial';c.fillText(s,x,y,220);
    };
    for(let i=0;i<(clear?4:2);i++){
      const d=i%2?data.right:data.left,x=128+i*256,active=i<2,sec=active?d.sec:0;
      const text=Math.floor(sec/60).toString().padStart(2,'0')+':'+Math.floor(sec%60).toString().padStart(2,'0');
      const accent=i%2?'#ffaa53':'#60e2ff',wave=active?d.track?.wave||[]:[];
      const scope=(y,height,tint)=>{
        for(let j=-102;j<102;j+=2){
          const k=Math.floor((sec/(d.track?.duration||1))*wave.length+j*.65);
          const h=(wave[(k+wave.length)%wave.length]||0)*height+1;
          c.fillStyle=j>0?tint:'#b0bdd4';c.fillRect(x+j,y-h,1.55,2*h);
        }
        c.fillStyle='#fff';c.fillRect(x,y-height-3,1.9,height*2+6);
      };
      c.strokeStyle=active?accent:'#323234';c.lineWidth=3;
      c.beginPath();c.arc(x,128,111,-1.57,-1.57+tau*(sec/(d.track?.duration||1)));c.stroke();
      c.beginPath();c.arc(x,128,100,0,tau);c.strokeStyle='#353643';c.stroke();
      c.save();c.translate(x,128);c.rotate(sec*3.49);c.fillStyle=accent;c.fillRect(-3,-119,6,18);c.restore();
      word(i+1,x,51,18,accent);
      word(active?data.bpm.toFixed(1):'– –',x,91,35);
      scope(128,13,i%2?'#fc7147':'#39bdff');
      const master=data.leader?.channel??(data.cross<.5?0:1);
      word(text,x,168,30);word(active?(d.gain>.05?(master===i?'MASTER':'SYNC'):'CUE'):'STANDBY',x,202,11,accent);
      if(!clear)continue;
      c.fillStyle='#081017';c.fillRect(x-125,257,250,254);
      c.fillStyle='#0b3b4d';c.fillRect(x-120,263,240,32);
      word(active?d.track?.title?.slice(0,24)||'PLAY ROOM':'PLAYER '+(i+1),x,280,15);
      word('BEAT SYNC      •      4 / 4      •      '+(i+1),x,313,12,'#86dce8');
      for(let j=-5;j<=5;j++){c.fillStyle='#284853';c.fillRect(x+j*22,329,1,96)}
      if(active){scope(375,44,'#2abbff');scope(435,8,'#fac383')}
      else word('STANDBY',x,385,18,'#8797ac');
      word(text,x-57,468,26);word(active?data.bpm.toFixed(1):'– –',x+61,468,24,accent);
      word('QUANTIZE       ' + (d.gain>.1&&active?'ON AIR':'CUE'),x,495,10,'#d3a067');
    }
  }
  return {build,displays};
})();

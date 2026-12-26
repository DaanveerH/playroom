'use strict';
// The renderer behind the rooms: WebGL2, no libraries. home.js decides what is in the picture;
// this file only draws it. Three kinds of thing: solids (walls, furniture), the floor, and glyphs
// (every character you see: waves, needles, bulbs, snow). Light comes from the music.
const Stage=(()=>{
  const GLYPHS=' .,`:;-=~\'*+\\|/^oO@#%()_<>"xvAM&•★❄█ERYCHIST',G=c=>Math.max(0,GLYPHS.indexOf(c));
  const COLUMNS=8,CELL=64,SOURCES=12,LAMPS=4,ROOMS=40,HISTORY=128,SPAN=5;   // SPAN: seconds of sound kept in the picture
  const SOLID=18,GLYPH=13;                                                  // floats per vertex
  const KIND={plain:0,wall:1,glass:2,speaker:3,lit:4,present:5,tree:6,screen:7,lamp:8,pane:9,ember:10,rug:11};
  const TYPE={floor:0,needle:1,treeBulb:2,wallBulb:3,wire:4,star:5,snow:6,flame:7,body:8,sleigh:9,leaf:10,pine:11,spark:12};
  const f=n=>Number(n).toFixed(1);

  const COMMON=`#version 300 es
  precision highp float;precision highp int;
  uniform vec3 uCam,uRight,uUp,uAim,uBass,uMids,uHighs;uniform vec4 uLens;uniform vec2 uFront;
  uniform float uTime,uSeason,uPlaying,uCut,uPixel,uAspect;
  uniform int uSources,uLamps;uniform vec4 uSource[${SOURCES}],uLamp[${LAMPS}];uniform vec3 uLampColor[${LAMPS}];
  uniform sampler2D uHistory,uPlan;uniform vec4 uArea;   // uArea: centre x, centre y, half size, wall height
  vec4 place(vec3 p){vec3 v=p-uCam;float z=dot(v,uAim);return vec4(dot(v,uRight)*uLens.x+uLens.z*z,dot(v,uUp)*uLens.y+uLens.w*z,z*1.0025-1.00125,z);}
  // What was playing this many seconds ago, as bass, mids, highs.
  vec3 heard(float ago){return texture(uHistory,vec2(clamp(ago/${f(SPAN)},0.,1.)*${f(HISTORY-1)}/${f(HISTORY)}+.5/${f(HISTORY)},.5)).rgb*uPlaying;}
  // Distance is time: sound leaves the speaker at 7 feet a second. Air takes the highs first.
  vec3 wave(float d){vec3 s=heard(d/7.);return 1.6*vec3(pow(s.x/(1.+d*.04),1.5),pow(s.y/(1.+d*.13),1.5)*1.7,pow(s.z/(1.+d*.38),1.5)*2.6);}
  float nearest(vec2 p,float room,out vec2 from){float best=999.;from=vec2(0.,1.);for(int i=0;i<uSources;i++){if(abs(uSource[i].w-room)>.5)continue;vec2 v=p-uSource[i].xy;float d=length(v);if(d<best){best=d;from=v;}}return best;}
  vec3 tint(vec3 v){return uBass*v.x+uMids*v.y+uHighs*v.z;}
  // Walls between you and a room fold down so you can see in. c: the wall's normal, and which sides are outdoors.
  float folded(vec4 c){float k=dot(c.xy,uFront);return uCut*clamp(smoothstep(.02,.24,k)*c.z+smoothstep(.02,.24,-k)*c.w,0.,1.);}
  float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
  float noise(vec2 p){vec2 i=floor(p),t=fract(p);t=t*t*(3.-2.*t);return mix(mix(hash(i),hash(i+vec2(1,0)),t.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),t.x),t.y);}
  // Tree and fire: small lamps that light what is near them in the same room.
  vec3 lamps(vec3 p,vec3 n,float room){vec3 sum=vec3(0);for(int i=0;i<uLamps;i++){if(abs(uLamp[i].w-room)>.5)continue;vec3 v=uLamp[i].xyz-p;float d=length(v);sum+=uLampColor[i]*(.35+.65*max(0.,dot(n,v/max(d,.01))))/(1.+d*d*.09);}return sum;}
  `;

  const SOLID_VS=COMMON+`
  in vec3 aPos,aNormal;in vec4 aEdge,aMat,aCut;
  out vec3 vWorld;flat out vec3 vNormal;out vec2 vUv;out vec2 vSize;flat out vec4 vMat;flat out float vOuter;out float vFold;
  void main(){
    vec3 p=aPos;float top=aEdge.w,fold=folded(aCut);bool side=abs(aNormal.z)<.5;int kind=int(aMat.y+.5);
    if(aCut.z+aCut.w>.5){p.z=mix(p.z,min(p.z,.45),fold);top=mix(top,min(top,.45),fold);}
    vUv=side?vec2(aEdge.x,p.z-aEdge.z):aEdge.xz;vSize=side?vec2(aEdge.y,top-aEdge.z):aEdge.yw;
    if(kind==${KIND.present})p.z+=.55*pow(heard(.02+fract(aMat.w*.37)*.12).x,1.6);   // presents hop on the kick
    vWorld=p;vNormal=aNormal;vMat=aMat;vOuter=aCut.z+aCut.w;vFold=fold;gl_Position=place(p);
  }`;
  const SOLID_FS=COMMON+`
  in vec3 vWorld;flat in vec3 vNormal;in vec2 vUv;in vec2 vSize;flat in vec4 vMat;flat in float vOuter;in float vFold;
  uniform float uSelected,uHover;uniform bool uGlassPass;out vec4 color;
  void main(){
    int kind=int(vMat.y+.5);bool glass=kind==${KIND.glass};if(glass!=uGlassPass)discard;
    vec3 n=vNormal;bool top=n.z>.5;float room=vMat.z;
    vec2 w=max(fwidth(vUv),vec2(1e-4)),q=min(vUv,vSize-vUv)/w;
    float line=1.-smoothstep(.5,1.5,top&&kind==${KIND.wall}?q.y:min(q.x,q.y));
    float shade=top?1.25:.66+.16*dot(n.xy,normalize(vec2(-uFront.y,uFront.x)+uFront*.6));
    vec3 c=vec3(vMat.x*shade);float edge=.46;
    if(kind==${KIND.wall}){float s=abs(fract(vUv.x/2.4+.5)-.5)*2.4/w.x;line=max(line,.42*(1.-smoothstep(.5,1.5,s)));}
    if(kind==${KIND.tree}){line=0.;c=vec3(.020,.050,.032)*(.7+.6*shade);}
    if(kind==${KIND.rug}){vec2 m=min(vUv,vSize-vUv);float band=step(.35,min(m.x,m.y))*step(min(m.x,m.y),.5);float weave=step(.5,fract((vUv.x+vUv.y)*1.2))*step(.5,fract((vUv.x-vUv.y)*1.2));c=vec3(.105+.035*band+.02*weave);edge=.26;}
    // The wave that is passing now, thrown up the walls and furniture as light.
    vec2 from;float d=nearest(vWorld.xy,room,from);vec3 light=vec3(0);
    if(d<900.){vec3 to=vec3(-from,.6);light=tint(wave(d))*exp(-max(0.,vWorld.z)*.62)*(.3+.7*max(0.,dot(n,normalize(to))));}
    vec3 lamp=lamps(vWorld,n,room);
    c+=light*.34+lamp*.30;c=mix(c,vec3(edge)+light*.5+lamp*.35,line*.85);
    if(kind==${KIND.speaker}||kind==${KIND.lit}){
      bool on=kind==${KIND.lit};float kick=heard(0.).x,r=min(vSize.x,vSize.y)*.36,ring=length(vUv-vSize*.5);
      c=on?vec3(.93+.5*kick):vec3(.045+.03*shade);float a=max(w.x,w.y);
      if(!top){float cone=1.-smoothstep(r*(1.+.16*kick)-a,r*(1.+.16*kick)+a,ring);c=mix(c,on?vec3(.10)+uBass*kick*1.4:vec3(.02),cone);c=mix(c,vec3(on?.75:.3),1.-smoothstep(0.,a*1.4,abs(ring-r*.42)));}
      c=mix(c,vec3(on?1.:.5),line);
    }
    if(kind==${KIND.present}){
      vec2 m=abs(vUv-vSize*.5);float ribbon=step(min(m.x,top?m.y:m.x),.09);float pick=fract(vMat.w*1.618);vec3 hue=pick<.34?uBass:pick<.67?uMids:uHighs;
      vec3 now=heard(.02+fract(vMat.w*.37)*.12);float e=pick<.34?now.x:pick<.67?now.y:now.z;
      c=mix(mix(vec3(vMat.x*shade),hue*.22*shade,.7)+lamp*.25,hue*(.55+.9*e),ribbon);c=mix(c,vec3(.6),line*.5);
    }
    if(kind==${KIND.screen}&&!top&&vSize.x>1.5){   // the TV shows a tiny spectrum
      vec2 g=vUv/vSize*vec2(14.,9.),cell=floor(g),at=fract(g)-.5;float x=cell.x/13.;vec3 now=heard(.03*hash(vec2(cell.x,3.)));
      float level=x<.4?mix(now.x,now.y,x*2.5*.6):mix(now.y,now.z,(x-.4)/.6);level*=.65+.6*hash(vec2(cell.x,7.));
      vec3 hue=x<.36?uBass:x<.7?uMids:uHighs;float on=step((cell.y+.5)/9.,level)*step(max(abs(at.x),abs(at.y)),.34);
      c=mix(vec3(.025),hue*.95,on);c=mix(c,vec3(.4),line);
    }
    if(kind==${KIND.lamp})c=vec3(.92,.80,.58)*(.70+.05*sin(uTime*.7)+.16*heard(0.).y);
    if(kind==${KIND.ember})c=vec3(.03)+vec3(1.,.36,.10)*(top?.0:.16+.3*heard(0.).x+.05*sin(uTime*7.+vUv.x*5.));
    if(kind==${KIND.pane}){   // a night window: dark glass, a cross, frost creeping in from the corners
      vec2 m=abs(vUv-vSize*.5)/w;float bar=1.-smoothstep(.8,2.,min(m.x,m.y));float corner=length(max(vec2(0.),1.-min(vUv,vSize-vUv)/.9));
      c=mix(vec3(.035,.05,.085),vec3(.55,.66,.80),uSeason*smoothstep(.55,1.15,corner+.35*noise(vUv*9.)));c+=light*.25+lamp*.25;c=mix(c,vec3(.62),max(line,bar));
    }
    if(uSeason>.5&&kind==${KIND.wall}&&vOuter>.5){   // snow settles on the outside walls
      float drift=.07+.20*noise(vec2(vUv.x*1.5,floor(vWorld.x+vWorld.y)*.0)+vWorld.xy*.6),lies=top?1.:smoothstep(0.,.03,drift-(vSize.y-vUv.y));
      vec3 snow=vec3(.72,.78,.87)*(top?.92+.12*noise(vWorld.xy*5.):.78)+light*.25+lamp*.12;c=mix(c,snow,lies);
    }
    if(vMat.w>=1.&&abs(vMat.w-uSelected)<.5)c=mix(c+.10,vec3(1.),line);else if(vMat.w>=1.&&abs(vMat.w-uHover)<.5)c=mix(c+.05,vec3(.85),line);
    color=glass?vec4(mix(vec3(.42,.47,.55)+light+lamp*.4,vec3(.8),line),(.10+.5*line)*(1.-vFold)):vec4(c,1.);
    if(glass)color.rgb*=color.a;
  }`;

  const FLOOR_VS=COMMON+`in vec3 aPos;out vec2 vPlan;flat out float vRoom;void main(){vPlan=aPos.xy;vRoom=aPos.z;gl_Position=place(vec3(aPos.xy,0.));}`;
  const FLOOR_FS=COMMON+`
  in vec2 vPlan;flat in float vRoom;uniform vec4 uRoom[${ROOMS}];uniform float uGrid;out vec4 color;   // uRoom: live, on, hover, offline
  void main(){
    vec4 r=uRoom[int(vRoom+.5)];float base=.042+.012*r.x+.020*r.y+.035*r.z;vec2 from;float d=nearest(vPlan,vRoom,from);
    vec3 c=vec3(base)+lamps(vec3(vPlan,0.),vec3(0,0,1),vRoom)*.24;if(d<900.)c+=tint(wave(d))*.13;c*=.94+.06*step(.5,fract(vPlan.x*.9))+.05*hash(floor(vec2(vPlan.x*1.8,vPlan.y*.35)));
    if(uGrid>.01){vec2 g=abs(fract(vPlan+.5)-.5)/fwidth(vPlan);c+=uGrid*.075*(1.-smoothstep(.4,1.4,min(g.x,g.y)));}
    color=vec4(c*(1.-.4*r.w),1.);
  }`;

  const GROUND_VS=COMMON+`in vec2 aPos;out vec2 vPlan;void main(){vPlan=uArea.xy+aPos*uArea.z;gl_Position=place(vec3(vPlan,-.03));}`;
  const GROUND_FS=COMMON+`
  in vec2 vPlan;out vec4 color;
  void main(){
    vec2 u=(vPlan-uArea.xy)/uArea.z;float away=texture(uPlan,u*.5+.5).r;   // feet to the nearest outside wall
    float n=noise(vPlan*.35)*.6+noise(vPlan*1.1)*.3+noise(vPlan*4.)*.1,fade=1.-smoothstep(.30,.96,length(u));
    float open=smoothstep(.75,1.25,away);vec3 snow=vec3(.105,.125,.165)*(.55+.9*n)*(.6+.4*smoothstep(.6,2.2,away));
    snow+=vec3(.95,.62,.30)*.10*exp(-away*.55)*(1.+1.2*heard(.3).x);                          // the house warms the snow around it
    snow+=tint(heard(.25+away*.09))*.14*exp(-away*.32);                                          // and you can hear it from the garden
    float g=hash(floor(vPlan*7.));snow+=step(.985,g)*max(0.,.10+.18*sin(uTime*1.7+g*900.));
    color=vec4(mix(vec3(.0196),mix(vec3(.052),snow,open),fade*uSeason),1.);
  }`;

  const GLYPH_VS=COMMON+`
  in vec3 aPos;in vec4 aLook;in vec2 aWhere;in vec4 aCut;   // aLook: glyph, size, type, seed. aWhere: place along its string, room
  uniform float uSwirl,uLift,uRest;uniform vec4 uSleigh;flat out float vGlyph;out vec4 vColor;
  int four(float seed,ivec4 list){return list[int(seed*3.99)];}
  void main(){
    int type=int(aLook.z+.5);float seed=aLook.w,s=aWhere.x,room=aWhere.y,glyph=aLook.x,size=aLook.y;vec3 p=aPos;vec4 c=vec4(0.);
    int band=int(fract(seed*17.)*2.99);vec3 hue=band==0?uBass:band==1?uMids:uHighs;float twinkle=.5+.5*sin(uTime*(.7+seed)+seed*60.);
    if(type==${TYPE.floor}){
      vec2 from;float d=nearest(p.xy,room,from);vec3 v=d<900.?wave(d):vec3(0);float e=min(1.,max(v.x,max(v.y,v.z)));
      if(e<.08){if(seed<uRest){glyph=seed<uRest*.5?${f(G('.'))}:${f(G('`'))};c=vec4(vec3(d<900.?.27:.17),1.);}}
      else{
        bool low=v.x>=v.y&&v.x>=v.z,mid=!low&&v.y>=v.z;hue=low?uBass:mid?uMids:uHighs;p.z+=uLift*min(1.2,v.x)*.62;
        if(e<.22)glyph=float(four(seed,ivec4(${G('.')},${G(',')},${G('.')},${G('`')})));
        else if(e<.4)glyph=float(four(seed,ivec4(${G(':')},${G(';')},${G(':')},${G("'")})));
        else if(e<.6)glyph=float(four(seed,ivec4(${G('-')},${G('=')},${G('~')},${G(';')})));
        else{   // crests become strokes along the ring, whichever way you look at it
          vec2 t=vec2(-from.y,from.x)/max(d,.01);vec4 a=place(p),b=place(p+vec3(t*.2,0.));vec2 k=(b.xy/b.w-a.xy/a.w)*vec2(uAspect,1.);float g=mod(degrees(atan(k.y,k.x))+360.,180.);
          glyph=g<22.5||g>=157.5?${f(G('-'))}:g<67.5?${f(G('/'))}:g<112.5?${f(G('|'))}:${f(G('\\'))};
        }
        c=vec4(hue*(1.+(low?.8:.25)*smoothstep(.45,1.,e)),low?.34+.66*e:.4+.6*e);
        float hi=min(1.,v.z);if(!low&&!mid)size*=1.1;else if(hi>.25&&seed>1.-hi*.4){glyph=seed>.8?${f(G('*'))}:${f(G('+'))};c=vec4(uHighs,.45+.5*hi);}
      }
    }else if(type==${TYPE.needle}||type==${TYPE.pine}){
      vec2 out2=p.xy-aCut.xy;float lean=dot(out2,uRight.xy)/max(.05,length(out2));p.xy+=sin(uTime*.9+seed*6.3)*.018*p.z;
      glyph=lean<-.38?${f(G('/'))}:lean>.38?${f(G('\\'))}:seed<.45?${f(G('^'))}:seed<.8?${f(G('*'))}:${f(G('|'))};
      if(type==${TYPE.needle}){vec3 v=heard(s*2.2);c=vec4(vec3(.10,.27,.165)*(.65+.75*seed)+tint(v)*.20+vec3(.10,.07,.02)*twinkle*(1.-uPlaying),1.);}
      else{float front=dot(normalize(aCut.xy-uArea.xy),uFront);c=vec4(mix(vec3(.10,.17,.15),vec3(.46,.52,.60),step(.62,seed)),1.-smoothstep(.1,.4,front));}
    }else if(type==${TYPE.treeBulb}){   // the string is a timeline: what you hear now starts at the bottom and climbs
      vec3 v=heard(s*2.2);float e=v[band];float glow=mix(.32+.75*twinkle*twinkle,.30+2.1*pow(e,1.25),uPlaying);c=vec4(hue*glow,1.);size*=.85+.4*min(1.,glow);
    }else if(type==${TYPE.wallBulb}){
      vec2 from;float d=nearest(p.xy,room,from);float e=d<900.?wave(d)[band]:0.;float idle=(.25+.55*twinkle*twinkle)*(d<900.?1.:.6);float glow=mix(idle,d<900.?.42+1.9*min(1.2,e):idle*.75,uPlaying);
      c=vec4(hue*glow,1.-folded(aCut));size*=.85+.35*min(1.,glow);
    }else if(type==${TYPE.wire})c=vec4(vec3(.30),(1.-folded(aCut))*.8);
    else if(type==${TYPE.star}){float k=heard(0.).x;c=vec4(vec3(1.,.82,.42)*(.95+.25*twinkle+1.3*k),1.);size*=1.+.35*k;}
    else if(type==${TYPE.snow}){   // shake the view and it swirls
      float turn=uSwirl*(.45+seed);vec2 u=(aPos.xy*2.-1.);u=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*u;float high=uArea.w*3.6;
      p=vec3(uArea.xy+u*uArea.z*.72,fract(aPos.z-uTime*(.020+.028*seed))*high);p.xy+=vec2(sin(uTime*.5+seed*40.),cos(uTime*.43+seed*70.))*.35;p.z+=heard(.05).x*.35*seed;
      float indoors=1.-step(.05,texture(uPlan,(p.xy-uArea.xy)/uArea.z*.5+.5).r);float edge=1.-smoothstep(.5,.72,length(u*.72));
      glyph=seed<.55?${f(G('.'))}:seed<.8?${f(G('*'))}:seed<.93?${f(G('+'))}:${f(G('❄'))};size=seed<.55?.34:seed<.93?.24:.36;
      c=vec4(vec3(.80,.87,.97),uSeason*edge*(.35+.5*seed)*(1.-indoors*(1.-smoothstep(uArea.w,uArea.w+3.,p.z)))*smoothstep(high,high*.8,p.z));
    }else if(type==${TYPE.flame}){
      float t=fract(uTime*(.55+.5*seed)+seed*9.),k=heard(0.).x;p.z+=t*(.55+.75*k)*(.6+.6*seed);p.xy+=uRight.xy*sin(uTime*5.+seed*30.)*.10*t;
      glyph=t<.25?${f(G('#'))}:t<.5?${f(G('%'))}:t<.78?${f(G('^'))}:${f(G("'"))};c=vec4(mix(vec3(1.5,.85,.32),vec3(1.1,.20,.08),t)*(1.+.5*k),1.-t*t);size*=1.-.45*t;
    }else if(type==${TYPE.body}){if(aCut.z+aCut.w<.5)p.z*=1.+.07*heard(.2).x;c=vec4(s<-1.5?vec3(.86,.10,.10):s<0.?vec3(1.05,.45,.12):vec3(.84,.90,1.)*s,1.-folded(aCut));}
    else if(type==${TYPE.sleigh}){
      float a=uSleigh.x-aPos.x/uSleigh.y;p=vec3(uArea.xy+uSleigh.y*vec2(cos(a),sin(a)),uSleigh.z+aPos.z+.35*sin(a*5.));
      float facing=sign(dot(vec2(-sin(a),cos(a)),uRight.xy));if(facing<0.){if(glyph==${f(G('/'))})glyph=${f(G('\\'))};else if(glyph==${f(G('\\'))})glyph=${f(G('/'))};else if(glyph==${f(G('('))})glyph=${f(G(')'))};else if(glyph==${f(G(')'))})glyph=${f(G('('))};}
      c=vec4(s<-1.5?vec3(1.3,.85,.35)*(.4+twinkle):s<0.?vec3(1.9,.16,.16):vec3(.95,.97,1.)*s,uSleigh.w*(s<-1.5?.25+.6*twinkle:1.));
    }else if(type==${TYPE.leaf}){p.xy+=sin(uTime*.8+seed*6.3)*.02*p.z;c=vec4(vec3(.24,.29,.25)*(.6+.9*seed),1.);}
    else if(type==${TYPE.spark}){float t=uTime-s;if(t>=0.&&t<1.6){p+=vec3(aCut.xyz)*t;p.z-=2.6*t*t;c=vec4(hue*1.5,1.-t/1.6);}}
    vGlyph=glyph;vColor=c;vec4 q=place(p);gl_Position=c.a<.01?vec4(2.,2.,2.,1.):q;gl_PointSize=max(uPixel*.0+size*uPixel/max(q.w,.5),4.);
  }`;
  const GLYPH_FS=COMMON+`
  flat in float vGlyph;in vec4 vColor;uniform sampler2D uAtlas;out vec4 color;
  void main(){vec2 cell=vec2(mod(vGlyph,${f(COLUMNS)}),floor(vGlyph/${f(COLUMNS)}));float a=texture(uAtlas,(cell+mix(vec2(.03),vec2(.97),gl_PointCoord))/${f(COLUMNS)}).r*vColor.a;if(a<.02)discard;color=vec4(vColor.rgb*a,a);}`;

  const QUAD_VS=`#version 300 es
  in vec2 aPos;out vec2 vUv;void main(){vUv=aPos*.5+.5;gl_Position=vec4(aPos,0.,1.);}`;
  const BLUR_FS=`#version 300 es
  precision highp float;in vec2 vUv;uniform sampler2D uImage;uniform vec2 uStep;uniform float uFloor;out vec4 color;
  void main(){vec3 sum=vec3(0);float total=0.;for(int i=-5;i<=5;i++){float k=exp(-float(i*i)/9.);sum+=max(vec3(0),texture(uImage,vUv+uStep*float(i)).rgb-uFloor)*k;total+=k;}color=vec4(sum/total,1.);}`;
  const FINISH_FS=`#version 300 es
  precision highp float;in vec2 vUv;uniform sampler2D uImage,uGlowA,uGlowB;out vec4 color;
  void main(){vec3 c=texture(uImage,vUv).rgb+texture(uGlowA,vUv).rgb*.95+texture(uGlowB,vUv).rgb*1.25;vec2 v=vUv-.5;c*=1.-.35*dot(v,v)*1.6;color=vec4(min(c,vec3(1.)),1.);}`;

  function create(canvas){
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,powerPreference:'low-power'});if(!gl)return null;
    const float=!!gl.getExtension('EXT_color_buffer_float');
    let programs,buffers,textures,targets=null,lost=false;
    const flat=new Float32Array(HISTORY*4);

    function program(vs,fs,names){
      const p=gl.createProgram();
      for(const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)&&!gl.isContextLost())throw new Error('Shader: '+gl.getShaderInfoLog(s));gl.attachShader(p,s)}
      names.forEach((n,i)=>gl.bindAttribLocation(p,i,n));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS)&&!gl.isContextLost())throw new Error('Program: '+gl.getProgramInfoLog(p));
      const at={};for(let i=0,n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS)||0;i<n;i++){const u=gl.getActiveUniform(p,i),name=u.name.replace('[0]','');at[name]={at:gl.getUniformLocation(p,u.name),type:u.type}}
      return {p,at};
    }
    function set(program,values){
      gl.useProgram(program.p);
      for(const [name,u] of Object.entries(program.at)){
        const v=values[name];if(v===undefined)continue;
        if(u.type===gl.FLOAT)gl.uniform1f(u.at,v);else if(u.type===gl.FLOAT_VEC2)gl.uniform2fv(u.at,v);else if(u.type===gl.FLOAT_VEC3)gl.uniform3fv(u.at,v);else if(u.type===gl.FLOAT_VEC4)gl.uniform4fv(u.at,v);else gl.uniform1i(u.at,v);
      }
    }
    function buffer(sizes){
      const vao=gl.createVertexArray(),vbo=gl.createBuffer(),stride=sizes.reduce((a,b)=>a+b)*4;let offset=0;
      gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,vbo);sizes.forEach((n,i)=>{gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,n,gl.FLOAT,false,stride,offset);offset+=n*4});gl.bindVertexArray(null);
      return {vao,vbo,floats:stride/4,count:0};
    }
    function texture(w,h,internal,format,type,data,filter,mip){
      const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);
      if(w)gl.texImage2D(gl.TEXTURE_2D,0,internal,w,h,0,format,type,data);else gl.texImage2D(gl.TEXTURE_2D,0,internal,format,type,data);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,mip?gl.LINEAR_MIPMAP_LINEAR:filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);if(mip)gl.generateMipmap(gl.TEXTURE_2D);return t;
    }
    function atlas(){
      const c=document.createElement('canvas');c.width=c.height=COLUMNS*CELL;const g=c.getContext('2d');g.fillStyle='#000';g.fillRect(0,0,c.width,c.height);g.fillStyle='#fff';g.textAlign='center';g.textBaseline='middle';g.font=`600 ${CELL*.8}px Menlo,monospace`;
      [...GLYPHS].forEach((ch,i)=>g.fillText(ch,(i%COLUMNS+.5)*CELL,(Math.floor(i/COLUMNS)+.54)*CELL));
      return texture(0,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c,gl.LINEAR,true);
    }
    const kept={};   // what was last uploaded, so a lost graphics context can be rebuilt
    function setup(){
      programs={solid:program(SOLID_VS,SOLID_FS,['aPos','aNormal','aEdge','aMat','aCut']),floor:program(FLOOR_VS,FLOOR_FS,['aPos']),ground:program(GROUND_VS,GROUND_FS,['aPos']),glyph:program(GLYPH_VS,GLYPH_FS,['aPos','aLook','aWhere','aCut']),blur:program(QUAD_VS,BLUR_FS,['aPos']),finish:program(QUAD_VS,FINISH_FS,['aPos'])};
      buffers={solids:buffer([3,3,4,4,4]),floors:buffer([3]),quad:buffer([2]),cells:buffer([3,4,2,4]),decor:buffer([3,4,2,4]),snow:buffer([3,4,2,4])};
      textures={atlas:atlas(),history:texture(HISTORY,1,gl.RGBA16F,gl.RGBA,gl.FLOAT,flat,gl.LINEAR),plan:texture(1,1,gl.RGBA16F,gl.RGBA,gl.FLOAT,new Float32Array(4),gl.LINEAR)};
      upload('quad',new Float32Array([-1,-1,1,-1,-1,1,1,1]));targets=null;
      for(const [name,data] of Object.entries(kept))if(name==='plan')plan(data.values,data.size);else if(name!=='quad')upload(name,data);
    }
    function upload(name,data){kept[name]=data;if(lost)return;const b=buffers[name];gl.bindBuffer(gl.ARRAY_BUFFER,b.vbo);gl.bufferData(gl.ARRAY_BUFFER,data,gl.DYNAMIC_DRAW);b.count=data.length/b.floats}
    function plan(values,size){kept.plan={values,size};if(lost)return;gl.bindTexture(gl.TEXTURE_2D,textures.plan);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,size,size,0,gl.RGBA,gl.FLOAT,values)}

    function resize(w,h){
      if(targets&&targets.w===w&&targets.h===h)return;
      if(targets){for(const t of targets.all)gl.deleteTexture(t.texture),gl.deleteFramebuffer(t.frame);gl.deleteRenderbuffer(targets.color);gl.deleteRenderbuffer(targets.depth);gl.deleteFramebuffer(targets.frame)}
      const [inner,format,type]=float?[gl.R11F_G11F_B10F,gl.RGB,gl.HALF_FLOAT]:[gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE];
      const target=(tw,th)=>{const t=texture(tw,th,inner,format,type,null,gl.LINEAR),frame=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,frame);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0);return {texture:t,frame,w:tw,h:th}};
      const samples=Math.min(4,...(gl.getInternalformatParameter(gl.RENDERBUFFER,inner,gl.SAMPLES)||[0]).slice(0,1)),color=gl.createRenderbuffer(),depth=gl.createRenderbuffer(),frame=gl.createFramebuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER,color);gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,inner,w,h);
      gl.bindRenderbuffer(gl.RENDERBUFFER,depth);gl.renderbufferStorageMultisample(gl.RENDERBUFFER,samples,gl.DEPTH_COMPONENT24,w,h);
      gl.bindFramebuffer(gl.FRAMEBUFFER,frame);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,color);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
      const q=n=>[Math.max(2,Math.round(w/n)),Math.max(2,Math.round(h/n))],scene=target(w,h),a=target(...q(4)),a2=target(...q(4)),b=target(...q(12)),b2=target(...q(12));
      targets={w,h,color,depth,frame,scene,a,a2,b,b2,all:[scene,a,a2,b,b2]};
    }
    function draw(name,mode){const b=buffers[name];if(!b.count)return;gl.bindVertexArray(b.vao);gl.drawArrays(mode,0,b.count)}
    function pass(program,values,target){gl.bindFramebuffer(gl.FRAMEBUFFER,target?target.frame:null);gl.viewport(0,0,target?target.w:canvas.width,target?target.h:canvas.height);set(program,values);draw('quad',gl.TRIANGLE_STRIP)}
    function bind(list){list.forEach((t,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t)});gl.activeTexture(gl.TEXTURE0)}

    function render(view,history){
      if(lost||!canvas.width||!canvas.height)return;
      resize(canvas.width,canvas.height);
      gl.bindTexture(gl.TEXTURE_2D,textures.history);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,HISTORY,1,gl.RGBA,gl.FLOAT,history);
      bind([textures.history,textures.plan,textures.atlas]);
      const values={...view,uHistory:0,uPlan:1,uAtlas:2};
      gl.bindFramebuffer(gl.FRAMEBUFFER,targets.frame);gl.viewport(0,0,targets.w,targets.h);gl.depthMask(true);gl.clearColor(.0196,.0196,.0196,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);
      if(view.uSeason){set(programs.ground,values);draw('quad',gl.TRIANGLE_STRIP)}
      set(programs.floor,values);draw('floors',gl.TRIANGLES);
      gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
      set(programs.solid,{...values,uGlassPass:0});draw('solids',gl.TRIANGLES);
      gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);
      set(programs.glyph,values);draw('cells',gl.POINTS);draw('decor',gl.POINTS);
      set(programs.solid,{...values,uGlassPass:1});draw('solids',gl.TRIANGLES);
      if(view.uSeason){set(programs.glyph,values);draw('snow',gl.POINTS)}
      gl.disable(gl.BLEND);gl.disable(gl.DEPTH_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,targets.frame);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,targets.scene.frame);gl.blitFramebuffer(0,0,targets.w,targets.h,0,0,targets.w,targets.h,gl.COLOR_BUFFER_BIT,gl.NEAREST);
      // Glow: keep only what is brighter than paper, blur it small and wide, and add it back.
      const {scene,a,a2,b,b2}=targets,blur=(from,to,x,y,floor)=>{bind([from.texture]);pass(programs.blur,{uImage:0,uStep:[x,y],uFloor:floor},to)};
      blur(scene,a2,1.6/a.w/2,0,.62);blur(a2,a,0,1/a.h,0);blur(a,b2,1/b.w,0,0);blur(b2,b,0,1/b.h,0);
      bind([scene.texture,a.texture,b.texture]);pass(programs.finish,{uImage:0,uGlowA:1,uGlowB:2},null);gl.bindVertexArray(null);
    }
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();lost=true});
    canvas.addEventListener('webglcontextrestored',()=>{lost=false;gl.getExtension('EXT_color_buffer_float');setup()});
    setup();
    return {upload,plan,render,get lost(){return lost}};
  }
  return {create,G,KIND,TYPE,SOLID,GLYPH,HISTORY,SPAN,SOURCES,LAMPS,ROOMS};
})();

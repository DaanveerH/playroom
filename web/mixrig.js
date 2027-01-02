'use strict';
// A millimetre-scale product stage. X runs left to right, Y back to front, Z up.
// The printed panels, front legend and LCDs are separate from the moving hardware.
const MixRig = (() => {
  const tau = Math.PI * 2;
  const illumination=`vec3 fromLamp(vec3 p){
    vec2 xy=(p.xy+p.z*vec2(.57,.41)+vec2(64.))/(desk.xy+vec2(128.));
    return vec3(xy,.5-(p.z+22.)/180.);
  }`;
  const vertex = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 position;
  layout(location=1) in vec3 normal;
  layout(location=2) in vec3 paint;
  layout(location=3) in vec2 uv;
  layout(location=4) in vec2 flags;
  uniform vec3 target, eye, rightAxis, upAxis;
  uniform vec4 lens, desk, automation, lamps;
  uniform vec4 live[6];
  uniform float motion;
  out vec3 world, n, color;
  out vec2 coord;
  flat out int material;
  flat out int part;
  ${illumination}
  void main() {
    vec3 p=position;
    n=normal; color=paint; coord=uv;
    material=int(flags.x+.5); part=int(flags.y+.5);
    if(part==1) p.x+=automation.x*desk.w;
    if(part==2 || part==3) p.y+=desk.z*(.5-live[part-2].y);
    if(part==4 || part==5) p.y+=live[part-4].w*40.;
    if(part>=6 && part<=9) {
      float angle=live[(part-6)%2].z*(part<8?-2.3:.72);
      mat2 rot=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
      p.xy+=rot*uv-uv;n.xy=rot*n.xy;
    }
    if(part>=15 && part<=18) {
      float v=part==15?live[4].x:part==16?live[4].y:part==17?live[5].x:live[5].y;
      float angle=v*-2.3;
      mat2 rot=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
      p.xy+=rot*uv-uv;n.xy=rot*n.xy;
    }
    // Rotary channel level pots (Varia RDM20)
    if(part==52 || part==53) {
      float g=part==52?live[0].y:live[1].y;
      float angle=(g-.5)*4.2;
      mat2 rot=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
      p.xy+=rot*uv-uv;n.xy=rot*n.xy;
    }
    // Platter strobe dots, vinyl label marks and TP-7 motorized reel hairline
    if((part==40 || part==41) && material!=7 && material!=12) {
      float spin=part==40?automation.y:automation.z;
      mat2 rot=mat2(cos(spin),sin(spin),-sin(spin),cos(spin));
      p.xy+=rot*uv-uv;n.xy=rot*n.xy;
    }
    // Kinematic S-shaped tonearms: sweep smoothly across groove from 0% to 100%, park when idle
    if(part==50 || part==51) {
      float prog=part==50?live[2].y:live[3].y;
      float on=part==50?lamps.x:lamps.y;
      float angle=on>.5?mix(.02,.39,clamp(prog,0.,1.)):-.09;
      mat2 rot=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
      p.xy+=rot*uv-uv;n.xy=rot*n.xy;
    }
    if(part==14 && material==5) color*=.24;
    if(part>=10 && part<14 && material==5) {
      float on=step(uv.x,live[part-10].x);
      color*=.22+.9*on;
    }
    // Honest lamps: PLAY steady when playing, dim when paused; CUE only on active decks; unused lamps dark.
    if(part==38 && material==5) color*=.22;
    if((part==36 || part==37) && material==5) {
      float on=part==36?lamps.z:lamps.w;
      color*=.24+.86*on;
    }
    if((part==42 || part==43) && material==5) {
      float on=part==42?lamps.x:lamps.y;
      color*=.20+.95*on;
    }
    if(part>=20 && part<36) {
      float dLive=(part-20)<8?lamps.x:lamps.y;
      float hit=abs(mod(floor(motion),8.)-float((part-20)%8));
      float activePad=(hit<.1&&dLive>.5)?1.:0.;
      color=mix(color*.34,mix(color,vec3(1.),.48),activePad);
    }
    world=p;
    #ifdef DEPTH_ONLY
      gl_Position=vec4(fromLamp(p)*2.-1.,1.);
    #else
    vec3 v=p-target;
    float d=lens.z-dot(v,eye);
    gl_Position=vec4(dot(v,rightAxis)*lens.x, dot(v,upAxis)*lens.y, d*1.16-lens.z*.94,d);
    #endif
  }`;
  const fragment = `#version 300 es
  precision highp float;
  in vec3 world, n, color;
  in vec2 coord;
  flat in int material;
  flat in int part;
  uniform vec3 camera;
  uniform vec4 desk, automation, spot;
  uniform sampler2D plate, lcd, fascia;
  uniform highp sampler2DShadow shadeMap;
  ${illumination}
  float softShadow(vec3 N) {
    // The inner taps keep panel contact sharp, the outer ones soften long
    // shadows. Bilinear depth comparisons also smooth sub-pixel wires.
    vec3 p=fromLamp(world+N*.21);
    const vec2 taps[8]=vec2[8](vec2(0.),vec2(.19,-.28),vec2(-.46,.1),vec2(.36,.41),
      vec2(-.34,-.65),vec2(.72,-.19),vec2(-.6,.62),vec2(.08,.92));
    float visible=0.;
    for(int i=0;i<8;i++){
      vec2 s=taps[i]*(1.25+step(4.,float(i))*.9);
      float bias=.42+length(s)*clamp(1.-N.z,0.,1.)*1.9;
      visible+=texture(shadeMap,p+vec3(s/(desk.xy+vec2(128.)),-bias/180.));
    }
    return 1.-(1.-visible/8.)*(.165+.09*max(.0,N.z));
  }
  out vec4 frag;
  const float PI=3.14159265;
  float grain(vec2 q) { vec3 p=fract(vec3(q.xyx)*vec3(.1031,.1030,.0973));p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z); }
  float box(vec2 p,vec2 b,float r){vec2 d=abs(p)-b+r;return length(max(d,0.))+min(max(d.x,d.y),0.)-r;}
  // Long soft boxes and a pair of dark studio flags, reflected in the machined edges.
  vec3 studio(vec3 r) {
    float a=dot(r,normalize(vec3(-.66,-.45,.83)));
    float b=dot(r,normalize(vec3(.35,.8,.75)));
    float light=.16+.19*r.z+.49*smoothstep(.25,.32,r.z);
    light+=.85*smoothstep(.66,.9,a)+.85*smoothstep(.85,.88,b);
    light+=.8*(1.-smoothstep(.055,.085,abs(r.x+.41)))*smoothstep(.12,.28,r.z);
    light+=.65*(1.-smoothstep(.014,.05,abs(r.y+.65)))*smoothstep(-.5,.3,r.z);
    light-=.57*smoothstep(.1,.14,r.x)*(1.-smoothstep(.35,.44,r.x));
    return vec3(clamp(light,.022,2.7))*mix(vec3(1.04,1.,.93),vec3(.92,.97,1.03),r.z*.5+.5);
  }
  void main() {
    if(material==9){
      vec2 p=world.xy-desk.xy*.5;
      float d=box(p-vec2(8.,7.),desk.xy*.5-vec2(7.),10.);
      float a=.26*(1.-smoothstep(-22.,21.,d))+.14*(1.-smoothstep(-22.,47.,d))
        +.10*(1.-smoothstep(-30.,77.,box(p-vec2(18.,18.),desk.xy*.5-vec2(18.),17.)));
      frag=vec4(.12,.102,.086,a);return;
    }
    vec3 N=normalize(n),V=normalize(camera-world);
    vec3 base=color;
    float alpha=1.,metal=0.,gloss=.14,ao=1.;
    if(material==14) {
      float d=box((coord-.5)*2.,vec2(.39,.27),.16);
      frag=vec4(.08,.06,.04,.44*(1.-smoothstep(-.18,.64,d)));return;
    }
    if(material==15) {
      vec3 col=texture(plate,coord).rgb;
      frag=vec4(col,smoothstep(.19,.45,col.g));return;
    }
    if(material==1) { vec4 t=texture(plate,coord);base=t.rgb;alpha=t.a;gloss=.095; }
    if(material==10) { base=texture(fascia,coord).rgb;gloss=.12; }
    if(material==2) { metal=.88;gloss=.5; }
    if(material==3) { gloss=.29; }
    if(material==4) {
      vec3 t=texture(lcd,coord).rgb;
      frag=vec4(t+.038*studio(reflect(-V,N)),1.);return;
    }
    if(material==5) {
      float edge=smoothstep(.38,1.,N.z);
      float glow=(part>=20&&part<36?max(.0,1.-length(coord)/17.):.12);
      vec3 rubber=base*(.72+.29*edge)+.1*glow+vec3(.035)*pow(1.-max(.0,dot(N,V)),2.);
      if(spot.z>.01){
        float dSpot=length(world.xy-spot.xy);
        float dim=mix(1.,.56,spot.z*smoothstep(52.,165.,dSpot));
        rubber*=dim;
      }
      frag=vec4(rubber*mix(1.,softShadow(N),.39),1.);return;
    }
    if(material==6 || material==11) {
      float edge=pow(1.-abs(dot(V,N)),2.);
      float rim=smoothstep(.36,.97,edge);
      vec3 r=studio(reflect(-V,N));
      // Thin, low-iron polycarbonate. Keep the circuitry visible through
      // parallel faces and put most of the reflection on the machined edges.
      float face=abs(N.z);
      vec3 glass=base*(.5+.21*face)+.37*r+.34*rim;
      float shine=smoothstep(1.31,2.3,r.g);
      float a=(material==6?.085:.24)+.48*edge+.25*shine+.1*(1.-face);
      frag=vec4(glass,clamp(a,.06,.96));return;
    }
    if(material==7 || material==12) {
      float radius=length(coord);
      vec2 radial=coord/max(.01,radius);
      vec2 tangent=vec2(-radial.y,radial.x);
      float spin=part==40 ? automation.y : part==41 ? automation.z : 0.;
      float theta=atan(coord.y,coord.x)+PI-spin;
      vec2 p=vec2((fract(theta*24./(2.*PI)+.5)-.5)*24.9,(radius-95.)*1.24);
      vec2 hole=p/7.8;
      float edge=length(hole);
      float d=1.-smoothstep(.84,1.,edge);
      float dotRing=1.-smoothstep(.65,1.55,length(vec2(abs(p.x)-11.9,mod(p.y+2.45,4.9)-2.45)));
      if(abs(p.y)>6.8) dotRing=0.;
      N=normalize(N-vec3(tangent*hole.x+radial*hole.y*.82,-.53*hole.y)*d*.75);
      ao*=1.-.105*d-.1*dotRing;
      gloss=.18+dotRing*.32;
      if(material==12) {
        metal=.42;alpha=.31+.34*d+.28*pow(1.-abs(dot(N,V)),2.);
        base=mix(vec3(.88,.93,.96),vec3(1.),d*.9);
        ao=1.-.075*d;
        gloss=.87;
      }
    }
    if(material==16) {
      // Perforated steel shield. Antialias the staggered rows of holes even
      // when the whole booth is only a few hundred pixels wide.
      vec2 p=world.xy/3.35;
      p.x+=.5*mod(floor(p.y),2.);
      float w=clamp(fwidth(world.x/3.35),.02,.5);
      float hole=1.-smoothstep(.355-w*.5,.355+w*.5,length(fract(p)-.5));
      base=mix(vec3(.79,.82,.85),vec3(.13,.18,.24),hole);gloss=.16;
    }
    if(material==8) {
      float r=length(coord);float theta=atan(coord.y,coord.x);
      float reflection=.5+.5*cos(theta*6.+V.x*6.);
      float brush=sin(7.*r)*max(0.,1.-fwidth(r)*1.8);
      base=base*(.96+.045*reflection+.014*brush);
      gloss=length(coord)<23.?.09+.38*pow(reflection,3.):.045+.09*reflection;
    }
    vec3 L=normalize(vec3(-.56,-.57,.91));
    vec3 R=reflect(-V,N);
    float ndv=max(0.,dot(N,V));
    float key=clamp(dot(N,L)*.38+.65,.23,1.);
    float fill=clamp(.52+.46*N.z+.14*N.x,.12,1.);
    float shade=.245+.47*key+.235*fill;
    float pool=1.-min(1.,length(world.xy/desk.xy-vec2(.25,.14)));
    float soft=1.-smoothstep(.0,.52,abs(world.x/desk.x-.61+.32*world.y/desk.y));
    shade+=.063*pool-.035*soft;
    if(material==8 && length(coord)>35.) shade+=.018*cos(atan(coord.y,coord.x)*2.+V.x*3.);
    if(material==10)shade+=.055;
    float fres=pow(1.-ndv,4.);
    vec3 env=studio(R);
    vec3 diffuse=base*shade*ao;
    float highlight=pow(max(0.,dot(N,normalize(V+L))),36.);
    vec3 spec=(env*.31+highlight*.63)*gloss + env*.31*fres;
    vec3 c=mix(diffuse+spec*(.47+.43*ndv),base*env+highlight*.2,metal);
    if(material==0 || material==1 || material==8 || material==10) c+=.013*(grain(gl_FragCoord.xy)-.5);
    if(material==0 || material==1 || material==8 || material==10) c*=vec3(1.,1.,1.006);
    if(material==13) c=mix(c,base,.54);
    c*=softShadow(N);
    // Light the hand: softly dim the surrounding chassis and illuminate the active moving control.
    if(spot.z>.01){
      float dSpot=length(world.xy-spot.xy);
      float falloff=smoothstep(48.,175.,dSpot);
      float ring=exp(-pow((dSpot-12.)/14.,2.))*(1.-smoothstep(0.,36.,dSpot));
      vec3 haloCol=mix(vec3(1.,.54,.18),vec3(.96,.98,1.),spot.w);
      c*=mix(1.,.55,spot.z*falloff);
      c+=haloCol*ring*.24*spot.z;
    }
    frag=vec4(c,alpha);
  }`;

  const colors = new Map();
  function rgb(hex) {
    if (colors.has(hex)) return colors.get(hex);
    let v = parseInt(hex.slice(1), 16);
    const c = [(v>>16)/255, (v>>8&255)/255, (v&255)/255];
    colors.set(hex,c);
    return c;
  }
  // Mesh builder batches all solids and all transparent parts into two indexed draws.
  class Mesh {
    constructor() {
      this.count=0; this.data=new Float32Array(13*65536); this.opaque=[]; this.glass=[];
    }
    begin(hex,material,part) {
      this.tint=rgb(hex); this.material=material; this.part=part;
      this.order=([6,11,12,14,15].includes(material)?this.glass:this.opaque);
    }
    point(x,y,z,nx,ny,nz,u=0,v=0) {
      let i=this.count++*13;
      if (i>=this.data.length) {
        let data=new Float32Array(this.data.length*2);data.set(this.data);this.data=data;
      }
      const a=this.data,c=this.tint;
      a[i++]=x;a[i++]=y;a[i++]=z;a[i++]=nx;a[i++]=ny;a[i++]=nz;
      a[i++]=c[0];a[i++]=c[1];a[i++]=c[2];a[i++]=u;a[i++]=v;
      a[i++]=this.material;a[i]=this.part;
    }
    quad(a,b,c,d) {this.order.push(a,b,c,a,c,d)}
    // A lathed profile. Each pair is a radius and height in millimetres.
    turn(x,y,profile,color,mat=0,part=0,steps=48) {
      this.begin(color,mat,part);
      for(let j=2;j<profile.length;j+=2) {
        let r0=profile[j-2],z0=profile[j-1],r1=profile[j],z1=profile[j+1],start=this.count;
        let len=Math.hypot(z1-z0,r0-r1)||1,nr=(z1-z0)/len,nz=(r0-r1)/len;
        for(let i=0;i<steps;i++) {
          const a=i*tau/steps,c=Math.cos(a),s=Math.sin(a);
          this.point(x+c*r0,y+s*r0,z0,nr*c,nr*s,nz,c*r0,s*r0);
          this.point(x+c*r1,y+s*r1,z1,nr*c,nr*s,nz,c*r1,s*r1);
          const k=start+i*2,l=start+(i+1)%steps*2;
          this.quad(k,l,l+1,k+1);
        }
      }
    }
    // Tapered round corner boxes. A true bevel catches light even under very low cameras.
    box(x,y,z,w,h,d,r,color,mat=0,part=0,b=.45,pivot=null,datum=null) {
      r=Math.max(.01,Math.min(r,w*.5,h*.5));
      b=Math.max(0,Math.min(b,r*.9,d*.6));
      let res=r>=2?5:r>=.45?3:1, size=4*(res+1);
      this.begin(color,mat,part);
      const ring=(inset,height,radial,up) => {
        for(let k=0;k<4;k++)for(let i=0;i<=res;i++){
          let a=(k+i/res)*Math.PI/2,c=Math.cos(a),s=Math.sin(a);
          let X=x+(k===0||k===3?1:-1)*(w/2-r)+c*(r-inset);
          let Y=y+(k<2?1:-1)*(h/2-r)+s*(r-inset);
          this.point(X,Y,height,radial*c,radial*s,up,
            pivot?X-pivot[0]:datum!==null?datum:X-x,pivot?Y-pivot[1]:Y-y);
        }
      };
      const sides=(a) => {for(let i=0;i<size;i++){
        const k=a+i,l=a+(i+1)%size;this.quad(k,l,l+size,k+size);
      }};
      if(d>0) {
        ring(0,z,1,0);ring(0,z+d-b,1,0);sides(this.count-size*2);
        if(b>0) {ring(0,z+d-b,.89,.46);ring(b,z+d,.3,.95);sides(this.count-size*2)}
      }
      ring(b,z+d,0,1);
      const start=this.count-size;
      for(let i=1;i<size-1;i++) this.order.push(start,start+i,start+i+1);
    }
    face(x,y,z,w,h,mat,uv=[0,0,1,1],tilt=0,part=0) {
      this.begin('#ffffff',mat,part);
      let k=this.count,c=Math.cos(tilt),s=Math.sin(tilt);
      for(let [i,j] of [[0,0],[1,0],[1,1],[0,1]]) this.point(x+(i-.5)*w,
        y+c*(j-.5)*h,z-s*(j-.5)*h,0,s,c,uv[0]+uv[2]*i,uv[1]+uv[3]*j);
      this.quad(k,k+1,k+2,k+3);
    }
    incline(first,y0,angle) {
      // Rotate a complete display assembly about its front hinge.
      const s=Math.sin(angle),c=Math.cos(angle),p=this.data;
      for(let k=first*13;k<this.count*13;k+=13){
        const y=p[k+1]-y0,z=p[k+2],ny=p[k+4],nz=p[k+5];
        p[k+1]=y0+y*c+z*s;p[k+2]=z*c-y*s;
        p[k+4]=ny*c+nz*s;p[k+5]=nz*c-ny*s;
      }
    }
    screen(x,y,z,r,index) {
      this.begin('#ffffff',4,0);
      const k=this.count;
      for(let i=0;i<96;i++){
        const a=tau*i/96,c=Math.cos(a),s=Math.sin(a);
        this.point(x+r*c,y+r*s,z,0,0,1,(index+(c+1)/2)/4,(s+1)/4);
      }
      for(let j=1;j<95;j++)this.order.push(k,k+j,k+j+1);
    }
  }
  function canvas(w,h) {
    const c=document.createElement('canvas');c.width=w;c.height=h;return c;
  }
  function program(gl,depth=false) {
    let p=gl.createProgram();
    const vs=depth?vertex.replace('#version 300 es','#version 300 es\n#define DEPTH_ONLY'):vertex;
    const fs=depth?'#version 300 es\nprecision highp float;void main(){}':fragment;
    for(let [kind,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
      const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);
      if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p,s);gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);return p;
  }
  function upload(gl,unit,source,smooth=true) {
    gl.activeTexture(gl.TEXTURE0+unit);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
    if(smooth)gl.generateMipmap(gl.TEXTURE_2D);
  }
  const clamp=(x,a,b)=>Math.min(b,Math.max(x,a));
  const dot=(p,q)=>p[0]*q[0]+p[1]*q[1]+p[2]*q[2];
  // A shot is locked to musical time, so seeking or changing style lands on
  // the right player. Each blend opens wide, crosses the EQs, and pulls back.
  function follow(data,clear) {
    const t=data.beat*.036;
    const wide=[-.135+.13*Math.sin(t),.58+.09*Math.sin(t*.57),1.02,.5,.5];
    if(!data.blending)return wide;
    const d=data.index%2?-1:1,dx=clear?.204:.32;
    const near=(sign,angle)=>[sign*angle,.86,clear?2.98:1.94,.5+sign*dx,clear?.583:.449];
    const shots=[wide,near(-d,.29),[-.13*d,.53,clear?3.26:2.04,.5,.635],near(d,.24),wide];
    const s=clamp(data.u,0,1)*4,i=Math.min(3,Math.floor(s)),u=s-i,a=u*u*(3-2*u);
    return shots[i].map((v,k)=>v+(shots[i+1][k]-v)*a);
  }
  // Controls share the physical coordinates used to build the meshes. Ray
  // intersection uses each control's own height, including the raised fader.
  function hit(plane,rig) {
    if(!plane)return;
    if(rig&&Array.isArray(rig.hits)){
      const [x,y]=plane(12);
      for(const h of rig.hits){
        if(h.r!=null){
          const [px,py]=plane(h.z||16);
          if(Math.hypot(px-h.cx,py-h.cy)<h.r)return {...h};
        }else if(h.rx!=null&&h.ry!=null){
          const hx=h.cx??h.x,hy=h.cy??h.y;
          if(Math.abs(x-hx)<h.rx&&Math.abs(y-hy)<h.ry)return {...h};
        }
      }
      return;
    }
    const {clear,cross}=rig;
    const [fx,fy]=clear?[797,392]:[354,340.7],range=plane(16);
    if(Math.abs(range[1]-fy)<13&&Math.abs(range[0]-fx)<cross+9)
      return {kind:'fader',fx,cross,hint:'Drag to move through the blend'};
    const [x,y]=plane(4),[jx,jy]=plane(clear?21:16.5);
    for(let i=0;i<2;i++) {
      const left=clear?(i?985:324):462.7*i;
      const px=left+(clear?34:31.4),deck=i?'B':'A',prefix='Deck '+deck+'  ·  ';
      // Live mixer controls: channel fader, three EQ knobs and tempo fader.
      const cfx=clear?(i?819:774):(i?372:336),cfy=clear?308:253.8,travel=clear?60:46;
      if(Math.abs(x-cfx)<13&&Math.abs(y-cfy)<=travel/2+9)
        return {kind:'fader',control:'gain',i,cx:cfx,cy:cfy,travel,hint:prefix+'Channel fader — drag to set'};
      const tfx=clear?(i?1273:612):(i?686.5:223.8),tfy=clear?307:284.5;
      if(Math.abs(x-tfx)<12&&Math.abs(y-tfy)<=32)
        return {kind:'fader',control:'tempo',i,cx:tfx,cy:tfy,hint:prefix+'Tempo — drag to trim'};
      const eqx=clear?(i?819:774):(i?372:336);
      const eqs=clear?[['high',75],['mid',118],['cut',161]]:[['high',79.12],['mid',108.64],['cut',138.16]];
      for(const [control,eqy] of eqs)if(Math.hypot(x-eqx,y-eqy)<11.5)
        return {kind:'jog',control,i,cx:eqx,cy:eqy,z:clear?22:17,hint:prefix+(control==='cut'?'Bass':control==='mid'?'Mid':'High')+' — turn to set'};
      const r=clear?23:18;
      if(Math.hypot(x-px,y-(clear?376:328.5))<r)return {kind:'play',i,hint:prefix+'Play / pause'};
      if(Math.hypot(x-px,y-(clear?325:281.4))<r)return {kind:'cue',i,hint:prefix+'Return to cue'};
      if(!clear)for(let k=0;k<8;k++) {
        if(Math.abs(x-left-75.3-k%4*32.2)<14.2&&Math.abs(y-300-Math.floor(k/4)*32.7)<14.2)
          return {kind:'pad',i,k,hint:prefix+'Hot cue '+(k+1)};
      }
      const cx=left+(clear?155:122.6),cy=clear?268:146.6;
      const radius=Math.hypot(jx-cx,jy-cy);
      if(radius<40)return {kind:'focus',i,hint:prefix+'Close-up'};
      if(radius<102)return {kind:'jog',i,cx,cy,z:clear?21:16.5,hint:prefix+'Turn to scrub'};
    }
  }
  function input(item,plane) {
    if(item.control==='gain'){const [,y]=plane(16);return clamp(.5-(y-item.cy)/item.travel,0,1)}
    if(item.control==='tempo'){const [,y]=plane(16);return (y-item.cy)/40}
    if(item.kind==='fader')return clamp(.5+(plane(16)[0]-item.fx)/(2*item.cross),0,1);
    if(item.kind==='jog'){
      const [x,y]=plane(item.z);return Math.atan2(y-item.cy,x-item.cx);
    }
  }

  function init(element,change,control) {
    let gl=element.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power'});
    if(!gl) throw Error('WebGL 2 is unavailable.');
    const shadow=program(gl,true),cast={};
    for(let name of ['live','automation','desk'])cast[name]=gl.getUniformLocation(shadow,name);
    const p=program(gl), uniforms={};
    for(let name of ['target','eye','rightAxis','upAxis','lens','desk','live','automation','lamps','spot','motion','camera','lcd','plate','fascia'])
      uniforms[name]=gl.getUniformLocation(p,name);
    const vertices=gl.createBuffer(),indices=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,vertices);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices);
    let offset=0;
    [3,3,3,2,2].forEach((size,i)=>{
      gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,size,gl.FLOAT,false,52,offset);offset+=size*4;
    });
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    const aniso=gl.getExtension('EXT_texture_filter_anisotropic');
    const textures=['plate','lcd','fascia'].map((name,i)=>{
      let t=gl.createTexture();gl.uniform1i(uniforms[name],i);gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,i===1?gl.LINEAR:gl.LINEAR_MIPMAP_LINEAR);
      if(aniso && i!==1)gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(4,gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      return t;
    });
    const shade=gl.createTexture(),pass=gl.createFramebuffer();
    const size=Math.min(2560,gl.getParameter(gl.MAX_TEXTURE_SIZE));
    gl.uniform1i(gl.getUniformLocation(p,'shadeMap'),3);
    gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,shade);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT24,size,size/2);
    for(let axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
    gl.bindFramebuffer(gl.FRAMEBUFFER,pass);gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,shade,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Depth map unavailable');
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    const screens=canvas(1024,512).getContext('2d');
    let rig,solid,glass,view,goal,pose,drag,lastLCD=-1,changed=true;
    let optics=null,gesture=null,lastShadow='';
    function ray(e){
      if(!optics||!control)return;
      const {cam,eye,right,up,distance,scale,aspect}=optics;
      const rect=element.getBoundingClientRect();
      let x=(e.clientX-rect.left)/rect.width-.5,y=(e.clientY-rect.top)/rect.height-.5;
      if(Math.abs(rect.width-element.clientHeight)<.5&&Math.abs(rect.height-element.clientWidth)<.5
          &&element.closest('.duo:not(.folded)')&&matchMedia('(max-width:520px) and (orientation:portrait)').matches)
        [x,y]=[y,-x];
      const line=eye.map((v,i)=>-v*distance+2*scale*(x*aspect*right[i]-y*up[i]));
      if(line[2]>-1)return;
      return z=>cam.map((v,i)=>v+line[i]*(z-cam[2])/line[2]);
    }
    function over(item) {
      element.style.cursor=item?item.kind==='fader'?'ew-resize':item.kind==='jog'?'grab':'pointer':'';
      control?.('hint',item);
    }
    function mount(spec) {
      const clear=spec===true||spec==='clear';
      optics=null;over(null);lastShadow='';
      let mesh=new Mesh();
      rig=MixHardware.build(mesh,canvas,clear,gl.getParameter(gl.MAX_TEXTURE_SIZE),typeof spec==='string'?spec:(clear?'clear':'ow'));
      const {width:w,depth:h,cross,travel}=rig;
      gl.uniform4f(uniforms.desk,w,h,travel,cross);
      gl.bufferData(gl.ARRAY_BUFFER,mesh.data.subarray(0,mesh.count*13),gl.STATIC_DRAW);
      solid=mesh.opaque.length;glass=mesh.glass.length;
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(mesh.opaque.concat(mesh.glass)),gl.STATIC_DRAW);
      upload(gl,0,rig.panel);upload(gl,2,rig.front);
      lastLCD=-1;
      camera('studio',true);
    }
    function camera(next,instant=false) {
      let {width:w,depth:h,clear}=rig;
      view=next;
      // yaw, inclination, scale, horizontal and vertical focus in desk space
      goal=({studio:[-.105,.54,1,.5,.5],top:[0,0,1,.5,.5],
        rear:[Math.PI-.13,1.27,1.04,.5,.5],side:[.38,1.08,1.01,.5,.52],mixer:[-.12,.44,clear?2.9:1.85,.5,.535],
        left:[-.32,.96,clear?3.8:2.32,clear?.294:.195,clear?.625:.49],
        detail:[.32,.96,clear?3.8:2.32,clear?.70:.792,clear?.625:.49]})[next] || goal;
      if(instant||!pose)pose=goal.slice();
      changed=true;change?.(view);
    }
    function manual(){view='custom';changed=true;change?.(view)}
    // ---- touch and pointer gestures: orbit, pan, deck controls, and two-finger focal zoom
    const pointers=new Map();
    let pinch=null,suppress=new Set();
    const ZOOM_MIN=.7,ZOOM_MAX=5.5,FOCUS_MIN=.05,FOCUS_MAX=.95;
    const spreadOf=(a,b)=>a&&b?Math.hypot(a[0]-b[0],a[1]-b[1]):0;
    function deskPoint(clientX,clientY){
      const rect=element.getBoundingClientRect();
      let x=rect.width?(clientX-rect.left)/rect.width-.5:0,y=rect.height?(clientY-rect.top)/rect.height-.5:0;
      // Same portrait rotation as ray() above.
      if(Math.abs(rect.width-element.clientHeight)<.5&&Math.abs(rect.height-element.clientWidth)<.5
          &&element.closest?.('.duo:not(.folded)')&&matchMedia('(max-width:520px) and (orientation:portrait)').matches)
        [x,y]=[y,-x];
      return [x,y];
    }
    function poseOf(zoom,aspect){
      const {width:w,depth:h,clear}=rig,[yaw,tilt]=goal;
      const ca=Math.cos(yaw),sa=Math.sin(yaw),ct=Math.cos(tilt),st=Math.sin(tilt);
      const right=[ca,-sa,0],up=[-sa*ct,-ca*ct,st],eye=[sa*st,ca*st,ct],distance=w*(clear?2.15:2.56);
      let low=Infinity,high=-Infinity,ls=Infinity,rs=-Infinity;
      for(let X of [-.5,.5])for(let Y of [-.5,.5])for(let z of [clear?-80:-38,clear?50:26]){
        let v=[X*w,Y*h,z],f=distance/(distance-dot(v,eye)),ax=f*dot(v,right),ay=f*dot(v,up);
        low=Math.min(low,ay);high=Math.max(high,ay);ls=Math.min(ls,ax);rs=Math.max(rs,ax);
      }
      const S=.512*Math.max(high-low,(rs-ls)/aspect);
      const C=right.map((v,i)=>v*(rs+ls)*.5+up[i]*(high+low)*.5);
      return {w,h,right,up,eye,distance,scale:S/zoom,C,z0:clear?-14:-10};
    }
    function anchorAt(clientX,clientY){
      if(!rig||!goal||!element.clientWidth||!element.clientHeight)return null;
      const aspect=element.clientWidth/element.clientHeight,[x,y]=deskPoint(clientX,clientY),g=poseOf(goal[2],aspect);
      const line=g.eye.map((v,i)=>-v*g.distance+2*g.scale*(x*aspect*g.right[i]-y*g.up[i]));
      if(Math.abs(line[2])<1e-9)return null;
      const target=[g.w*goal[3],g.h*goal[4],g.z0],anchor=target.map((q,i)=>q+g.C[i]/goal[2]),cam=anchor.map((q,i)=>q+g.eye[i]*g.distance);
      const t=(g.z0-cam[2])/line[2];
      return t>0?cam.map((v,i)=>v+line[i]*t):null;
    }
    // The focus that keeps the anchor point under screen position (sx, syUp) at this zoom.
    function focalFocus(anchor,zoom,sx,syUp){
      if(!element.clientHeight)return null;
      const g=poseOf(zoom,element.clientWidth/element.clientHeight);
      const Lx=g.distance/(2*g.scale*(element.clientWidth/element.clientHeight)),Ly=g.distance/(2*g.scale);
      const D0=[g.C[0]/zoom,g.C[1]/zoom,g.z0+g.C[2]/zoom],q=[anchor[0]-D0[0],anchor[1]-D0[1],anchor[2]-D0[2]];
      const A11=-g.w*(g.right[0]*Lx+sx*g.eye[0]),A12=-g.h*(g.right[1]*Lx+sx*g.eye[1]);
      const b1=sx*g.distance-dot(q,g.right)*Lx-sx*dot(q,g.eye);
      const A21=-g.w*(g.up[0]*Ly+syUp*g.eye[0]),A22=-g.h*(g.up[1]*Ly+syUp*g.eye[1]);
      const b2=syUp*g.distance-dot(q,g.up)*Ly-syUp*dot(q,g.eye);
      const det=A11*A22-A12*A21;
      if(Math.abs(det)<1e-9)return null;
      return [clamp((b1*A22-b2*A12)/det,FOCUS_MIN,FOCUS_MAX),clamp((A11*b2-A21*b1)/det,FOCUS_MIN,FOCUS_MAX)];
    }
    function startPinch(){
      const ids=[...pointers.keys()].slice(0,2),a=pointers.get(ids[0]),b=pointers.get(ids[1]);
      if(gesture?.started)control?.('cancel',gesture);
      gesture=null;over(null);
      pinch={ids,anchor:anchorAt((a[0]+b[0])/2,(a[1]+b[1])/2),zoom0:goal[2],spread0:Math.max(8,spreadOf(a,b))};
      drag=true;
    }
    element.addEventListener('pointerdown',e=>{
      if(e.button!==0)return;
      element.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);
      if(suppress.size){suppress.add(e.pointerId);return}
      if(pointers.size===2){startPinch();return}
      if(pointers.size>2){suppress.add(e.pointerId);return}
      if(gesture?.started)control?.('cancel',gesture);
      gesture=null;
      const plane=ray(e);
      if(!e.shiftKey&&plane) {
        gesture=hit(plane,rig);
        if(gesture){
          gesture.initial=input(gesture,plane);
          over(gesture);
        }
      }
      drag=[e.clientX,e.clientY,goal.slice(),e.shiftKey];
    });
    element.addEventListener('pointermove',e=>{
      const held=pointers.get(e.pointerId);
      if(held){held[0]=e.clientX;held[1]=e.clientY}
      if(!drag||!pointers.has(e.pointerId)){
        if(e.pointerType==='mouse')over(hit(ray(e),rig));
        return;
      }
      if(suppress.has(e.pointerId))return;
      if(pinch){
        if(!pinch.ids.includes(e.pointerId))return;
        const a=pointers.get(pinch.ids[0]),b=pointers.get(pinch.ids[1]);if(!a||!b)return;
        const zoom=clamp(pinch.zoom0*spreadOf(a,b)/pinch.spread0,ZOOM_MIN,ZOOM_MAX);
        const [sx,sy]=deskPoint((a[0]+b[0])/2,(a[1]+b[1])/2);
        if(pinch.anchor){const f=focalFocus(pinch.anchor,zoom,sx,-sy);if(f){goal[3]=f[0];goal[4]=f[1]}}
        goal[2]=zoom;manual();return;
      }
      const [x,y,g,pan]=drag, dx=(e.clientX-x)/element.clientWidth,dy=(e.clientY-y)/element.clientHeight;
      if(gesture){
        if(!gesture.started&&Math.hypot(e.clientX-x,e.clientY-y)<3)return;
        if(['jog','fader'].includes(gesture.kind)){
          const plane=ray(e);if(!plane)return;
          if(!gesture.started){control('start',gesture);gesture.started=true}
          control('scrub',gesture,input(gesture,plane));return;
        }
        gesture=null;over(null);
      }
      if(pan) {
        goal[3]=clamp(g[3]-dx/g[2],.1,.9);goal[4]=clamp(g[4]-dy/g[2],.1,.9);
      } else {goal[0]=g[0]-dx*2.7;goal[1]=clamp(g[1]+dy*1.8,0,1.49)}
      manual();
    });
    function release(e){
      if(!pointers.delete(e.pointerId))return;
      if(suppress.has(e.pointerId)){
        suppress.delete(e.pointerId);
        if(!pointers.size){suppress.clear();drag=null;pinch=null}
        return;
      }
      if(pinch){
        if(pinch.ids.includes(e.pointerId)){
          pinch=null;drag=null;gesture=null;over(null);
          suppress=new Set(pointers.keys());
        }
        if(!pointers.size){pinch=null;drag=null;suppress.clear()}
        return;
      }
      if(gesture){
        if(gesture.kind==='focus'&&e.type==='pointerup')camera(gesture.i?'detail':'left');
        else if(e.type==='pointerup')control('end',gesture,gesture.initial);
        else if(gesture.started)control('cancel',gesture);
      }
      gesture=null;drag=null;over(null);
      if(!pointers.size)suppress.clear();
    }
    element.addEventListener('pointerleave',()=>{if(!drag)over(null)});
    element.addEventListener('pointerup',release);element.addEventListener('pointercancel',release);
    element.addEventListener('lostpointercapture',release);
    element.addEventListener('wheel',e=>{
      e.preventDefault();
      let f=goal[2],z=clamp(f*Math.exp(-e.deltaY*(e.ctrlKey?.008:.0016)),.68,6);
      const rect=element.getBoundingClientRect();
      if(z>1) {
        const dx=(e.clientX-rect.left)/rect.width-.5,dy=(e.clientY-rect.top)/rect.height-.5;
        goal[3]=clamp(goal[3]+dx*(1/f-1/z),.05,.95);goal[4]=clamp(goal[4]+dy*(1/f-1/z),.05,.95);
      } else goal[3]=goal[4]=.5;
      goal[2]=z;manual();
    },{passive:false});
    element.addEventListener('dblclick',()=>camera('studio'));
    element.addEventListener('keydown',e=>{
      const index={ArrowLeft:0,ArrowRight:0,ArrowUp:1,ArrowDown:1,'+':2,'=':2,'-':2}[e.key];
      if(index===undefined)return;
      e.preventDefault();goal[index]+=(['ArrowLeft','ArrowUp','-'].includes(e.key)?-1:1)*.11;
      goal[1]=clamp(goal[1],0,1.49);goal[2]=clamp(goal[2],.68,6);manual();
    });
    function draw(data,now,force=false,calm=false,spotInfo=null) {
      if(!rig||!element.clientWidth||!element.clientHeight)return;
      let ratio=clamp(window.devicePixelRatio||1,1.45,2.4);
      let W=Math.min(3400,Math.round(element.clientWidth*ratio)),H=Math.round(W*element.clientHeight/element.clientWidth);
      if(W!==element.width||H!==element.height){element.width=W;element.height=H;changed=true}
      if(!force&&!changed&&!data.playing)return;
      changed=false;
      if(view==='follow'&&!drag&&!calm)goal=follow(data,rig.clear);
      if(calm){
        if(pose.some((x,i)=>Math.abs(goal[i]-x)>.0003)){pose=goal.slice();changed=true}
      }else if(!gesture)pose=pose.map((x,i)=>{
        let d=goal[i]-x;
        if(i===0)d=Math.atan2(Math.sin(d),Math.cos(d));
        if(Math.abs(d)<.0003)return goal[i];
        changed=true;return x+d*(drag?.39:.2);
      });
      const [yaw,tilt,zoom,fx,fy]=pose;
      const ca=Math.cos(yaw),sa=Math.sin(yaw),ct=Math.cos(tilt),st=Math.sin(tilt);
      const right=[ca,-sa,0],up=[-sa*ct,-ca*ct,st],eye=[sa*st,ca*st,ct];
      const {width:w,depth:h,clear}=rig;
      const target=[w*fx,h*fy,clear?-14:-10];
      let distance=w*(clear?2.15:2.56),aspect=W/H;
      // Fit the physical bounds at every yaw without clipping a corner on small screens.
      let scale=0,low=Infinity,high=-Infinity,ls=Infinity,rs=-Infinity;
      for(let X of [-.5,.5])for(let Y of [-.5,.5])for(let z of [clear?-80:-38,clear?50:26]){
        let v=[X*w,Y*h,z],f=distance/(distance-dot(v,eye)),ax=f*dot(v,right),ay=f*dot(v,up);
        low=Math.min(low,ay);high=Math.max(high,ay);ls=Math.min(ls,ax);rs=Math.max(rs,ax);
      }
      scale=.512*Math.max(high-low,(rs-ls)/aspect)/zoom;
      const anchor=target.map((q,i)=>q+(right[i]*(rs+ls)+up[i]*(high+low))*.5/zoom);
      const cam=anchor.map((q,i)=>q+eye[i]*distance);
      optics={cam,eye,right,up,distance,scale,aspect};
      const a=data.left,b=data.right;
      const progA=a.track?.duration?clamp((a.sec||0)/a.track.duration,0,1):0;
      const progB=b.track?.duration?clamp((b.sec||0)/b.track.duration,0,1):0;
      const levels=new Float32Array([a.meter,a.gain,a.cut,a.pitch,b.meter,b.gain,b.cut,b.pitch,
         data.master,progA,0,0,data.master*.97,progB,0,0,
         a.mid||0,a.high||0,0,0,b.mid||0,b.high||0,0,0]);
      const key=[data.cross,a.gain,b.gain,a.cut,b.cut,a.mid||0,a.high||0,b.mid||0,b.high||0,a.pitch,b.pitch].map(x=>Math.round(x*250)).join('/');
      if(lastShadow!==key){
        lastShadow=key;
        gl.bindFramebuffer(gl.FRAMEBUFFER,pass);gl.viewport(0,0,size,size/2);gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.useProgram(shadow);
        gl.uniform4fv(cast.live,levels);gl.uniform4f(cast.desk,w,h,rig.travel,rig.cross);
        gl.uniform4f(cast.automation,data.cross*2-1,0,0,0);
        gl.drawElements(gl.TRIANGLES,solid,gl.UNSIGNED_INT,0);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.useProgram(p);
      }
      gl.viewport(0,0,W,H);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniform3fv(uniforms.camera,cam);gl.uniform3fv(uniforms.eye,eye);gl.uniform3fv(uniforms.target,anchor);
      gl.uniform3fv(uniforms.rightAxis,right);gl.uniform3fv(uniforms.upAxis,up);
      gl.uniform4f(uniforms.lens,distance/(scale*aspect),distance/scale,distance,0);
      gl.uniform4f(uniforms.automation,data.cross*2-1,data.left.sec*3.49,data.right.sec*3.49,0);
      const aLive=data.playing&&a.gain>.02?1:0,bLive=data.playing&&b.gain>.02?1:0;
      const aCue=a.item?1:0,bCue=b.item?1:0;
      gl.uniform4f(uniforms.lamps,aLive,bLive,aCue,bCue);
      const sx=spotInfo&&Number.isFinite(spotInfo.x)?spotInfo.x:w*.5;
      const sy=spotInfo&&Number.isFinite(spotInfo.y)?spotInfo.y:h*.5;
      const si=spotInfo?clamp(spotInfo.intensity||0,0,1):0;
      const sm=spotInfo&&spotInfo.manual?1:0;
      gl.uniform4f(uniforms.spot,sx,sy,si,sm);
      gl.uniform4fv(uniforms.live,levels);
      gl.uniform1f(uniforms.motion,calm?0:data.beat);
      if(force||lastLCD<0||now-lastLCD>=50) {
        MixHardware.displays(screens,data,clear,rig.rigId,now);upload(gl,1,screens.canvas,false);lastLCD=now;
      }
      gl.drawElements(gl.TRIANGLES,solid,gl.UNSIGNED_INT,0);
      if(glass) {gl.depthMask(false);gl.drawElements(gl.TRIANGLES,glass,gl.UNSIGNED_INT,solid*4);gl.depthMask(true)}
    }
    return {mount,draw,camera,refresh:()=>{changed=true;lastLCD=-1},get view(){return view}};
  }
  return {init,hit,input};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=MixRig;

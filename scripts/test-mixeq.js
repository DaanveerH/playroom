'use strict';
// Quantitative checks of the three-band EQ shared by LocalAudio.swift and the
// Web Audio graph: complementary low/mid/high one-pole bands, 24 dB maximum
// cut per band, bounded output and smoothing time.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const FS=44100,K_LOW=0.02532,K_TOP=1-Math.exp(-2*Math.PI*2500/FS),ATT=0.937;
const near=(a,b,eps,msg)=>assert.ok(Math.abs(a-b)<=eps,`${msg||''} ${a} vs ${b}`);
function run(samples,cuts={low:0,mid:0,high:0},smooth=0){
  const cL=cuts.low||0,cM=cuts.mid||0,cH=cuts.high||0;
  let low=0,top=0,sL=0,sM=0,sH=0,out=new Float64Array(samples.length);
  for(let i=0;i<samples.length;i++){
    const x=samples[i];
    low+=K_LOW*(x-low);
    top+=K_TOP*(x-top);
    const mid=top-low,high=x-top;
    if(smooth){
      sL+=(cL-sL)*smooth;sM+=(cM-sM)*smooth;sH+=(cH-sH)*smooth;
    }else{sL=cL;sM=cM;sH=cH}
    out[i]=x-low*ATT*sL-mid*ATT*sM-high*ATT*sH;
  }
  return out;
}
function rms(a,from=0){let s=0;for(let i=from;i<a.length;i++)s+=a[i]*a[i];return Math.sqrt(s/(a.length-from))}
function sine(f,seconds){const n=Math.round(FS*seconds),a=new Float64Array(n);for(let i=0;i<n;i++)a[i]=Math.sin(2*Math.PI*f*i/FS);return a}
// Exact discrete-time magnitude of the same recurrence.
function mag(f,cuts={low:0,mid:0,high:0}){
  const w=2*Math.PI*f/FS,zr=Math.cos(w),zi=-Math.sin(w);
  const H=k=>{const dr=1-(1-k)*zr,di=-(1-k)*zi,den=dr*dr+di*di;return {re:k*dr/den,im:-k*di/den}};
  const HL=H(K_LOW),HT=H(K_TOP),HM={re:HT.re-HL.re,im:HT.im-HL.im},HH={re:1-HT.re,im:-HT.im};
  let re=1,im=0;
  for(const [Hc,c] of [[HL,cuts.low||0],[HM,cuts.mid||0],[HH,cuts.high||0]]){re-=ATT*c*Hc.re;im-=ATT*c*Hc.im}
  return Math.hypot(re,im);
}
function gainAt(f,cuts){
  const x=sine(f,Math.max(.4,60/f)),y=run(x,cuts);
  return rms(y,Math.round(x.length*.5))/rms(x);
}
// ---- flat is transparent
for(const f of [20,700,8000,15000])near(gainAt(f,{}),1,0.002,'flat '+f);
// ---- each band changes its own region and is measured against the exact transfer
const cases=[
  ['low',{low:1},20,.20],['low',{low:1},8000,1.02],
  ['mid',{mid:1},700,.55],['mid',{mid:1},20,1.02],
  ['high',{high:1},15000,.35],['high',{high:1},20,1.01],
  ['all',{low:1,mid:1,high:1},20,.10],['all',{low:1,mid:1,high:1},700,.30],['all',{low:1,mid:1,high:1},15000,.20]
];
for(const [name,cuts,f,limit] of cases){
  const g=gainAt(f,cuts),m=mag(f,cuts);
  near(g,m,0.01,`${name}@${f} transfer`);
  assert.ok(g<limit,`${name}@${f} gain ${g.toFixed(3)} < ${limit}`);
}
// Low cut leaves highs nearly alone; high cut leaves lows nearly alone.
assert.ok(gainAt(8000,{low:1})>0.95,'low cut at 8 kHz');
assert.ok(gainAt(20,{high:1})>0.98,'high cut at 20 Hz');
assert.ok(gainAt(20,{mid:1})>0.97,'mid cut at 20 Hz');
// ---- complementary bands reconstruct the input exactly
{
  let low=0,top=0,err=0;const rnd=(i)=>Math.sin(i*12.9898)*43758.5453%1;
  for(let i=0;i<20000;i++){
    const x=(rnd(i)+1)/2*2-1;
    low+=K_LOW*(x-low);top+=K_TOP*(x-top);
    const sum=low+(top-low)+(x-top);
    err=Math.max(err,Math.abs(sum-x));
  }
  assert.ok(err<1e-9,'bands sum to input');
}
// ---- bounded and finite output for bounded input and any cut combination
{
  const rnd=(i)=>((Math.sin(i*7.13)*10000)%1+1)/2;
  const x=new Float64Array(5000);for(let i=0;i<x.length;i++)x[i]=rnd(i)*2-1;
  for(const cuts of [{low:1},{mid:1},{high:1},{low:1,mid:1,high:1},{low:.3,mid:.8,high:.5}]){
    const y=run(x,cuts);let peak=0;for(const v of y){assert.ok(Number.isFinite(v));peak=Math.max(peak,Math.abs(v))}
    assert.ok(peak<=1.5,`bounded peak ${peak}`);
  }
}
// ---- parameter smoothing: ~41 ms time constant, no click on the first sample
{
  const alpha=0.00055,fs=FS;
  let s=0,n63=0,n90=0;
  for(let i=1;i<=Math.round(.3*fs);i++){s+=(1-s)*alpha;if(!n63&&s>=1-Math.exp(-1))n63=i;if(!n90&&s>=.9)n90=i}
  near(n63*alpha,1,0.02,'63% time constant');
  const tau=1/(alpha*fs);near(n63/fs,tau,0.002,'t63');near(n90/fs,Math.log(10)*tau,0.005,'t90');
  const x=sine(20,.5),flat=run(x,{}),smooth=run(x,{low:1},alpha);
  assert.ok(Math.abs(smooth[0]-flat[0])<1e-4,'first sample does not jump');
  assert.ok(Math.abs(smooth[100]-flat[100])<Math.abs(smooth[smooth.length-1]-flat[smooth.length-1]),'eases in');
}
// ---- both engines use the same coefficients and band split
{
  const root=path.join(__dirname,'..');
  const swift=fs.readFileSync(path.join(root,'LocalAudio.swift'),'utf8');
  const web=fs.readFileSync(path.join(root,'web','mixaudio.js'),'utf8');
  assert.ok(swift.includes('static let kLow: Float = 0.02532'));
  assert.ok(swift.includes('2500 / 44_100'));
  assert.ok(swift.includes('midCut = nextMid * 0.937'));
  assert.ok(swift.includes('case "mid"')&&swift.includes('case "high"'));
  assert.ok(web.includes('180/ctx.sampleRate')&&web.includes('2500/ctx.sampleRate'));
  assert.ok(web.includes('midCut')&&web.includes('highCut'));
  assert.ok(web.includes("control==='mid'||control==='high'"));
}
console.log('mix eq: complementary 3-band transfer, quantitative attenuation, bounds and smoothing passed');

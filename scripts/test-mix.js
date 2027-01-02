'use strict';
// Optional test of the browser-independent scheduler using only Node built-ins.
const assert=require('node:assert/strict');
const plan=require('../web/mixplan.js');
const near=(a,b,epsilon=1e-5)=>assert.ok(Math.abs(a-b)<epsilon,`${a} vs ${b}`);
function track(i,duration=54,bpm=120){
  const signature={tones:Array.from({length:12},(_,j)=>+(i%12===j)),
    bass:.4+(i%5)*.1,bright:.1+i*.019,level:-26+i};
  return {key:'k'+i,id:i,duration,bpm,offset:.12,trim:1,wave:[.5,.8,.4],colours:[signature,signature]};
}
const q=[track(0),track(1),track(2)];
assert.throws(()=>plan.make([],plan.style('km')));
assert.throws(()=>plan.make([track(1,1),q[0]],plan.style('me')));
assert.throws(()=>plan.order([{},{}],plan.style('rampa')));
assert.equal(plan.style('km',{km:{bpm:129,sets:2}}).profile,null);
assert.equal(plan.style('km',{km:{bpm:123.55,sets:3}}).bpm,123.6);
let grids=0;
for(const key of Object.keys(plan.presets)){
  const p=plan.style(key);
  for(let n=2;n<=12;n++){
    const songs=Array.from({length:n},(_,i)=>track(i,[12,16.1,28,54,216,600][(n+i)%6],100+(i*7)%37));
    const before=songs.map(t=>t.id);
    const ids=plan.order(songs,p);
    assert.deepEqual(ids,plan.order(songs,p));
    assert.deepEqual(ids.slice().sort((a,b)=>a-b),before);
    assert.deepEqual(songs.map(t=>t.id),before);
    for(const short of [true,false]){
      const set=plan.make(songs,p,short);
      assert.equal(set.transitions.length,n-1);
      assert.equal(plan.voices(set,set.duration).length,0);
      for(const [i,item] of set.items.entries()){
        assert.equal(item.channel,i%2);
        near(item.start/set.bar,Math.round(item.start/set.bar));
        assert.ok(item.offset+(item.end-item.start)*item.rate<=item.track.duration);
        if(i>=2)assert.ok(item.start>=set.items[i-2].end);
        for(const point of item.auto){
          assert.ok(point[1]>=0&&point[1]<=1&&point[2]>=0&&point[2]<=1);
        }
      }
      for(const t of set.transitions){
        near((t.end-t.start)/set.bar,t.bars);
        for(const x of [0,.1,.4,.5,.9,1]){
          const time=plan.timeForCross(set,t,x);
          const frame=plan.frame(set,time,true);
          near(frame.cross,x);
          if(x>0&&x<1)near(frame.left.gain**2+frame.right.gain**2,1,.002);
          for(const v of plan.voices(set,time)){
            assert.ok(v.start>=time&&v.end>v.start);
            assert.ok(v.offset+(v.end-v.start)*v.rate<=v.track.duration);
            assert.ok(v.auto.length>=2);
            near(v.auto[0][0],v.start);
            near(v.auto[v.auto.length-1][0],v.end);
            near(v.auto[0][1],0);
            for(let i=1;i<v.auto.length;i++)assert.ok(v.auto[i][0]>=v.auto[i-1][0]);
          }
        }
      }
      grids++;
    }
  }
}
console.log(grids+' mixed queues across four profiles passed');

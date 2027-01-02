'use strict';
// Offline regression for the narrow-width deck pad rules in mix.css. Actual
// viewport geometry is also checked in the Chrome harness at 320/360/390 and
// desktop; this keeps the rules from silently regressing in Node-only runs.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const css=fs.readFileSync(path.join(__dirname,'..','web','mix.css'),'utf8');
function block(header,need=''){
  let start=-1,from=0;
  for(;;){
    const at=css.indexOf(header,from);if(at<0)break;
    let depth=0,open=css.indexOf('{',at),end=-1;
    for(let i=open;i<css.length;i++){
      if(css[i]==='{')depth++;
      else if(css[i]==='}'&&--depth===0){end=i;break}
    }
    if(need&&!css.slice(open,end).includes(need)){from=at+header.length;continue}
    start=at;break;
  }
  assert.ok(start>=0,'missing '+header+(need?' with '+need:''));
  let depth=0,at=css.indexOf('{',start);
  for(let i=at;i<css.length;i++){
    if(css[i]==='{')depth++;
    else if(css[i]==='}'&&--depth===0)return css.slice(at,i+1);
  }
  throw Error('unclosed '+header);
}
const narrow=block('@container frame (max-width:620px)','.pads');
assert.ok(/\.pads\{flex:1 1 100%;justify-content:space-between/.test(narrow),'narrow pads must take their own row');
assert.ok(/\.pad\{width:32px;height:32px;min-height:32px\}/.test(narrow),'narrow pads keep 32 px touch targets');
assert.ok(/\.deckControlRow\{grid-template-columns:1fr\}/.test(narrow));
assert.ok(/\.deckControlMain\{flex-wrap:wrap/.test(narrow));
// 8 pads at 32 px with 2 px gaps fit the narrowest content column (320 - 24 margin).
const pads=8*32+7*2,content320=320-2*12,content360=360-2*17,content390=390-2*17;
assert.ok(pads<=content320&&pads<=content360&&pads<=content390,`pads ${pads} must fit 320/360/390`);
// Intermediate two-column widths (621-1100): pads take their own row inside each column.
const mid=block('@container frame (max-width:1100px)','.pads');
assert.ok(/\.pads\{flex:1 1 100%;justify-content:space-between/.test(mid),'621-1100 px pads must not overflow their column');
const col621=((621-2*23)-22)/2;
assert.ok(pads<=col621,`pads ${pads} must fit a 621 px two-column deck (${col621})`);
// Touch targets stay at least 32 px.
assert.ok(/\.pad\{width:32px;height:32px;min-height:32px\}/.test(css));
assert.ok(/\.deckBtn\{height:32px/.test(css));
assert.ok(/\.resumeBtn\{height:32px;min-height:32px/.test(css));
assert.ok(/\.automix input\[type=range\]\{height:32px\}/.test(css));
// Short screens stay inside the viewport without hiding overflow.
assert.ok(css.includes('@container frame (max-height:700px)'));
const short=block('@container frame (max-height:600px)','.automixStrip');
assert.ok(/\.automixStrip\{display:none\}/.test(short),'very short screens drop the strip rather than clip');
const h700=block('@container frame (max-height:700px)','.automixStrip');
assert.ok(/\.automixStrip\{height:36px\}/.test(h700));
assert.ok(/\.automixReadout\{display:none\}/.test(h700));
console.log('mix layout: narrow pad wrapping, 32 px targets and short-screen rules passed');

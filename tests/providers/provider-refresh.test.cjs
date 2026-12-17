'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../../build/app/providers/provider-refresh.cjs');
test('a stalled provider can neither delay the next check for another nor update a replaced schedule',async()=>{
 const slow=Promise.withResolvers(),published=[];
 let n=0;
 const cycle=create({read:name=>name==='Gemini'?slow.promise:++n,receive:(name,raw)=>published.push([name,raw])});
 const first=cycle.poll('Gemini');
 assert.equal(first,cycle.poll('Gemini'));
 await cycle.poll('Claude');
 await cycle.poll('Claude');
 assert.deepEqual(published,[['Claude',1],['Claude',2]]);
 cycle.stop();
 slow.resolve('stale');
 await first;
 assert.deepEqual(published,[['Claude',1],['Claude',2]]);
});
test('manual checks take precedence even when a previous local poll completes last',async()=>{
 const slow=Promise.withResolvers(),published=[];
 const cycle=create({read:(_,manual)=>manual?'manual':slow.promise,receive:(_,raw)=>published.push(raw)});
 const scheduled=cycle.poll('Codex');
 await cycle.poll('Codex',true);
 slow.resolve('earlier');
 await scheduled;
 assert.deepEqual(published,['manual']);
});
test('a rejected check reports a missing reading and allows recovery',async()=>{
 let fail=true;
 const seen=[];
 const cycle=create({read:async()=>{if(fail)throw Error('timeout');return 10},receive:(_,raw)=>seen.push(raw)});
 await cycle.poll('Claude');
 fail=false;
 await cycle.poll('Claude');
 assert.deepEqual(seen,[null,10]);
});

test('one click checks every selected provider once, including during a partial failure',async()=>{
 const delayed=Promise.withResolvers(),seen=[],batches=[];
 const refresh=require('../../build/app/providers/provider-refresh.cjs').batch({
  selected:()=>['Codex','Gemini','Claude'],
  check(name){seen.push(name);if(name==='Codex')return delayed.promise;if(name==='Gemini')throw Error('Unavailable');return true},
  changed:report=>batches.push(report)
 });
 const one=refresh.run();
 assert.equal(one,refresh.run());
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(seen,['Codex','Gemini','Claude']);
 assert.equal(refresh.state.busy,true);
 assert.equal(refresh.run(),one);
 delayed.resolve(true);
 await one;
 assert.equal(refresh.state.busy,false);
 assert.deepEqual(refresh.state.failed,['Gemini']);
 assert.equal(batches.length,2);
 await refresh.run();
 assert.equal(seen.length,6);
});
test('changing settings discards completion of the old batch without refreshing deselected providers',async()=>{
 const delayed=Promise.withResolvers(),seen=[],reports=[];
 const api=require('../../build/app/providers/provider-refresh.cjs').batch({selected:()=>['Claude'],check:n=>{seen.push(n);return delayed.promise},changed:r=>reports.push(r)});
 const a=api.run();
 await new Promise(resolve=>setImmediate(resolve));
 api.stop();delayed.resolve(false);await a;
 assert.deepEqual(seen,['Claude']);
 assert.equal(reports.length,1);
 assert.equal(api.state,null);
});

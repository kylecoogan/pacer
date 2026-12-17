'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{create}=require('../../build/app/providers/manual-refresh.cjs'),Controls=require('../../build/app/strip/check-controls.js');
const first=new Date(Date.now()-60000).toISOString(),second=new Date().toISOString();
const claude=(at=first,running=false)=>({source:{receivedAt:at},access:{numeric:true},reader:{sessionRunning:running}});
const codex=(at=first)=>({lastSuccess:at,error:null});
test('Same-provider clicks share one bounded request; providers run independently',async()=>{
 let finishCodex,finishClaude;const calls=[];
 const c=create({read:async port=>port===4317?codex():claude(),request:name=>{calls.push(name);return new Promise(resolve=>{if(name==='Codex')finishCodex=resolve;else finishClaude=resolve;});}});
 const a=c.check('Codex'),b=c.check('Codex'),d=c.check('Claude');assert.equal(a,b);await new Promise(r=>setImmediate(r));assert.deepEqual(calls,['Codex','Claude']);assert.equal(c.states.Codex.state,'checking');assert.equal(c.states.Claude.state,'checking');
 finishCodex({status:200,raw:codex(second)});await a;assert.equal(c.states.Codex.state,'success');assert.equal(c.busy('Claude'),true);finishClaude({status:200,raw:claude(second)});await d;assert.equal(c.states.Claude.state,'success');assert.equal(c.busy('Claude'),false);
});
test('Manual Claude check joins an active scheduled reader without another POST',async()=>{
 let reads=0,posts=0;const c=create({read:async()=>++reads===1?claude(first,true):claude(second),request:async()=>{posts++;},wait:async()=>{}});
 await c.check('Claude');assert.equal(posts,0);assert.equal(c.states.Claude.observedAt,second);
});
test('Codex rate-limit during scheduled read waits for genuine new success',async()=>{
 let reads=0;const c=create({read:async()=>++reads===1?codex():codex(second),request:async()=>({status:429,raw:codex()}),wait:async()=>{}});await c.check('Codex');assert.equal(c.states.Codex.state,'success');
});
test('Identical quota percentages with newer receipt are a real successful check',async()=>{
 const before={...claude(),windows:[{remaining:50}]},after={...claude(second),windows:[{remaining:50}]};const c=create({read:async()=>before,request:async()=>({status:200,raw:after})});assert.equal(await c.check('Claude'),after);assert.equal(c.states.Claude.state,'success');
});
test('Unchanged receipt cannot be claimed as a new Claude reading',async()=>{
 const c=create({read:async()=>claude(),request:async()=>({status:200,raw:claude()})});assert.equal(await c.check('Claude'),null);assert.equal(c.states.Claude.state,'error');assert.match(c.states.Claude.message,/saved reading kept/);
});
test('Known sign-in gate surfaces distinctly and leaves data ownership to the store',async()=>{
 const updates=[];const raw={...claude(),access:{numeric:false},reader:{sessionRunning:false,actionRequired:'sign-in'}};const c=create({read:async()=>claude(),request:async()=>({status:200,raw}),onStatus:(name,value)=>updates.push({name,value})});await c.check('Claude');assert.equal(c.states.Claude.message,'Sign-in required');assert.equal(updates[0].value,raw);
});
test('Paused provider does not refresh or affect the other provider',async()=>{
 let posts=0;const c=create({read:async()=>({...claude(),paused:true}),request:async()=>{posts++;}});await c.check('Claude');assert.equal(posts,0);assert.equal(c.states.Claude.message,'Collection paused');assert.equal(c.states.Codex,undefined);
});
test('Unavailable local collector fails clearly and releases the lock for retry',async()=>{
 const c=create({read:async()=>null});await c.check('Codex');assert.equal(c.states.Codex.message,'Local collector unavailable');assert.equal(c.busy('Codex'),false);
});
test('Sparse or stalled collector times out without inventing fresh data',async()=>{
 let time=0;const c=create({now:()=>time,timeout:1000,wait:async ms=>{time+=ms;},read:async()=>claude(first,true)});await c.check('Claude');assert.equal(c.states.Claude.state,'error');assert.match(c.states.Claude.message,/Still waiting/);
});
test('Unexpected local request error releases provider for a later check',async()=>{
 let count=0;const c=create({read:async()=>codex(),request:async()=>{if(count++===0)throw new Error('Local collector unavailable');return {status:200,raw:codex(second)};}});await c.check('Codex');assert.equal(c.busy('Codex'),false);await c.check('Codex');assert.equal(c.states.Codex.state,'success');
});
test('A transient status timeout after collection starts retries GET without another collection',async()=>{
 let reads=0,posts=0;const options=[];const c=create({read:async(_port,settings)=>{options.push(settings);return ++reads===1?claude(first,true):reads===2?null:claude(second);},request:async()=>{posts++;},wait:async()=>{}});
 await c.check('Claude');assert.equal(posts,0);assert.equal(reads,3);assert.equal(c.states.Claude.state,'success');assert.equal(options.every(o=>o.timeout>3000&&o.timeout<=15000),true);
});
test('Unknown provider names cannot cause requests',async()=>{
 let calls=0;const c=create({read:async()=>{calls++;}});await c.check('Other');await c.check('__proto__');assert.equal(calls,0);
});
test('Individual provider messages stay accessible and safely escaped without duplicating the shared refresh button',()=>{
 const idle=Controls.html('Codex',{}),busy=Controls.html('Claude',{Claude:{state:'checking',message:'Checking…'}}),error=Controls.html('Claude',{Claude:{state:'error',message:'<bad>'}});
 assert.doesNotMatch(idle+busy+error,/<button|data-check-provider/);assert.match(busy,/aria-busy="true"/);assert.match(busy,/role="status" aria-live="polite"/);assert.match(error,/&lt;bad&gt;/);assert.doesNotMatch(error,/<bad>/);
});

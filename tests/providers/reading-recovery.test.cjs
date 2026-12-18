'use strict';
// Pacer reads again by itself after a failed check or sleep, without hurrying the official tools.
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../../build/app/providers/reading-recovery.cjs');
const minute=60000,start=Date.parse('2026-10-05T18:00:00Z');
const row=(state,read,extra={})=>({name:'Claude',collection:{state,sourceObservedAt:new Date(read).toISOString(),...extra}});
function recovery(answers=[]){
 let time=start;
 const forced=[],published=[];
 const r=create({now:()=>time,wait:async ms=>{time+=ms},
  force:async name=>{forced.push([name,time]);return answers.length?answers.shift():{}},
  status:async()=>answers.shift()??null,publish:(name,answer)=>published.push(answer)});
 return {...r,forced,published,at:t=>{time=t}};
}
// Polls every 15 seconds and returns the minutes at which reads started.
async function poll(r,minutes,state){
 for(let t=0;t<=minutes*minute;t+=15000){r.at(start+t);if(r.tick([state(start+t)]).length)await r.renew('Claude')}
 return r.forced.map(([,at])=>(at-start)/minute);
}
test('a failed check is retried 1, 2, 4 and 9 minutes later, well before the 15-minute limit',async()=>{
 assert.deepEqual(await poll(recovery(),14,()=>row('error',start)),[1,2,4,9,14]);
 assert.deepEqual(await poll(recovery(),4,()=>row('offline',start)),[1,2,4]);
});
test('a good, recent reading starts no extra read',async()=>{
 assert.deepEqual(await poll(recovery(),30,t=>row('connected',t-5*minute)),[]);
});
test('an overdue reading is read at once, and waking up ends an earlier wait',async()=>{
 const r=recovery();
 assert.deepEqual(r.tick([row('connected',start-60*minute)]),['Claude']);
 await r.renew('Claude');
 r.at(start+15000);assert.deepEqual(r.tick([row('error',start-60*minute)]),[],'no tight loop');
 r.wake();assert.deepEqual(r.tick([row('error',start-60*minute)]),['Claude']);
});
test('a paused collector or an expired sign-in is left to the normal schedule',async()=>{
 for(const state of [row('paused',start-60*minute),row('error',start-60*minute,{code:'sign-in'}),row('error',start-60*minute,{actionRequired:'sign-in'})])
  assert.deepEqual(await poll(recovery(),10,()=>state),[]);
});
test('a slow read is followed to its end; one that never ends stops after its limit and publishes nothing',async()=>{
 const busy={reader:{sessionRunning:true}},done={reader:{sessionRunning:false}};
 const slow=recovery([busy,busy,busy,done]);
 await slow.renew('Claude');assert.deepEqual(slow.published,[done]);assert.equal(slow.busy('Claude'),false);
 const stuck=recovery(Array(500).fill(busy));
 await stuck.renew('Claude');assert.deepEqual(stuck.published,[]);assert.equal(stuck.busy('Claude'),false);
});
test('each provider has one read at a time, and a failure does not throw',async()=>{
 let calls=0;
 const r=create({force:async()=>{calls++;throw Error('failed')},status:async()=>null,publish(){}});
 await Promise.all([r.renew('Codex'),r.renew('Codex')]);
 assert.equal(calls,1);
});

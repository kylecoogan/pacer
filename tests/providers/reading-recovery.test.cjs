'use strict';
// Pacer reads again by itself after a failed check or sleep, without hurrying the official tools.
const test=require('node:test'),assert=require('node:assert/strict');
const {create,forAgent}=require('../../build/app/providers/reading-recovery.cjs');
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
test('setting the clock back does not delay the next try',async()=>{
 const r=recovery(),old=start-120*minute;
 await poll(r,2,()=>row('error',start));
 const count=r.forced.length;
 for(const at of [old,old+minute]){r.at(at);if(r.tick([row('error',old-minute)]).length)await r.renew('Claude')}
 assert.equal(r.forced.length,count+1);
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
test('agents cannot restart a collector more often than the app itself does',async()=>{
 const Sources=require('../../build/app/providers/sources.cjs'),launched=[];
 let time=start,reads=0;
 const manager=Sources.create({config:{Claude:'C:\\pacers\\ClaudePacer-v0.3.exe'},reachable:async()=>false,running:async()=>false,exists:()=>true,launch:async f=>{launched.push(f)},now:()=>time});
 const renew=forAgent({renew:async name=>{reads++;manager.observe(name,false)},offline:()=>true,
  relaunch:name=>manager.recover([name]),answers:async()=>false,wait:async()=>{}});
 for(let i=0;i<60;i++){time+=minute;await renew('Claude')}
 assert.equal(launched.length,Sources.MAX_RECOVERY_CHECKS);
 assert.ok(reads>=60);
 manager.observe('Claude',true);
 for(let i=0;i<3;i++){time+=6*minute;await renew('Claude')}
 assert.ok(launched.length>Sources.MAX_RECOVERY_CHECKS,'an answer from the collector resets the count');
});
// What an agent request does to a collector that has stopped. Each step is written down in order.
function waiting(options={}){
 const steps=[];
 return {steps,renew:forAgent({renew:async()=>{steps.push('read')},offline:()=>true,
  relaunch:async()=>{steps.push('restart');return [{state:'starting'}]},save:()=>{steps.push('save')},
  answers:async()=>true,quitting:()=>false,wait:async()=>{},...options})};
}
test('a status file that cannot be written does not stop the second read after a restart',async()=>{
 const good=waiting();await good.renew('Claude');
 assert.deepEqual(good.steps,['read','restart','save','read']);
 const full=waiting({save(){throw Error('disk full')}});await full.renew('Claude');
 assert.deepEqual(full.steps,['read','restart','read']);
});
test('an agent request does not restart or read a collector while the app quits',async()=>{
 let quitting=true;
 const before=waiting({quitting:()=>quitting});await before.renew('Claude');
 assert.deepEqual(before.steps,['read']);
 quitting=false;
 let asked=0;
 const during=waiting({quitting:()=>quitting,answers:async()=>{asked++;quitting=true;return false}});await during.renew('Claude');
 assert.equal(asked,1);
 assert.deepEqual(during.steps,['read','restart','save'],'no second read, and no more waiting');
});
test('the app tells both restart paths that it is quitting',()=>{
 // main.cjs needs Electron, so this reads its text.
 const main=require('node:fs').readFileSync(require.resolve('../../build/app/main.cjs'),'utf8');
 for(const call of [/Sources\.create\(\{[^\n]*quitting:\(\)=>quitting/,/\.forAgent\(\{[\s\S]{0,600}?quitting:\(\)=>quitting/])assert.match(main,call);
});

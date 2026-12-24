'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Setup=require('../../build/app/settings/setup.cjs'),Sources=require('../../build/app/providers/sources.cjs');
test('Pacer distinguishes a missing CLI from signing in and collecting usage',()=>{
 assert.equal(Setup.classify('Claude',{access:{numeric:false},reader:{state:'missing-runtime',sessionRunning:false}}),'unavailable');
 assert.equal(Setup.classify('Claude',{reader:{state:'starting',sessionRunning:true}}),'waiting');
 assert.equal(Setup.classify('Codex',{error:'Codex executable not found'}),'unavailable');
 assert.equal(Setup.classify('Claude',{access:{actionRequired:'sign-in'}}),'signin');
 assert.equal(Setup.classify('Claude',{reader:{state:'user-action',actionRequired:'setup'}}),'setup');
});
test('first launch detects optional tools without running them or relying on account data',async()=>{
 for(const name of Setup.names){
  const calls=[];
  const detect=Setup.discovery({installed:()=>true,read:async(...args)=>{calls.push(args);return {paused:true}}});
  assert.equal(await detect(name,false,false),'detected');
  assert.deepEqual(calls,[]);
  assert.equal(await detect(name,true,false),'paused');
  assert.deepEqual(calls,[[name,true]]);
  assert.equal(await detect(name,false,true),'paused');
  assert.deepEqual(calls.at(-1),[name,false]);
  const missing=Setup.discovery({installed:()=>false,read:()=>{throw Error('unexpected read')}});
  assert.equal(await missing(name,true,false),'unavailable');
 }
});
test('explicit retry can start a failed or stopped collector after the program becomes available',async()=>{
 let running=false,count=0;
 const src=Sources.create({config:{Codex:'C:\\Pacer\\CodexPace.exe'},exists:()=>true,reachable:async()=>false,running:async()=>running,launch:async()=>{count++;if(count===1)throw Error('missing-runtime');running=true}});
 await src.ensure(['Codex']);await src.ensure(['Codex']);
 assert.equal(count,1);
 await src.retry('Codex');
 assert.equal(count,2);
 await src.retry('Codex');
 assert.equal(count,2);
 running=null;await src.retry('Codex');
 assert.equal(count,2);
});
test('a simultaneous manual retry and process launch cannot run a second copy',async()=>{
 let n=0;
 const start=Promise.withResolvers();
 const src=Sources.create({config:{Codex:'C:\\Pacer\\CodexPace.exe'},exists:()=>true,reachable:async()=>false,running:async()=>false,launch:async()=>{n++;await start.promise}});
 const run=src.ensure(['Codex']),again=src.retry('Codex');
 start.resolve();await Promise.all([run,again]);assert.equal(n,1);
});
test('preview starts with new-user defaults and cannot inherit live clients, credentials or keys',()=>{
 const a=Setup.defaults(),b=Setup.defaults();
 assert.deepEqual(a,Setup.load('missing-setup-qa-file'));
 assert.equal(a.completed,false);
 assert.deepEqual(a.shortcuts,{peek:'',toggle:''});
 assert.deepEqual(a.agents.clients,[]);
 assert.equal(a.agents.enabled,false);
 a.schedule.weekdayWeights.fill(0);
 assert.deepEqual(b.schedule.weekdayWeights,Array(7).fill(1));
});

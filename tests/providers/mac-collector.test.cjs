'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {PassThrough} = require('node:stream');
const {EventEmitter} = require('node:events');
const {Store} = require('../../build/app/providers/provider-readings.cjs');
const {create} = require('../../collectors/mac/mac-collector.cjs');
const now = Date.parse('2026-10-05T18:00:00Z');
function fixture(onStart, options={}) {
  const calls=[];
  const adapter=create({now:()=>now, settleMs:1, timeoutMs:2000, ...options,
    spawnProcess(file,args,opts){
      const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.killed=true}});
      calls.push({file,args,opts,proc});
      onStart(proc);
      return proc;
    }});
  return {...adapter,calls};
}
function rpc(result) {
  return proc=>proc.stdin.on('data',chunk=>{
    const {method,id}=JSON.parse(chunk);
    if(id) proc.stdout.write(JSON.stringify({id,...(method==='initialize'?{result:{}}:result)})+'\n');
  });
}
const quota=(used=25)=>({result:{rateLimits:{limitId:'codex',limitName:'PRIVATE',
  secondary:{usedPercent:used,windowDurationMins:10080,resetsAt:now/1000+3*86400}},
  rateLimitResetCredits:{availableCount:2,details:['PRIVATE']}}});
test('Codex only initializes and reads official limits, strips identity and opaque details',async()=>{
  const methods=[], f=fixture(proc=>{
    proc.stdin.on('data',s=>methods.push(JSON.parse(s).method));
    rpc(quota())(proc);
  });
  const raw=await f.read('Codex');
  assert.deepEqual(methods,['initialize','initialized','account/rateLimits/read']);
  assert.doesNotMatch(JSON.stringify(raw),/PRIVATE/);
  assert.equal(raw.snapshot.result.rateLimitResetCredits.availableCount,2);
  const {model}=new Store({weekdayWeights:true}).update('Codex',raw,now);
  assert.equal(model.weeklyRemaining,75);
  assert.equal(model.usedToday,0);
  assert.ok(f.calls[0].proc.killed);
});

const usage=['Current session','19% used','Resets 1:40pm (America/Los_Angeles)','',
  'Current week (all models)','69% used','Resets Oct 10, 4:59am (America/Los_Angeles)','',
  'Current week (Fable)','100% used','Resets Oct 10, 4:59am (America/Los_Angeles)'].join('\r\n');
function terminal(screen,writes=[]){
  return proc=>{
    proc.stdin.on('data',chunk=>{
      writes.push(String(chunk));
      if(String(chunk)==='/usage\r') proc.stdout.write('\x1b[2J\x1b[H'+screen);
    });
    proc.stdout.write('Claude Code v2.1.1 PRIVATE\r\nplan mode on');
  };
}
test('Claude uses only /usage and emits weekly, session and Fable with UTC resets',async()=>{
  const writes=[], f=fixture(terminal(usage,writes));
  const raw=await f.read('Claude');
  assert.deepEqual(writes,['/usage\r']);
  assert.equal(f.calls[0].file,'/bin/sh');
  assert.match(f.calls[0].args[1],/cat; kill 0; \} \| \{ \/usr\/bin\/script -q \/dev\/null/);
  assert.equal(f.calls[0].opts.detached,true,'The shell line stops its own group, which must not be Pacer’s');
  assert.doesNotMatch(JSON.stringify(raw),/PRIVATE|displayedReset/);
  assert.equal(raw.windows.length,3);
  const {model}=new Store({weekdayWeights:true}).update('Claude',raw,now);
  assert.equal(model.weeklyRemaining,31);
  assert.equal(model.sessionRemaining,81);
  assert.equal(model.sessionResetAt,'2026-10-05T20:40:00.000Z');
  assert.equal(model.usedToday,0);
});
test('interactive login requires action without typing or leaking terminal content',async()=>{
  const writes=[], f=fixture(p=>{
    p.stdin.on('data',s=>writes.push(String(s)));
    p.stdout.write('Claude Code v2.1.1 plan mode on Not logged in PRIVATE');
  });
  const raw=await f.read('Claude');
  assert.deepEqual(writes,[]);
  assert.equal(new Store().update('Claude',raw,now).model.collection.actionRequired,'sign-in');
  assert.doesNotMatch(JSON.stringify(raw),/PRIVATE/);
});

test('cached usage and malformed weekly reads never replace a Store receipt',async()=>{
  const store=new Store(), f=fixture(terminal(usage));
  store.update('Claude',await f.read('Claude'),now);
  for(const screen of ['Showing last-known usage\r\n'+usage,usage.split('Current week')[0],usage.replace('69% used','-69% used')]){
    const bad=fixture(terminal(screen),{timeoutMs:450});
    const {model}=store.update('Claude',await bad.read('Claude'),now+500);
    assert.equal(model.collection.state,'error');
    assert.equal(model.weeklyRemaining,null);
    assert.equal(model.collection.sourceObservedAt,new Date(now).toISOString());
  }
});
test('concurrent calls coalesce, close cancels, unsupported names never launch',async()=>{
  const f=fixture(()=>{});
  assert.equal(await f.read('Other'),null);
  const pending=[f.read('Claude'),f.read('Claude',true),f.read('Codex')];
  assert.equal(f.calls.length,2);
  f.close();
  assert.deepEqual(await Promise.all(pending),[null,null,null]);
  assert.ok(f.calls.every(c=>c.proc.killed));
  assert.equal(await f.read('Claude'),null);
});
test('manual retry bypasses failure cache and no raw RPC errors escape',async()=>{
  let n=0;
  const f=fixture(p=>rpc(n++?quota():{error:{code:401,message:'PRIVATE'}})(p));
  const failed=await f.read('Codex');
  assert.equal(failed.actionRequired,'sign-in');
  assert.doesNotMatch(JSON.stringify(failed),/PRIVATE/);
  await f.read('Codex');
  assert.equal(n,1);
  assert.ok((await f.read('Codex',true)).automatic);
  assert.equal(n,2);
});
test('daily baseline survives restart and damaged records cannot renew it',async t=>{
  const fs=require('node:fs');
  let disk,staged;
  t.mock.method(fs,'writeFileSync',(file,value)=>{staged=value;});
  t.mock.method(fs,'renameSync',()=>{disk=staged;});
  t.mock.method(fs,'readFileSync',()=>{if(!disk)throw Object.assign(Error(),{code:'ENOENT'});return disk;});
  const one=fixture(rpc(quota()),{data:'/fixtures'});
  await one.read('Codex');
  one.close();
  assert.doesNotMatch(disk,/PRIVATE/);
  const two=fixture(rpc(quota(29)),{data:'/fixtures',now:()=>now+60000});
  const raw=await two.read('Codex');
  assert.equal(new Store({weekdayWeights:true}).update('Codex',raw,now+60000).model.usedToday,4);
  disk='{';
  const broken=fixture(rpc(quota()),{data:'/fixtures'});
  assert.match((await broken.read('Codex')).error,/unreadable/);
  assert.equal(broken.calls.length,0);
});

test('invalid Codex allowance cannot replace good readings or persist secrets',async()=>{
  for(const value of [Infinity,-1,'25']){
    const f=fixture(rpc(quota(value)));
    const raw=await f.read('Codex');
    assert.ok(raw.error);
    assert.equal(raw.lastSuccess,undefined);
    assert.doesNotMatch(JSON.stringify(raw),/PRIVATE/);
  }
});
test('hung CLI and failed launches resolve safely, without diagnostics or credentials',async()=>{
  for(const name of ['Codex','Claude']){
    const hung=fixture(()=>{},{timeoutMs:10});
    const raw=await hung.read(name);
    assert.ok(hung.calls[0].proc.killed);
    assert.equal(new Store().update(name,raw,now).model.weeklyRemaining,null);
    assert.deepEqual(hung.calls[0].opts.stdio,['pipe','pipe','ignore']);
    assert.ok(!Object.keys(hung.calls[0].opts.env).some(k=>/KEY|TOKEN|PASSWORD/.test(k)));
    const broken=fixture(p=>queueMicrotask(()=>p.emit('error',Error('PRIVATE'))));
    assert.doesNotMatch(JSON.stringify(await broken.read(name)),/PRIVATE/);
  }
});
test('Codex adapter rejects unsupported multi-month durations before pacing',async()=>{
  const bad=quota();
  bad.result.rateLimits.secondary.windowDurationMins=33*1440;
  bad.result.rateLimits.secondary.resetsAt=now/1000+86400;
  assert.ok((await fixture(rpc(bad)).read('Codex')).error);
});
test('Mac Codex cache ends at the weekly boundary, even one second after the last poll',async()=>{
 let clock=now;
 const f=fixture(proc=>{
  const q=quota(clock===now?97:2);
  q.result.rateLimits.secondary.resetsAt=now/1000+1+(clock===now?0:7*86400);
  rpc(q)(proc);
 },{now:()=>clock});
 assert.equal((await f.read('Codex')).pace[0].remaining,3);
 await f.read('Codex');assert.equal(f.calls.length,1);
 clock+=1000;
 assert.equal((await f.read('Codex')).pace[0].remaining,98);
 assert.equal(f.calls.length,2);f.close();
});

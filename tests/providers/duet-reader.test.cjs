'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const iso=ms=>new Date(ms).toISOString();
const now=new Date(2026,11,16,12,45).getTime(),reset=new Date(2026,11,19,4,0).getTime();
const sample={kind:'read',usedCents:1234,limitCents:50000,day:6,hour:4,minute:0};
function fixture(overrides={}){
 let at=now,allowed=true,reads=0,saved=null,note=0,input=sample;
 const api=()=>require('../../build/app/providers/duet-reader.cjs').create({now:()=>at,read:async()=>{reads++;return input},enabled:()=>allowed,
   load:()=>saved,save:value=>{saved=value},changed:()=>note++,...overrides});
 return {source:api(),restart:api,set:x=>input=x,time:t=>at=t,enable:on=>allowed=on,count:()=>reads,changes:()=>note,stored:()=>saved};
}
test('read independent USD credit from the signed Claude Desktop Usage screen and preserve the original timestamp',async()=>{
 const f=fixture();
 await f.source.poll();const d=f.source.view();
 assert.equal(d.source,'claude-desktop');assert.equal(d.status,'fresh');assert.equal(d.remainingCents,48766);assert.equal(d.resetAt,iso(reset));
 assert.equal(f.changes(),1);
 await f.source.poll();assert.equal(f.count(),1);
 f.time(now+100000);await f.source.poll();assert.equal(f.source.view().observedAt,d.observedAt);
 f.time(now+16*60000);await f.source.poll();assert.equal(f.source.view().status,'stale');
 f.set({...sample,usedCents:1834});await f.source.poll(true);
 assert.equal(f.source.view().remainingCents,48166);assert.equal(f.source.view().status,'fresh');
 f.set({kind:'closed'});await f.source.poll(true);assert.equal(f.source.view().status,'stale');
 assert.equal(f.restart().view().status,'stale');
 f.time(reset+100);f.set({...sample,usedCents:1834});await f.source.poll(true);
 assert.equal(f.source.view().remainingCents,null,'A frozen screen must not roll a previous balance into a new week');
 f.set({...sample,usedCents:0});await f.source.poll(true);assert.equal(f.source.view().remainingCents,50000);
 f.set({kind:'absent'});await f.source.poll(true);assert.equal(f.source.view(),null);assert.equal(f.stored(),null);
});
test('never derive Duet credit from a guessed limit, app text or an invalid reset',async()=>{
 const f=fixture();
 for(const patch of [{kind:'manual'},{usedCents:-1},{usedCents:'1234'},{usedCents:1234.5},{limitCents:0},{limitCents:50001},{limitCents:undefined},{day:8},{hour:24},{minute:65},{day:null},{hour:'4'}]){
  f.set({...sample,...patch});await f.source.poll(true);assert.equal(f.source.view(),null);
 }
 f.set({...sample,private:'do not persist or project',usedCents:50000});await f.source.poll(true);
 assert.equal(f.source.view().remainingCents,0);
 assert.ok(!JSON.stringify(f.stored()).includes('private'));
 f.enable(false);await f.source.poll(true);assert.equal(f.source.view(),null);assert.equal(f.stored(),null);
});
test('automatic reading stops at the offer cutoff and late responses cannot restore amounts',async()=>{
 let release;const f=fixture({read:()=>new Promise(r=>release=r)});
 const result=f.source.poll();await Promise.resolve();
 f.time(Date.parse('2027-01-09T07:59:00Z'));release(sample);await result;
 assert.equal(f.source.view(),null);assert.equal(f.stored(),null);
});
test('a missing or disabled reader does not erase ordinary settings or accept manual edits',async()=>{
 const Setup=require('../../build/app/settings/setup.cjs'),input={...Setup.defaults(),providers:['Claude'],duet:{source:'manual',usedCents:1},duetChange:{confirmed:true}};
 assert.equal(Setup.validate(input).duet,undefined);
 const h=fixture({read:async()=>{throw Error('unreachable')}});
 await h.source.poll();assert.equal(h.source.view(),null);
});

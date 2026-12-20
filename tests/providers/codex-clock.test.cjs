'use strict';
// A small difference between this computer's clock and Codex's must not cost a reading. While a week is unused, Codex
// answers with a window that starts "now" on every read, so its start is ahead of a slow clock each time.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),children=require('node:child_process');
const {PassThrough}=require('node:stream'),{EventEmitter}=require('node:events');
const root=path.resolve(__dirname,'../..'),{create}=require('../../collectors/mac/mac-collector.cjs');
const {Store}=require('../../build/app/providers/provider-readings.cjs'),{History}=require('../../build/app/usage/weekly-history-store.cjs');
const second=1000,minute=60*second,hour=60*minute,day=24*hour,week=7*day,begin=Date.parse('2026-10-05T17:00:00Z');
const copies=['collectors/windows/pacing.js','collectors/windows/claude-pacer/pacing.js','collectors/mac/mac-collector-pacing.cjs','src/pace/pacing.js'];
const iso=t=>new Date(t).toISOString();
const reply=(used,start,minutes=10080)=>({rateLimits:{limitId:'codex',secondary:{usedPercent:used,windowDurationMins:minutes,resetsAt:start/1000+minutes*60}}});
const read=(P,used,ahead,minutes)=>P.parseImport({observedAt:iso(begin),result:reply(used,begin+ahead,minutes)})[0];
for(const file of copies)test(file+' accepts a small clock difference and refuses a large one',()=>{
 const P=require(path.join(root,file));
 for(const ahead of [1,40570,5*minute])for(const [used,minutes] of [[0,10080],[3,10080],[0,300]]){
  const row=read(P,used,ahead,minutes);
  assert.deepEqual([row.startAt,row.resetAt],[iso(begin),iso(begin+minutes*minute)],'the window keeps its length');
  assert.equal(P.analyze([row],begin).state,'on-pace');
 }
 assert.equal(read(P,3,-hour).startAt,iso(begin-hour),'a start in the past stays as it is');
 assert.throws(()=>read(P,0,5*minute+1),e=>e.clock===true&&/clock looks about 5 minutes slow/.test(e.message));
 assert.throws(()=>read(P,0,3*hour),/clock looks about 180 minutes slow/);
 for(const late of [0,minute,day])assert.throws(()=>read(P,40,-week-late),e=>e.clock===true&&/already ended.*clock may be fast/.test(e.message));
 // Only a start that Pacer worked out from the reset is corrected. One that was supplied must be right.
 assert.throws(()=>P.parseImport([{limitId:'codex',slot:'secondary',usedPercent:0,observedAt:iso(begin),startAt:iso(begin+second),resetAt:iso(begin+week)}]),/within its quota window/);
});
test('the copies of the pacing code handle the clock and unused windows in the same way',()=>{
 const parts=file=>{const text=fs.readFileSync(path.join(root,file),'utf8').replace(/\r/g,'');
  return [/const CLOCK_SKEW=.*/,/  function inferredWindow[\s\S]*?\n  }/,/  function unusedWindows[\s\S]*?\n  }/].map(part=>text.match(part)?.[0])};
 for(const file of copies){assert.ok(parts(file).every(Boolean),file);assert.deepEqual(parts(file),parts(copies[0]),file)}
});
// Answers the two allowed requests like `codex app-server`. answer() gives the limits at that moment.
const codex=answer=>()=>{
 const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),kill(){}});
 proc.stdin.on('data',chunk=>{for(const line of String(chunk).trim().split('\n')){
  const {id,method}=JSON.parse(line);
  if(id)proc.stdout.write(JSON.stringify({id,result:method==='initialize'?{}:answer()})+'\n');
 }});
 return proc;
};
// The real Windows server, without its network port: the installed Pacer may be using that one.
function windows(t,answer){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer clock ')),argv=process.argv;
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 for(const file of fs.readdirSync(path.join(root,'collectors/windows')))if(/\.c?js$/.test(file))fs.copyFileSync(path.join(root,'collectors/windows',file),path.join(dir,file));
 let handler;
 t.mock.method(http,'createServer',f=>{handler=f;return {listen(){},close(){}}});
 t.mock.method(children,'spawn',codex(answer));
 const signals=['SIGINT','SIGTERM'].map(name=>[name,process.listeners(name)]);
 process.argv=[argv[0],'server.cjs','--automatic','--resident','--codex',process.execPath,'--profile',dir];
 try{require(path.join(dir,'server.cjs'))}finally{process.argv=argv}
 for(const [name,before] of signals)for(const f of process.listeners(name))if(!before.includes(f))process.off(name,f);
 return ()=>new Promise((resolve,reject)=>{
  const res={setHeader(){},writeHead(){},end:body=>resolve(JSON.parse(body))};
  handler({url:'/api/refresh?client=12345678',method:'POST',headers:{host:'127.0.0.1:4317','x-codex-pace':'local'}},res).catch(reject);
 });
}
function mac(t,answer){
 const data=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer clock '));
 t.after(()=>fs.rmSync(data,{recursive:true,force:true}));
 const collector=create({data,now:()=>Date.now(),spawnProcess:codex(answer)});
 t.after(()=>collector.close());
 return ()=>collector.read('Codex',true);
}
for(const [name,collector] of Object.entries({Windows:windows,Mac:mac}))for(const slow of [40570,-40570])
test(name+': an early reset, an unused week and the first use, on a clock '+slow/1000+' seconds slow',async t=>{
 t.mock.timers.enable({apis:['Date','setInterval'],now:begin});
 // The provider's clock is right. used and since describe its weekly window; since is null until something is used.
 let used=87,since=begin-4*day;
 const provider=()=>Date.now()+slow,refresh=collector(t,()=>reply(used,Math.floor((since??provider())/1000)*1000));
 const files=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer clock '));
 t.after(()=>fs.rmSync(files,{recursive:true,force:true}));
 const history=new History({file:path.join(files,'weekly.json'),allowanceFile:path.join(files,'daily.json')});
 const store=new Store({history,weekdayWeights:true,schedule:{timezone:'America/Los_Angeles',startHour:8,endHour:24}});
 const check=async()=>{
  const raw=await refresh(),shown=store.update('Codex',raw,Date.now());
  assert.ok(!raw.error,raw.error);assert.equal(shown.model.collection.state,'connected',shown.model.collection.reason);
  assert.equal(shown.model.weeklyRemaining,100-used);assert.equal(shown.model.status,'ready',shown.model.reason);
  return {raw,...shown};
 };
 const resets=raw=>(raw.notices??[]).filter(n=>n.kind==='reset').length;
 const cycles=rows=>new Set(rows.map(r=>r.startAt)).size;
 const kept=()=>[cycles([...history.records.values()]),new Set([...history.allowances.records.values()].map(r=>r.epoch)).size];
 const wait=ms=>t.mock.timers.setTime(Date.now()+ms);
 await check();wait(5*minute);await check();
 used=0;since=null;
 let last;
 for(let i=0;i<14;i++){
  wait(5*minute);last=await check();
  const now=Date.now(),pace=last.raw.pace[0];
  assert.ok(Math.abs(Date.parse(last.model.resetAt)-now-week)<=minute,'an unused week always ends a week from now');
  assert.equal(pace.state,'on-pace');assert.ok(Math.abs(pace.gap)<1);
  assert.ok(last.model.allocation>0&&last.model.usedToday===0);
  // One window for the week before and one for now, however often it is read.
  assert.equal(cycles(last.raw.observations),2);assert.deepEqual(kept(),[2,2]);
  if(last.raw.dailyAllowances)assert.deepEqual([last.raw.dailyAllowances.length,last.raw.dailyBaselines.length],[2,2]);
  if(last.raw.notices)assert.equal(resets(last.raw),1,'the early reset is told once');
 }
 // The provider fixes the window at the first use, just before a read: its start is still ahead of a slow clock.
 wait(5*minute);used=1;since=Math.floor(provider()/1000)*1000;await check();
 for(used of [1,2,4,4]){wait(5*minute);last=await check()}
 assert.equal(last.model.resetAt,iso(since+week));assert.equal(last.raw.pace[0].latest.startAt,iso(since));
 assert.equal(cycles(last.raw.observations),2);assert.deepEqual(kept(),[2,2]);
 assert.equal(last.raw.pace[0].sampleCount,slow>0?4:5);assert.equal(last.model.usedToday,3);
 assert.equal(last.raw.observations.filter(r=>r.usedPercent===87).length,2,'the week before stays in the history');
 if(last.raw.notices)assert.equal(resets(last.raw),1,'the first use is not a reset');
});
for(const [name,collector] of Object.entries({Windows:windows,Mac:mac}))test(name+': a clock that is far off is named as the reason, and the next good reading recovers',async t=>{
 t.mock.timers.enable({apis:['Date','setInterval'],now:begin});
 let slow=12*minute;
 const refresh=collector(t,()=>reply(0,Date.now()+slow)),store=new Store();
 const bad=await refresh();
 assert.match(bad.error,/This computer’s clock looks about 12 minutes slow/);
 assert.match(store.update('Codex',bad,Date.now()).model.reason,/clock looks about 12 minutes slow/);
 slow=0;t.mock.timers.setTime(begin+12*minute);
 const good=await refresh();
 assert.ok(!good.error);assert.equal(store.update('Codex',good,Date.now()).model.weeklyRemaining,100);
});
test('only windows without any use are dropped, and never the latest one',()=>{
 const P=require(path.join(root,copies[0]));
 const row=(start,at,used,more)=>({limitId:'codex',slot:'secondary',startInferred:true,startAt:iso(start),resetAt:iso(start+week),observedAt:iso(at),usedPercent:used,...more});
 const real=[row(begin,begin+minute,0),row(begin,begin+hour,0),row(begin,begin+2*hour,5)],unused=row(begin+day,begin+day,0),latest=row(begin+2*day,begin+2*day,0);
 const supplied=row(begin+day,begin+day+1,0,{startInferred:false,slot:'primary'}),later=row(begin+2*day,begin+2*day,1,{slot:'primary'});
 assert.deepEqual([...P.unusedWindows([...real,unused,latest,supplied,later])],[P.key(unused)]);
 assert.equal(P.unusedWindows([]).size,0);
});

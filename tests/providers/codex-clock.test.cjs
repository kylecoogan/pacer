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
test('the copies of the pacing code handle the clock and placeholders in the same way',()=>{
 const parts=file=>{const text=fs.readFileSync(path.join(root,file),'utf8').replace(/\r/g,'');
  return [/const CLOCK_SKEW=.*/,/  function inferredWindow[\s\S]*?\n  }/,/  function replacedPlaceholders[\s\S]*?\n  }/,/  function leftUnused[\s\S]*?\n  }/,/  const started=.*/,/  const isPlaceholder=.*/].map(part=>text.match(part)?.[0])};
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
 const boot=()=>{
 for(const file of Object.keys(require.cache))if(path.basename(path.dirname(file))===path.basename(dir))delete require.cache[file];
 const signals=['SIGINT','SIGTERM'].map(name=>[name,process.listeners(name)]);
 process.argv=[argv[0],'server.cjs','--automatic','--resident','--codex',process.execPath,'--profile',dir];
 try{require(path.join(dir,'server.cjs'))}finally{process.argv=argv}
 for(const [name,before] of signals)for(const f of process.listeners(name))if(!before.includes(f))process.off(name,f);
 };
 boot();
 const refresh=()=>new Promise((resolve,reject)=>{
  const res={setHeader(){},writeHead(){},end:body=>resolve(JSON.parse(body))};
  handler({url:'/api/refresh?client=12345678',method:'POST',headers:{host:'127.0.0.1:4317','x-codex-pace':'local'}},res).catch(reject);
 });
 return Object.assign(refresh,{restart:boot,seed:rows=>{fs.writeFileSync(path.join(dir,'readings.local.json'),JSON.stringify({version:1,observations:rows}));boot();}});
}
function mac(t,answer){
 const data=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer clock '));
 t.after(()=>fs.rmSync(data,{recursive:true,force:true}));
 let collector;
 const boot=()=>{collector?.close();collector=create({data,now:()=>Date.now(),spawnProcess:codex(answer)})};
 boot();t.after(()=>collector.close());
 return Object.assign(()=>collector.read('Codex',true),{restart:boot,seed:rows=>{fs.writeFileSync(path.join(data,'mac-collector-Codex.json'),JSON.stringify({history:rows,allocations:[]}));boot();}});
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
 // The provider fixes the window at the first use, just before a read: its start is still ahead of a slow clock, so
 // that reading is moved. It has real usage and stays, and so does the last unused one.
 const extra=slow>0?4:3;
 wait(5*minute);used=1;since=Math.floor(provider()/1000)*1000;await check();
 for(used of [1,2,4,4]){wait(5*minute);last=await check()}
 assert.equal(last.model.resetAt,iso(since+week));assert.equal(last.raw.pace[0].latest.startAt,iso(since));
 assert.equal(cycles(last.raw.observations),extra);assert.deepEqual(kept(),[extra,extra]);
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
// One collector and the app's own history, on a computer clock that can be changed. skew is the provider's clock minus this one.
function setup(t,collector,at=begin){
 t.mock.timers.enable({apis:['Date','setInterval'],now:at});
 const s={used:0,since:null,skew:0,jitter:0,limits:null};
 const go=collector(t,()=>s.limits?.()??reply(s.used,Math.floor((s.since??Date.now()+s.skew)/1000)*1000+s.jitter));
 const files=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer clock '));
 t.after(()=>fs.rmSync(files,{recursive:true,force:true}));
 const config={file:path.join(files,'weekly.json'),allowanceFile:path.join(files,'daily.json')};
 const open=()=>{s.history=new History(config);s.store=new Store({history:s.history,weekdayWeights:true,schedule:{timezone:'America/Los_Angeles',startHour:8,endHour:24}})};
 open();
 return Object.assign(s,{config,seed:go.seed,open,
  wait:ms=>t.mock.timers.setTime(Date.now()+ms),
  restart(){go.restart();open()},
  async read(){s.raw=await go();assert.ok(!s.raw.error,s.raw.error);s.view=s.store.update('Codex',s.raw,Date.now());assert.equal(s.view.model.collection.state,'connected',s.view.model.collection.reason)},
  async reads(count,every=5*minute){for(let i=0;i<count;i++){await s.read();s.wait(every)}},
  rows:test=>[s.raw.observations.filter(test).length,[...s.history.records.values()].filter(test).length],
  days:start=>[...(s.raw.dailyAllowances?[s.raw.dailyAllowances]:[]),[...s.history.allowances.records.values()]].map(list=>list.filter(r=>JSON.parse(r.epoch)[2]===start).length),
  starts:()=>new Set(s.raw.observations.map(r=>r.startAt)).size,
  alerts:kind=>s.raw.notices?.filter(n=>n.kind===kind).length
 });
}
const both=(name,run)=>{for(const [system,collector] of Object.entries({Windows:windows,Mac:mac}))test(system+': '+name,t=>run(setup(t,collector)))};
const alerted=(s,kind,count)=>{if(s.raw.notices)assert.equal(s.alerts(kind),count,kind+' alerts')};
for(const end of ['natural end','early reset'])both('a fixed week that stays at 0% is kept after its '+end,async s=>{
 s.since=begin;s.wait(hour);await s.reads(end==='natural end'?13:6,12*hour);
 const count=s.raw.observations.length,days=s.days(begin);
 s.since=end==='natural end'?begin+week:null;s.wait(Math.max(0,(s.since??0)+hour-Date.now()));s.used=s.since?2:0;await s.reads(3);
 assert.deepEqual(s.rows(r=>r.startAt===iso(begin)),[count,count]);assert.deepEqual(s.days(begin),days);alerted(s,'reset',1);
});
both('a fixed week read twice at its start is kept after an early reset',async s=>{
 s.since=begin;s.wait(second);await s.reads(2,2*minute);s.since=null;await s.reads(4);
 assert.deepEqual(s.rows(r=>r.startAt===iso(begin)),[2,2]);assert.equal(s.starts(),2);alerted(s,'reset',1);
});
both('a fixed week on a slow clock is kept even while its start is still ahead',async s=>{
 s.skew=4*minute;s.since=begin+s.skew;await s.reads(3,minute);s.since=null;s.wait(5*minute);await s.reads(4);
 assert.deepEqual(s.rows(r=>r.reportedStartAt===iso(begin+4*minute)),[3,3]);assert.equal(s.starts(),4);alerted(s,'reset',1);
});
both('changes of a second in the reset time do not cost a fixed week its readings',async s=>{
 s.since=begin;
 for(let i=0;i<12;i++){s.jitter=i%3*second;s.wait(i<4?6*second:2*minute);await s.read()}
 s.jitter=0;s.since=null;s.wait(5*minute);await s.reads(4);
 assert.deepEqual(s.rows(r=>Date.parse(r.startAt)<begin+minute),[12,12]);
});
both('a first reading with real usage is kept when the next one comes a week later',async s=>{
 s.skew=40570;await s.reads(2);s.used=12;s.since=Date.now()+30*second;await s.read();
 s.used=1;s.since=begin+8*day;s.wait(8*day+hour);await s.reads(2);
 assert.deepEqual(s.rows(r=>r.usedPercent===12),[1,1]);
});
for(const [kind,used] of [['ahead',12],['near',95]])both('the "'+kind+'" alert comes once when the first reading was moved',async s=>{
 s.skew=40570;await s.reads(2);s.used=used;s.since=Date.now()+30*second;await s.reads(4);
 alerted(s,kind,1);alerted(s,'reset',0);assert.equal(s.raw.pace[0].latest.startAt,iso(Math.floor(s.since/1000)*1000));
});
both('an unused week that becomes fixed at 0% and is then used',async s=>{
 await s.reads(6);assert.equal(s.starts(),1);
 s.since=Date.now()-second;const fixed=iso(s.since);await s.reads(20);
 s.used=3;await s.reads(2);
 assert.deepEqual(s.rows(r=>r.startAt===fixed),[22,22]);alerted(s,'reset',0);
});
both('a restart between reads changes nothing',async s=>{
 for(let i=0;i<8;i++){await s.read();s.wait(5*minute);s.restart()}
 assert.equal(s.starts(),1);assert.equal(s.history.records.size,1);assert.equal(s.history.allowances.records.size,1);alerted(s,'reset',0);
});
both('a corrected clock leaves at most one extra unused window and tells of no reset',async s=>{
 for(const [from,to] of [[40570,0],[-40570,0],[0,40570],[0,-40570]]){
  s.skew=from;await s.reads(3);const before=s.starts();
  // Setting this computer's clock moves its time by the change in the difference.
  s.wait(from-to);s.skew=to;await s.reads(4);
  assert.ok(s.starts()<=before+1);alerted(s,'reset',0);
 }
});
for(const skew of [5*minute,-5*minute+second])both('an unused week on a clock '+skew/1000+' seconds off adds nothing',async s=>{
 s.skew=skew;await s.reads(6);assert.equal(s.starts(),1);assert.equal(s.history.records.size,1);alerted(s,'reset',0);
});
both('several limits are kept apart',async s=>{
 const window=(used,minutes,start)=>({usedPercent:used,windowDurationMins:minutes,resetsAt:Math.floor(start/1000)+minutes*60});
 s.limits=()=>({rateLimits:{limitId:'codex',primary:window(0,300,begin-minute),secondary:window(0,10080,Date.now())}});
 await s.reads(10);
 const primary=r=>r.slot==='primary',count=test=>s.raw.observations.filter(test).length;
 assert.deepEqual([count(primary),count(r=>!primary(r))],[10,1]);
 s.limits=()=>({rateLimits:{limitId:'codex',primary:window(0,300,Date.now()),secondary:window(4,10080,begin+50*minute-second)}});
 await s.reads(5);
 assert.deepEqual([count(primary),count(r=>!primary(r)&&r.usedPercent===4)],[11,5]);
});
for(const [name,old] of Object.entries({
 'a fixed week at 0%':Array.from({length:12},(_,i)=>[begin-6*day,begin-6*day+i*12*hour]),
 'one unused week for each read':Array.from({length:12},(_,i)=>[begin-hour+i*5*minute,begin-hour+i*5*minute])
}))both('history saved before this version is left alone: '+name,async s=>{
 const rows=old.map(([start,at])=>({provider:'Codex',limitId:'codex',slot:'secondary',usedPercent:0,startInferred:true,startAt:iso(start),resetAt:iso(start+week),observedAt:iso(at),source:'official app-server automatic'}));
 s.seed(rows);fs.writeFileSync(s.config.file,JSON.stringify({version:1,observations:rows}));s.open();
 await s.reads(5);s.restart();await s.reads(2);
 const times=new Set(rows.map(r=>r.observedAt)),kept=r=>times.has(r.observedAt);
 assert.deepEqual(s.rows(kept),[12,12]);assert.deepEqual(JSON.parse(fs.readFileSync(s.config.file)).observations.filter(kept),rows);
 assert.equal(s.starts(),new Set(old.map(([start])=>start)).size+1);
});
test('only a 0% reading that certainly moved is replaced',()=>{
 const P=require(path.join(root,copies[0]));
 const row=(reported,at,used=0,more)=>({limitId:'codex',slot:'secondary',startInferred:true,reportedStartAt:iso(begin+reported),startAt:iso(begin+Math.min(reported,at)),resetAt:iso(begin+Math.min(reported,at)+week),observedAt:iso(begin+at),usedPercent:used,...more});
 const next=row(5*minute,5*minute),drops=(...rows)=>[...P.replacedPlaceholders(rows)].length;
 assert.equal(drops(row(0,0),next),1);assert.equal(drops(next,row(0,0)),1,'in any order');
 assert.equal(drops(row(minute,0),row(6*minute,5*minute)),1,'on a slow clock');
 for(const [why,...rows] of [
  ['latest',next],['real usage',row(0,0,.1),next],['followed by usage',row(0,0),row(5*minute,5*minute,1)],
  ['seen twice',row(0,0),row(0,2*minute),next],['seen twice, a second apart',row(0,0),row(second,2*minute),next],
  ['read after its start',row(0,5*minute+1),row(10*minute,10*minute)],['did not move with the clock',row(0,2*minute),next],
  ['already ended',row(0,0),row(week,week)],['usage in between',row(0,0),row(minute,minute,1),next],
  ['another length',row(0,0),{...next,resetAt:iso(begin+5*hour)}],['another limit',row(0,0,0,{limitId:'other'}),next],
  ['saved before this version',row(0,0,0,{reportedStartAt:undefined}),next],['supplied start',row(0,0,0,{startInferred:false}),next]
 ])assert.equal(drops(...rows),0,why);
});

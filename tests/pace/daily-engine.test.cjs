'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Store}=require('../../build/app/providers/provider-readings.cjs');
const {History}=require('../../build/app/usage/weekly-history-store.cjs');
const Series=require('../../build/app/pace/weekly-series.js');
const Gemini=require('../../build/app/providers/gemini.cjs');
const Pacing=require('../../build/app/pace/pacing.js');
const Budget=require('../../build/app/pace/budget-display.js');
const {raw,reset,week,schedule}=require('../fixtures/reset-fixtures.cjs');
const minute=60000,hour=60*minute,day=24*hour,iso=at=>new Date(at).toISOString();
const pacific={...schedule,timezone:'America/Los_Angeles',endHour:24};
const near=(actual,expected)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<1e-8,actual+' != '+expected);

// Use the actual archive format and atomic replace path, in memory only.
function archive(){
 const files=new Map();
 const io={
  statSync(file){
   if(!files.has(file))throw Object.assign(Error('Missing'),{code:'ENOENT'});
   return {size:Buffer.byteLength(files.get(file))};
  },
  readFileSync:file=>files.get(file),
  mkdirSync(){},
  writeFileSync:(file,data)=>files.set(file,data),
  renameSync(from,to){files.set(to,files.get(from));files.delete(from);}
 };
 const open=(prefs=schedule)=>new Store({weekdayWeights:true,schedule:prefs,
  history:new History({file:'weekly',allowanceFile:'daily',io})});
 return {files,io,open};
}
function currentDay(pair,at){
 const view=Series.view(pair.dashboard,at);
 return Series.allowanceDays(view,at).days.find(d=>d.current);
}

function claude(samples,{end=reset+week,fable=[],fableEnd=end,session=[]}={}){
 const at=samples.at(-1)[0],observations=[],windows=[];
 function add(slot,rows,resetAt,duration){
  if(!rows.length)return;
  const history=rows.map(([time,usedPercent])=>({
   source:'Official Claude Code /usage UI',limitId:'claude-shared',slot,usedPercent,
   observedAt:iso(time),startAt:iso(resetAt-duration),resetAt:iso(resetAt)
  }));
  const pace=Pacing.analyze(history,at);
  const budget=slot==='seven_day'?Budget.display(pace,{history}):null;
  observations.push(...history);
  windows.push({slot,numeric:true,remaining:pace.remaining,resetAt:iso(resetAt),pace,budget});
 }
 add('seven_day',samples,end,week);
 add('seven_day_fable',fable,fableEnd,week);
 add('five_hour',session,at+4*hour,5*hour);
 return {observations,windows,source:{lastReceivedAt:iso(at)},access:{numeric:true}};
}

test('a restarted Gemini reader cannot rebase the day when the configured hours match its UTC day',async()=>{
 const {open}=archive(),prefs={...schedule,startHour:0,endHour:24};
 const morning=Date.parse('2026-09-15T00:00:00Z'),later=morning+5*minute;
 async function read(at,left){
  const reader=Gemini.create({now:()=>at,run:async()=>({groups:[{name:'Gemini Models',
   buckets:[{window:'weekly',remaining_fraction:left,reset_time:iso(morning+week)}]}]})});
  return open(prefs).update('Gemini',await reader.read(),at);
 }
 const first=await read(morning,.40);
 const next=await read(later,.35);
 assert.equal(first.model.allocation,40/7);
 assert.equal(next.model.usedToday,5);
 assert.equal(next.model.daily,40/7-5);
 assert.equal(currentDay(next,later).actual.used,5);
});

test('a paired Fable refill rebases at the confirmed balance and preserves a peak missing from the latest reply',()=>{
 const {open}=archive(),morning=reset+hour,peak=morning+5*minute,refund=peak+5*minute;
 const before=claude([[morning,20],[peak,80]],{fable:[[peak,100]],session:[[peak,95]]});
 const after=claude([[morning,20],[refund,30]],{fable:[[refund,0]],session:[[refund,0]]});
 open(pacific).update('Claude',before,peak);
 const store=open(pacific),pair=store.update('Claude',after,refund);
 assert.equal(pair.model.weeklyRemaining,70);
 assert.equal(pair.model.resetAt,iso(reset+week));
 // 15h50m remain today and six more 16-hour days until the 7 AM reset.
 near(pair.model.daily,70*950/(950+6*960));
 assert.equal(pair.model.usedToday,0);
 assert.equal(pair.model.sessionRemaining,100);
 assert.equal(pair.model.manualResets.remaining,null);
 assert.equal(pair.dashboard.windows.find(w=>w.slot==='seven_day_fable').remaining,100);
 assert.equal(currentDay(pair,refund).actual.used,0);
 near(currentDay(pair,refund).allowance,pair.model.daily);
 assert.equal(Series.view(pair.dashboard,refund).expected,30);
 assert.deepEqual(Series.view(pair.dashboard,refund).points.map(p=>p.used),[20,80,30]);
 const next=morning+day;
 const fresh=store.update('Claude',claude([[next,35]]),next);
 assert.equal(fresh.model.usedToday,0);
 assert.equal(fresh.model.weeklyRemaining,65);
 assert.ok(fresh.model.daily>0);
});

test('an independent Fable rollover and a missing session do not rebase the Claude account or invent credits',()=>{
 const {open}=archive(),at=reset+hour,later=at+5*minute,end=reset+week;
 const first=claude([[at,53]],{fable:[[at,100]],fableEnd:later,session:[[at,96]]});
 const before=open().update('Claude',first,at);
 const after=claude([[later,55]],{fable:[[later,0]],fableEnd:later+week});
 after.windows.reverse();
 const pair=open().update('Claude',after,later);
 assert.equal(pair.model.weeklyRemaining,45);
 assert.equal(pair.model.usedToday,2);
 near(pair.model.daily,before.model.daily-2);
 assert.equal(pair.model.sessionRemaining,null);
 assert.equal(pair.model.manualResets.remaining,null);
 assert.equal(pair.model.resetAt,iso(end));
 assert.equal(pair.dashboard.windows[0].remaining,100);
 assert.equal(pair.dashboard.windows[0].resetAt,iso(later+week));
 assert.deepEqual(Series.view(pair.dashboard,later).points.map(p=>p.used),[53,55]);
});

test('an explicitly unavailable Fable limit with incomplete metadata cannot hide a valid account reading',()=>{
 const at=reset+hour,end=reset+week;
 const report=claude([[at,53]],{fable:[[at,100]],fableEnd:end-hour});
 const fable=report.windows[1];
 fable.numeric=false;
 fable.status='unavailable';
 fable.remaining=null;
 delete fable.pace.latest.usedPercent;
 report.observations=report.observations.filter(row=>row.slot==='seven_day');
 const pair=archive().open().update('Claude',report,at);
 assert.equal(pair.model.weeklyRemaining,47);
 assert.equal(pair.model.usedToday,0);
 assert.equal(pair.dashboard.windows[1].numeric,false);
 assert.equal(pair.dashboard.windows[1].remaining,null);
 assert.equal(pair.model.others.length,0);
 assert.equal(pair.model.manualResets.remaining,null);
});

test('Codex distinguishes a changed count, a same-date drop, and an early replacement week across restarts',()=>{
 const {open}=archive(),at=reset+hour,end=at+2*day;
 function read(time,used,expires,availableCount){
  const report=raw('Codex',time,expires,used);
  report.automatic=true;
  report.snapshot={observedAt:report.lastSuccess,result:{rateLimitResetCredits:{availableCount}}};
  return open(pacific).update('Codex',report,time);
 }
 const first=read(at,84,end,1);
 const granted=read(at+minute,84,end,2);
 assert.equal(granted.model.daily,first.model.daily);
 assert.equal(granted.model.manualResets.remaining,2);
 const restored=read(at+2*minute,0,end,2);
 assert.equal(restored.model.weeklyRemaining,100);
 assert.equal(restored.model.daily,null);
 assert.equal(restored.model.manualResets.remaining,2);
 assert.equal(read(at+3*minute,1,end,2).model.daily,null);
 const moved=at+4*minute,replacement=read(moved,2,moved+week,1);
 assert.equal(replacement.model.usedToday,0);
 assert.equal(replacement.model.manualResets.remaining,1);
 assert.equal(replacement.model.resetAt,iso(moved+week));
 const next=read(moved+5*minute,5,moved+week,0);
 assert.equal(next.model.usedToday,3);
 near(next.model.daily,replacement.model.daily-3);
 assert.equal(next.model.manualResets.remaining,0);
 assert.deepEqual(Series.view(next.dashboard,moved+5*minute).points.map(p=>p.used),[2,5]);
});

for(const target of ['weekly','daily'])test('a transient '+target+' save failure recovers on an identical poll without duplicating observations',()=>{
 const {open,io,files}=archive(),store=open(),reading=raw('Claude',reset,reset+week,40);
 const replace=io.renameSync;
 io.renameSync=(from,to)=>{if(to===target)throw Error('Locked');replace(from,to);};
 const failed=store.update('Claude',reading,reset).dashboard.windows[0];
 assert.match(target==='weekly'?failed.weeklyHistory.error:failed.weeklyAllowanceError,/retention failed/);
 assert.equal(files.has(target),false);
 io.renameSync=replace;
 const recovered=store.update('Claude',reading,reset+minute).dashboard.windows[0];
 assert.equal(files.has(target),true);
 assert.equal(recovered.weeklyHistory.error,null);
 assert.equal(recovered.weeklyAllowanceError,null);
 assert.equal(JSON.parse(files.get('daily')).records.length,1);
 assert.equal(JSON.parse(files.get('weekly')).observations.length,1);
 assert.equal(open().view('Claude',reset+minute).model.collection.sourceObservedAt,iso(reset));
});

test('first poll after a weekly cache failure uses the separately saved morning evidence before calculating usage',()=>{
 const {open,files,io}=archive(),at=reset+18*hour,later=at+5*minute,end=reset+week;
 const replace=io.renameSync;
 io.renameSync=(from,to)=>{if(to==='weekly')throw Error('Locked');replace(from,to);};
 const first=open().update('Claude',raw('Claude',at,end,20),at);
 assert.equal(files.has('weekly'),false);
 assert.ok(files.has('daily'));
 io.renameSync=replace;
 const restarted=open();
 const offline=restarted.update('Claude',null,later);
 assert.equal(offline.model.daily,null);
 assert.equal(offline.model.weeklyRemaining,null);
 const next=restarted.update('Claude',raw('Claude',later,end,30),later);
 assert.equal(next.model.usedToday,10);
 assert.equal(next.model.daily,first.model.allocation-10);
 assert.equal(currentDay(next,later).actual.used,10);
});

test('a repaired Claude quota file informs the daily amount on the same poll that restores the chart',()=>{
 const {io,files}=archive(),at=reset+18*hour,end=at+5*day,later=at+2*hour;
 files.set('quota','partial {');
 const store=new Store({schedule,weekdayWeights:true,history:new History({claudeFile:'quota',io})});
 const report=raw('Claude',later,end,35);
 const missing=store.update('Claude',report,later);
 assert.equal(missing.model.usedToday,0);
 assert.match(missing.dashboard.windows[0].weeklyHistory.error,/Earlier Claude samples/);
 const morning=raw('Claude',at,end,30).observations[0];
 files.set('quota',JSON.stringify({history:[morning,...report.observations]}));
 const restored=store.update('Claude',report,later+minute);
 assert.equal(restored.dashboard.windows[0].weeklyHistory.error,null);
 assert.equal(restored.model.usedToday,5);
 assert.equal(restored.model.daily,9);
 assert.equal(currentDay(restored,later+minute).actual.used,5);
 assert.equal(restored.model.observedAt,iso(later));
});

test('a fresh Claude account report cannot refresh a stale, future or expired Fable or session limit',()=>{
 const at=reset+day,end=reset+week;
 for(const [captured,fableEnd,fresh] of [
  [at-15*minute,end-hour,true],[at-15*minute-1,end-hour,false],[at+minute,end-hour,false],[at-minute,at,false]
 ]){
  const report=claude([[at,60]],{fable:[[captured,100]],fableEnd,session:[[captured,100]]});
  const {model,dashboard}=new Store({schedule,weekdayWeights:true}).update('Claude',report,at);
  assert.equal(model.weeklyRemaining,40);
  assert.equal(dashboard.windows.find(w=>w.slot==='seven_day_fable').numeric,fresh);
  assert.equal(model.others.some(w=>w.label==='Fable weekly budget'),fresh);
  assert.equal(model.sessionRemaining,fresh||fableEnd===at?0:null);
  assert.equal(model.tooltip.includes('Fable weekly budget'),fresh);
 }
});

test('Codex short-window details use their own receipt and expiry without changing the weekly plan',()=>{
 const at=reset+day,end=reset+week;
 for(const [observed,expires,fresh] of [[at,at+hour,true],[at-16*minute,at+hour,false],[at+minute,at+hour,false],[at-minute,at,false]]){
  const report=raw('Codex',at,end,40);
  const short={...report.observations[0],slot:'secondary',observedAt:iso(observed),
   startAt:iso(expires-5*hour),resetAt:iso(expires),usedPercent:98};
  report.pace.push(Pacing.analyze([short],at));
  const pair=new Store({schedule,weekdayWeights:true}).update('Codex',report,at);
  assert.equal(pair.model.weeklyRemaining,60);
  assert.equal(pair.model.usedToday,0);
  assert.equal(pair.dashboard.windows[1].numeric,fresh);
  assert.equal(pair.model.tooltip.includes('Short-window quota'),fresh);
 }
});

const providers=['Codex','Claude','Gemini'];
for(let mask=1;mask<8;mask++){
 const names=providers.filter((name,i)=>mask&(1<<i));
 test(names.join(' + ')+' keep independent daily balances over quiet hours, restart, a new morning and a zero-weight day',()=>{
  const {open}=archive(),prefs={...schedule,weekdayWeights:[1,1,2,1,0,1,1]};
  const morning=reset+18*hour; // Tuesday 08:00 UTC
  let store=open(prefs);
  function sample(name,at,spent){
   const i=providers.indexOf(name),base=28+10*i,end=morning+(4+i)*day;
   const pair=store.update(name,raw(name,at,end,base+spent),at);
   assert.equal(pair.model.weeklyRemaining,100-base-spent);
   assert.equal(pair.model.resetAt,iso(end));
   return pair;
  }
  for(const name of names){
   const i=providers.indexOf(name);
   const first=sample(name,morning,0);
   near(first.model.allocation,(72-10*i)*2/(4+i));
   assert.equal(first.model.usedToday,0);
  }
  store=open(prefs);
  for(const name of [...names].reverse()){
   const i=providers.indexOf(name),spent=5+i;
   const night=sample(name,morning+16*hour,spent);
   assert.equal(night.model.usedToday,spent);
   near(night.model.daily,(72-10*i)*2/(4+i)-spent);
   assert.equal(night.dashboard.windows[0].budget.hourly,null);
   const wake=morning+day;
   sample(name,wake-5*minute,spent+1);
   const waiting=store.update(name,raw(name,wake-5*minute,morning+(4+i)*day,28+10*i+spent+1),wake);
   assert.equal(waiting.model.daily,null);
   const next=sample(name,wake+5*minute,spent+1);
   assert.equal(next.model.basis,'morning reconstructed');
   assert.equal(next.model.usedToday,0);
   near(next.model.daily,(72-10*i-spent-1)/(2+i));
   const zero=sample(name,wake+day,spent+4);
   assert.equal(zero.model.daily,0);
   const over=sample(name,wake+day+hour,spent+7);
   assert.equal(over.model.daily,-3);
   assert.equal(currentDay(over,wake+day+hour).actual.used,3);
  }
 });
}

for(const [zone,start,hours] of [
 ['America/Los_Angeles','2026-03-08T08:00:00Z',23],
 ['America/Los_Angeles','2026-11-01T07:00:00Z',25],
 ['Australia/Lord_Howe','2026-10-03T13:30:00Z',23.5],
 ['Asia/Kathmandu','2026-09-14T18:15:00Z',24]
])test(zone+' keeps the '+hours+'-hour local day across restart and the following midnight',()=>{
 const {open}=archive(),prefs={...schedule,timezone:zone,startHour:0,endHour:24};
 const at=Date.parse(start),end=at+week,midnight=at+hours*hour;
 const first=open(prefs).update('Codex',raw('Codex',at,end,16),at);
 assert.equal(first.model.dailyPeriodEnd,iso(midnight));
 near(first.model.allocation,hours/2);
 const restarted=open(prefs),later=at+3*hour;
 const second=restarted.update('Codex',raw('Codex',later,end,19),later);
 near(second.model.daily,hours/2-3);
 assert.equal(second.model.usedToday,3);
 near(currentDay(second,later).allowance,hours/2);
 const fresh=restarted.update('Codex',raw('Codex',midnight,end,20),midnight);
 assert.equal(fresh.model.usedToday,0);
 near(fresh.model.allocation,80*24/(168-hours));
});

test('changing a schedule and restoring it reuses the underlying observations and reports the selected timezone',()=>{
 const {open,files}=archive(),morning=reset+18*hour,end=morning+5*day,now=morning+4*hour;
 const store=open(),last=raw('Codex',now,end,38);
 for(const [at,used] of [[morning,30],[morning+2*hour,35]])store.update('Codex',raw('Codex',at,end,used),at);
 const original=store.update('Codex',last,now),saved=new Map(files);
 assert.equal(original.model.daily,6);
 const shifted=open({...schedule,timezone:'Asia/Tokyo',startHour:19,endHour:23}).update('Codex',last,now);
 assert.equal(shifted.model.usedToday,3);
 assert.equal(shifted.model.daily,10);
 assert.equal(shifted.model.dailyPeriodEnd,iso(morning+day+2*hour));
 assert.equal(currentDay(shifted,now).allowance,13);
 assert.doesNotMatch(shifted.model.tooltip,/8 a\.m\. Pacific/);
 assert.match(shifted.model.tooltip,/Asia\/Tokyo|JST|GMT\+9/);
 const restored=open().update('Codex',last,now);
 assert.equal(restored.model.daily,6);
 assert.equal(restored.model.usedToday,8);
 assert.deepEqual(files,saved);
});

test('disputed morning samples do not establish a saved chart budget or invalidate the next clear morning',()=>{
 const {open}=archive(),morning=reset+18*hour,end=morning+5*day,now=morning+5*minute;
 const store=open();
 store.update('Claude',raw('Claude',morning,end,40),morning);
 const conflict=raw('Claude',now,end,45);
 conflict.observations.unshift(raw('Claude',morning,end,42).observations[0]);
 const uncertain=store.update('Claude',conflict,now);
 assert.equal(uncertain.model.weeklyRemaining,55);
 assert.equal(uncertain.model.daily,null);
 assert.equal(currentDay(uncertain,now).actual.used,null);
 assert.equal(currentDay(uncertain,now).allowanceKind,'ideal');
 const tomorrow=morning+day;
 const next=open().update('Claude',raw('Claude',tomorrow,end,50),tomorrow);
 assert.equal(next.model.daily,12.5);
 assert.equal(next.model.usedToday,0);
 assert.equal(currentDay(next,tomorrow).allowanceKind,'saved');
 assert.equal(Series.view(next.dashboard,tomorrow).conflicts,1);
});

test('a disputed pre-wake reading cannot reconstruct the morning in either arrival order',()=>{
 const wake=reset+18*hour,at=wake+5*minute,end=wake+5*day;
 for(const values of [[40,42],[42,40]]){
  const report=raw('Claude',at,end,42);
  report.observations.unshift(...values.map(used=>raw('Claude',wake-5*minute,end,used).observations[0]));
  const pair=archive().open().update('Claude',report,at);
  assert.equal(pair.model.basis,'first-reading estimate');
  assert.equal(pair.model.usedToday,0);
  const chart=currentDay(pair,at);
  assert.equal(chart.baselineAt,at);
  near(chart.allowance,pair.model.allocation);
 }
});

test('matching provider hours use retained evidence bracketing wake within the existing 15-minute limit',()=>{
 const wake=reset+hour,end=reset+week,at=wake+5*minute;
 for(const [lag,expected] of [[15*minute,'morning reconstructed'],[15*minute+1,'first-reading estimate']]){
  const {open}=archive();
  open(pacific).update('Claude',raw('Claude',wake-lag,end,42),wake-lag);
  const pair=open(pacific).update('Claude',raw('Claude',at,end,42),at);
  assert.equal(pair.model.basis,expected);
  assert.equal(currentDay(pair,at).allowanceBasis,expected);
  near(pair.model.allocation,currentDay(pair,at).allowance);
 }
});

test('restart recovery cannot bypass the saved epoch or daily arithmetic checks',()=>{
 const at=reset+hour,later=at+5*minute,end=reset+week;
 for(const corrupt of [b=>b.record.epoch='wrong cycle',b=>b.usedToday++,b=>b.record.remainingAtAllocation++]){
  const {open}=archive();
  open(pacific).update('Codex',raw('Codex',at,end,20),at);
  const report=raw('Codex',later,end,30);
  corrupt(report.pace[0].budget);
  const pair=open(pacific).update('Codex',report,later);
  assert.equal(pair.model.weeklyRemaining,70);
  assert.equal(pair.model.daily,null);
  assert.equal(pair.model.usedToday,null);
 }
});

test('a malformed historical source cannot abort an otherwise valid current reading or poison the archive',()=>{
 const {open,files}=archive(),store=open(),end=reset+week;
 const input=raw('Codex',reset,end,40);
 input.dailyAllowances=[null,{sources:[null]}, {sources:[null,null],referenceAt:iso(reset)}];
 const pair=store.update('Codex',input,reset);
 assert.equal(pair.model.weeklyRemaining,60);
 assert.equal(pair.model.usedToday,0);
 assert.equal(JSON.parse(files.get('daily')).records.length,1);
 const later=reset+hour;
 assert.equal(open().update('Codex',raw('Codex',later,end,43),later).model.usedToday,3);
});

test('future samples cannot move the retention cutoff or displace a genuine morning on restart',()=>{
 const {open,files}=archive(),at=reset+18*hour,later=at+5*minute,end=reset+week;
 const report=raw('Codex',at,end,20);
 for(const future of [later,at+9*week]){
  report.observations.push(...raw('Codex',future,future+week,99).observations);
 }
 open().update('Codex',report,at);
 assert.deepEqual(JSON.parse(files.get('weekly')).observations.map(r=>r.observedAt),[iso(at)]);
 const next=open().update('Codex',raw('Codex',later,end,30),later);
 assert.equal(next.model.usedToday,10);
 assert.equal(currentDay(next,later).actual.used,10);
});

test('future rows at startup cannot evict the last real receipt from either quota archive',t=>{
 t.mock.method(Date,'now',()=>reset+minute);
 const future=reset+9*week;
 const history=[reset,future].map(at=>raw('Claude',at,at+week,20).observations[0]);
 for(const source of ['weekly','quota']){
  const {files,io}=archive();
  files.set(source,JSON.stringify(source==='quota'?{history}:{version:1,observations:history.map(r=>Series.sample('Claude',r))}));
  const options=source==='quota'?{claudeFile:source}:{file:source};
  const saved=new History({...options,io}).fallback('Claude',reset+minute);
  assert.equal(saved?.weeklyCycle.latest.observedAt,iso(reset),source);
 }
});

test('eight weeks of five-minute samples for all three providers survive a full archive reload and heavier refreshes preserve the readable file',()=>{
 const {io,files}=archive(),options={file:'weekly',io};
 const history=new History(options),first=Date.parse('2026-07-20T08:00:00Z'),interval=5*minute;
 const perWeek=week/interval;
 for(const name of providers){
  const template=raw(name,first,first+week,0).observations[0];
  if(name==='Codex')template.slot='secondary';
  if(name==='Claude')template.limitId='claude-shared';
  const observations=Array.from({length:8*perWeek},(_,i)=>{
   const start=first+Math.floor(i/perWeek)*week,percent=100*(i%perWeek)/perWeek;
   return {...template,startInferred:true,startAt:iso(start),resetAt:iso(start+week),
    observedAt:iso(first+i*interval),usedPercent:name==='Gemini'?Number(percent.toFixed(6)):Math.floor(percent)};
  });
  const latest=observations.at(-1);
  history.enrich(name,{observations},{observedAt:latest.observedAt,windows:[{weeklyCycle:Series.cycle(name,latest,schedule)}]});
 }
 const restarted=new History(options);
 for(const name of providers){
  for(const n of [1,8]){
   const last=first+n*week-interval;
   const saved=restarted.fallback(name,last);
   assert.equal(saved?.weeklySamples.length,perWeek,name+' week '+n+' missing after reload');
   assert.equal(saved.weeklySamples.at(-1).observedAt,iso(last));
  }
 }
 const last=first+8*week-interval,prior=files.get('weekly');
 const cycle=restarted.fallback('Codex',last);
 const extra=cycle.weeklySamples.slice(0,1200).map(row=>({...row,observedAt:iso(Date.parse(row.observedAt)+minute)}));
 const heavy=restarted.enrich('Codex',{observations:extra},{observedAt:iso(last),windows:[cycle]});
 assert.equal(heavy.windows[0].weeklySamples.length,perWeek+extra.length);
 assert.match(heavy.windows[0].weeklyHistory.error||'',/retention failed/);
 assert.ok(files.get('weekly')===prior,'The last readable archive must survive an oversized replacement');
});

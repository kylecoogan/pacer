'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Setup=require('../../build/app/settings/setup.cjs'),Weekly=require('../../build/app/pace/weekly-series.js'),Pace=require('../../build/app/ui/pace-guide.cjs');
const {Store}=require('../../build/app/providers/provider-readings.cjs');
const Pacing=require('../../build/app/pace/pacing.js'),Budget=require('../../build/app/pace/budget-display.js');
const t=s=>Date.parse(s),H=3600000,zone='America/Los_Angeles';
const guide=(schedule,startAt,resetAt)=>Weekly.ideal({preferences:schedule,startAt,resetAt});
const near=(a,b,message)=>assert.ok(Math.abs(a-b)<1e-7,(message||'')+' '+a+' vs '+b);
const choices=schedule=>({guide:Pace.mode(schedule),schedule,custom:Pace.mode(schedule)==='custom'?schedule:null});
const answer=schedule=>({...Setup.defaults(),providers:['Codex'],schedule});

test('the choices start with Even all week, which stays the default, and end with Custom',()=>{
 assert.deepEqual(Object.keys(Pace.labels),['smooth','waking','workdays','workhours','custom']);
 assert.equal(Pace.labels.smooth,'Even all week');
 assert.equal(Pace.mode(Setup.defaults().schedule),'smooth');
 assert.equal(new Set(Object.values(Pace.labels)).size,5);
});
test('every preset passes setup validation, keeps its time zone and reopens as the same choice',()=>{
 const expected={smooth:[0,24,[1,1,1,1,1,1,1]],waking:[7,23,[1,1,1,1,1,1,1]],workdays:[0,24,[0,1,1,1,1,1,0]],workhours:[9,17,[0,1,1,1,1,1,0]]};
 for(const [key,[startHour,endHour,weekdayWeights]] of Object.entries(expected)){
  const s=Pace.preset(key,'Asia/Kolkata');
  assert.deepEqual(s,{timezone:'Asia/Kolkata',startHour,endHour,weekdayWeights});
  assert.deepEqual(Setup.validate(answer(s)).schedule,s);
  assert.equal(Pace.mode(s),key);
  s.weekdayWeights[1]=2;
  assert.deepEqual(Pace.preset(key,'Asia/Kolkata').weekdayWeights,weekdayWeights,'Presets must not share a mutable array.');
 }
 for(const key of ['custom','typo','toString'])assert.throws(()=>Pace.preset(key,zone));
});
test('the example hours shown to people come from the schedule itself',()=>{
 assert.equal(Pace.hours(Pace.preset('waking',zone)),'7 AM to 11 PM');
 assert.equal(Pace.hours(Pace.preset('workhours',zone)),'9 AM to 5 PM');
 assert.equal(Pace.hours({startHour:12,endHour:24}),'12 PM to midnight');
 assert.equal(Pace.hours({startHour:0,endHour:12}),'Midnight to 12 PM');
 assert.equal(Pace.hours(Pace.preset('smooth',zone)),null);
 assert.equal(Pace.hours(Pace.preset('workdays',zone)),null);
});
test('Waking hours rises in the local day and stays flat overnight across both clock changes',()=>{
 const s=Pace.preset('waking',zone);
 // [reset start, reset end, 11 PM, 7 AM the next morning, length of that night]
 for(const [start,end,night,morning,hours] of [
  ['2026-03-05T21:11:00Z','2026-03-12T20:11:00Z','2026-03-08T07:00:00Z','2026-03-08T14:00:00Z',7],
  ['2026-10-29T20:11:00Z','2026-11-05T21:11:00Z','2026-11-01T06:00:00Z','2026-11-01T15:00:00Z',9]
 ]){
  assert.equal((t(morning)-t(night))/H,hours);
  const line=guide(s,start,end),at=v=>Weekly.idealAt(line,v);
  near(at(t(night)),at(t(morning)),'The line must be flat overnight.');
  assert.ok(at(t(night))>at(t(night)-H));
  assert.ok(at(t(morning)+H)>at(t(morning)));
  assert.equal(at(t(start)),0);near(at(t(end)),100);
  assert.equal(line.totalHours,7*16,'A clock change must not add or remove waking hours.');
 }
});
test('Weekday work hours rises only in local work hours, including zones with a half-hour offset',()=>{
 const s=Pace.preset('workhours','Asia/Kolkata');
 const line=guide(s,'2026-06-10T11:15:00Z','2026-06-17T11:15:00Z'),at=v=>Weekly.idealAt(line,t(v));
 near(at('2026-06-12T11:30:00Z'),at('2026-06-15T03:30:00Z'),'Friday 5 PM to Monday 9 AM is flat.');
 assert.ok(at('2026-06-12T11:30:00Z')>at('2026-06-12T11:00:00Z'));
 assert.ok(at('2026-06-15T04:00:00Z')>at('2026-06-15T03:30:00Z'));
 assert.equal(line.totalHours,7*8);assert.equal(line.totalWeightedHours,5*8);
});
test('a reset in the middle of the night or weekend still runs from 0 to 100',()=>{
 for(const key of ['waking','workhours'])for(const start of ['2026-06-13T10:17:00Z','2026-06-14T23:59:00Z','2026-06-16T09:03:00Z']){
  const end=new Date(t(start)+7*24*H).toISOString(),line=guide(Pace.preset(key,zone),start,end);
  let last=0;
  for(let v=t(start);v<=t(end);v+=H){const used=Weekly.idealAt(line,v);assert.ok(used>=last-1e-9&&used<=100);last=used}
  assert.equal(Weekly.idealAt(line,t(start)),0);near(Weekly.idealAt(line,t(end)),100);
 }
});
function reading(startAt,resetAt,rows){
 const observations=rows.map(([observedAt,usedPercent])=>({limitId:'codex',slot:'primary',source:'official app-server automatic',startAt,resetAt,observedAt,usedPercent}));
 const now=t(rows.at(-1)[0]),pace=Pacing.analyze(observations,now);
 pace.budget=Budget.display(pace,{history:observations});
 return {now,raw:{observations,pace:[pace],lastSuccess:rows.at(-1)[0]}};
}
const codex=(key,input)=>new Store({weekdayWeights:true,schedule:Pace.preset(key,'UTC')}).update('Codex',input.raw,input.now);
test('daily guidance divides what is left by the preset hours before the reset',()=>{
 // Tuesday noon. The week resets on Monday at 7 AM.
 const input=reading('2026-10-12T07:00:00Z','2026-10-19T07:00:00Z',[['2026-10-13T07:00:00Z',10],['2026-10-13T09:00:00Z',12],['2026-10-13T12:00:00Z',14]]);
 for(const [key,days,left] of [['waking',6,11],['workhours',4,5]]){
  const {model,dashboard}=codex(key,input),w=dashboard.windows[0];
  assert.deepEqual(w.weeklyCycle.preferences,Pace.preset(key,'UTC'));
  assert.equal(w.budget.todayHours,left,key);
  const used=key==='waking'?4:2;
  assert.equal(model.usedToday,used,key);
  near(model.daily,(100-14+used)/days-used,key);
 }
});
test('a weekend with no work hours shows no budget while real usage stays visible',()=>{
 const input=reading('2026-10-12T07:00:00Z','2026-10-19T07:00:00Z',[['2026-10-17T09:00:00Z',60],['2026-10-17T12:00:00Z',63]]);
 const {model,dashboard}=codex('workhours',input);
 assert.equal(dashboard.windows[0].budget.allocation,0);
 assert.equal(model.usedToday,3);assert.equal(model.daily,-3);
});
test('a saved schedule with the same hours as a preset is never rewritten',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pacer-presets-')),file=path.join(dir,'setup.json');
 try{
  for(const s of [
   {timezone:'Asia/Tokyo',startHour:7,endHour:23,weekdayWeights:Array(7).fill(1)},
   {timezone:'Asia/Tokyo',startHour:9,endHour:17,weekdayWeights:[0,1,1,1,1,1,0]},
   {timezone:zone,startHour:8,endHour:24,weekdayWeights:Array(7).fill(1)},
   {timezone:zone,startHour:9,endHour:19,weekdayWeights:[0,2,1,.5,1,1,0]}
  ]){
   Setup.save(file,answer(s));
   const before=fs.readFileSync(file,'utf8'),loaded=Setup.load(file).schedule,copy=structuredClone(loaded);
   assert.deepEqual(loaded,s);
   const opened=choices(loaded),edit=Pace.choose(opened,'custom');
   assert.equal(edit.guide,'custom');
   assert.deepEqual(edit.schedule,s,'Opening the editor must start from the saved hours and days.');
   assert.deepEqual(Pace.customize(opened).schedule,s);
   assert.deepEqual(loaded,copy);assert.equal(fs.readFileSync(file,'utf8'),before);
  }
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('8 AM to midnight, the hours Custom has always started with, still opens as Custom',()=>{
 assert.equal(Pace.mode({timezone:zone,startHour:8,endHour:24,weekdayWeights:Array(7).fill(1)}),'custom');
 for(const key of ['smooth','workdays']){
  const next=Pace.choose(choices(Pace.preset(key,'Asia/Tokyo')),'custom');
  assert.deepEqual(next.schedule,{timezone:'Asia/Tokyo',startHour:8,endHour:24,weekdayWeights:Array(7).fill(1)});
 }
});
test('looking at presets brings an existing custom schedule back, with the current time zone',()=>{
 const mine={timezone:zone,startHour:10,endHour:20,weekdayWeights:[0,2,1,.5,1,1,0]};
 let state=choices(mine);
 for(const key of ['waking','workhours','workdays','smooth'])state=Pace.choose(state,key);
 assert.equal(state.schedule.timezone,zone);
 state={...state,schedule:{...state.schedule,timezone:'Asia/Tokyo'}};
 assert.deepEqual(Pace.choose(state,'custom').schedule,{...mine,timezone:'Asia/Tokyo'});
 assert.deepEqual(mine.weekdayWeights,[0,2,1,.5,1,1,0]);
});
test('Change hours starts from the preset on screen, even when a custom schedule exists',()=>{
 const mine={timezone:zone,startHour:10,endHour:20,weekdayWeights:[0,2,1,.5,1,1,0]};
 const state=Pace.customize(Pace.choose(choices(mine),'workhours'));
 assert.equal(state.guide,'custom');
 assert.deepEqual(state.schedule,Pace.preset('workhours',zone));
 const same=choices(mine);
 assert.equal(Pace.choose(same,'custom'),same);
});

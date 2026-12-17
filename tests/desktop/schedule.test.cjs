'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Store}=require('../../build/app/providers/provider-readings.cjs');
const Pacing=require('../../build/app/pace/pacing.js');
const Budget=require('../../build/app/pace/budget-display.js');
const schedule={timezone:'UTC',startHour:9,endHour:17,weekdayWeights:[1,1,2,1,1,1,1]};
const now=Date.parse('2026-10-13T12:00:00Z');
function source(name){
 const codex=name==='Codex';
 const observations=[[8,18],[9,20],[12,24]].map(([hour,usedPercent])=>({
  limitId:codex?'codex':'claude-shared',slot:codex?'primary':'seven_day',
  source:codex?'official app-server automatic':'Official Claude Code /usage UI',
  startAt:'2026-10-12T09:00:00Z',resetAt:'2026-10-19T09:00:00Z',
  observedAt:new Date(now+(hour-12)*3600000).toISOString(),usedPercent
 }));
 const pace=Pacing.analyze(observations,now);
 pace.budget=Budget.display(pace,{history:observations});
 const at=pace.latest.observedAt;
 return codex?{observations,pace:[pace],lastSuccess:at}:
  {observations,source:{lastReceivedAt:at},access:{numeric:true},windows:[{slot:'seven_day',numeric:true,remaining:76,resetAt:pace.latest.resetAt,budget:pace.budget,pace}]};
}
for(const name of ['Claude','Codex'])test(name+' uses shared waking hours, Tuesday weight and observed baseline',()=>{
 const raw=source(name),original=structuredClone(raw);
 const {model,dashboard}=new Store({weekdayWeights:true,schedule}).update(name,raw,now);
 assert.deepEqual(raw,original);
 assert.equal(model.usedToday,4);
 assert.equal(model.daily,80*2/7-4);
 assert.equal(model.dailyPeriodEnd,'2026-10-14T09:00:00.000Z');
 const w=dashboard.windows[0];
 assert.equal(w.budget.todayHours,5);
 assert.equal(w.fixed.totalHours,56);
 assert.equal(w.fixed.remainingHours,45);
 assert.equal(w.fixed.weekdayPlanning.weightedRemainingHours,50);
 assert.deepEqual(w.weeklyCycle.preferences,schedule);
 assert.equal(w.fixed.elapsedPercent,14/64*100);
});
test('Repeated Claude responses without history retain a real first reading, never an assumed morning',()=>{
 const store=new Store({weekdayWeights:true,schedule});
 const raw=source('Claude'),w=raw.windows[0];
 delete raw.observations;
 delete w.budget;
 delete w.pace.budget;
 const first=store.update('Claude',raw,now);
 assert.equal(first.model.basis,'first-reading estimate');
 assert.equal(first.dashboard.windows[0].budget.allocationAt,new Date(now).toISOString());
 for(let i=1;i<=2;i++){
  const at=now+i*60000;
  raw.source.lastReceivedAt=w.pace.latest.observedAt=new Date(at).toISOString();
  w.remaining=w.pace.remaining=76-i;
  w.pace.latest.usedPercent=w.pace.used=24+i;
  const next=store.update('Claude',raw,at);
  assert.equal(next.model.usedToday,i);
  assert.equal(next.model.allocation,first.model.allocation);
  assert.equal(next.dashboard.windows[0].weeklyAllowances[0].allocation,first.model.allocation);
 }
});
test('A fresh reading just before wake does not establish the new day',()=>{
 const raw=source('Codex');
 const result=new Store({weekdayWeights:true,schedule:{...schedule,startHour:13}}).update('Codex',raw,now);
 assert.equal(result.model.dailyPeriodEnd,'2026-10-13T13:00:00.000Z');
 const next=new Store({weekdayWeights:true,schedule:{...schedule,startHour:12}});
 raw.lastSuccess=raw.pace[0].latest.observedAt=new Date(now-60000).toISOString();
 const pair=next.update('Codex',raw,now);
 assert.equal(pair.model.weeklyRemaining,76);
 assert.equal(pair.model.daily,null);
 assert.equal(pair.model.usedToday,null);
});
test('Invalid time zones, fractional hours, reversed hours and invalid weights are rejected',()=>{
 for(const patch of [{timezone:'bad/zone'},{startHour:1.5},{endHour:8},{weekdayWeights:[1,2]}]){
  assert.throws(()=>new Store({weekdayWeights:true,schedule:{...schedule,...patch}}));
 }
});
test('Archived observations are reprojected for the charts without editing saved records',()=>{
 const {History}=require('../../build/app/usage/weekly-history-store.cjs');
 const Series=require('../../build/app/pace/weekly-series.js');
 const history=new History();
 const raw=source('Claude');
 new Store({history}).update('Claude',raw,now);
 const before=history.fallback('Claude',now);
 const store=new Store({weekdayWeights:true,schedule,history});
 const archive=store.view('Claude',now);
 assert.equal(archive.model.daily,null);
 const curve=Series.view(archive.dashboard,now);
 assert.deepEqual(curve.cycle.preferences,schedule);
 assert.equal(curve.expected,14/64*100);
 assert.equal(Series.allowanceDays(curve,now).days.find(d=>d.current).allowance,80*2/7);
 assert.deepEqual(history.fallback('Claude',now),before);
 delete raw.observations;
 assert.equal(store.update('Claude',raw,now).model.usedToday,4);
});

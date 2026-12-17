const test=require('node:test'),assert=require('node:assert/strict');
const {Store}=require('../../build/app/providers/provider-readings.cjs'),{History}=require('../../build/app/usage/weekly-history-store.cjs');
const Series=require('../../build/app/pace/weekly-series.js'),Full=require('../../build/app/usage/fullscreen-model.js');
const iso=t=>new Date(t).toISOString();
const {raw,reset,week,schedule}=require('../fixtures/reset-fixtures.cjs');
for(const name of ['Codex','Claude','Gemini']){
 test(name+' expires at the provider boundary, then isolates a midday reset and retains only new usage after restart',()=>{
  const history=new History(),open=()=>new Store({history,schedule,weekdayWeights:true});
  let store=open();
  const old=raw(name,reset-1000,reset,97);
  const before=store.update(name,old,reset-1000);
  assert.equal(before.model.weeklyRemaining,3);
  for(const at of [reset,reset+7000]){
   const waiting=store.update(name,at===reset?old:null,at);
   assert.equal(Full.view(waiting.dashboard,at).available,false);
   assert.equal(Series.view(waiting.dashboard,at).ended,true);
  }
  const next=store.update(name,raw(name,reset+5000,reset+week,2),reset+10000);
  assert.equal(next.model.weeklyRemaining,98);assert.equal(next.model.usedToday,0);
  assert.ok(next.model.daily>0&&next.model.daily<14);
  assert.deepEqual(Series.view(next.dashboard,reset+10000).points.map(p=>p.used),[2]);
  store=open();
  const later=store.update(name,raw(name,reset+60000,reset+week,5),reset+60000);
  assert.equal(later.model.usedToday,3);assert.equal(later.model.daily,next.model.daily-3);
  assert.deepEqual(Series.view(later.dashboard,reset+60000).points.map(p=>p.used),[2,5]);
 });
 test(name+' early reset cannot be undone by a delayed reading from the superseded week after restart',()=>{
  const history=new History(),open=()=>new Store({history,schedule,weekdayWeights:true});
  const store=open(),prior=raw(name,reset-5000,reset+86400000,92);
  store.update(name,prior,reset-5000);
  const current=store.update(name,raw(name,reset,reset+week,0),reset);
  assert.equal(current.model.weeklyRemaining,100);
  const delayed=open().update(name,prior,reset+1000);
  assert.notEqual(delayed.model.weeklyRemaining,8);
  assert.equal(Series.view(delayed.dashboard,reset+1000).end,reset+week);
 });
}
test('Gemini does not reuse an unexpired five-minute cache after the weekly reset',async()=>{
 let clock=reset-1000,calls=0;
 const reader=require('../../build/app/providers/gemini.cjs').create({now:()=>clock,run:async()=>({groups:[{name:'Gemini Models',buckets:[{window:'weekly',remaining_fraction:++calls===1?.03:.99,reset_time:iso(clock<reset?reset:reset+week)}]}]})});
 await reader.read();clock=reset;const fresh=await reader.read();
 assert.equal(calls,2);assert.equal(fresh.windows[0].remaining,99);
});
test('weekly refresh is limited to one per provider and excludes paused, offline, sign-in and shorter limits',()=>{
 const due=require('../../build/app/usage/reset-check.cjs').create();
 const p={name:'Claude',windows:[{slot:'five_hour',resetAt:iso(reset-60000)},{slot:'seven_day',resetAt:iso(reset)}],collection:{state:'connected'}};
 assert.equal(due(p,reset-1),false);
 for(const c of [{state:'offline'},{state:'paused'},{state:'error',actionRequired:'sign-in'},{state:'refreshing'}])assert.equal(due({...p,collection:c},reset),false);
 assert.equal(due(p,reset),true);assert.equal(due(p,reset+15000),false);
 assert.equal(due({...p,name:'Codex',windows:[],weeklyArchive:{resetAt:iso(reset)}},reset),true);
 p.windows[1].resetAt=iso(reset+week);assert.equal(due(p,reset+week),true);
});
test('a five-hour reset refreshes the short limit without adding to the weekly budget',async()=>{
 let clock=reset-1000;
 const reader=require('../../build/app/providers/gemini.cjs').create({now:()=>clock,run:async()=>({groups:[{name:'Gemini Models',buckets:[
  {window:'weekly',remaining_fraction:.55,reset_time:iso(reset+86400000)},
  {window:'5h',remaining_fraction:clock<reset?.04:1,reset_time:iso(clock<reset?reset:reset+18000000)}
 ]}]})});
 const store=new Store({schedule,weekdayWeights:true}),before=store.update('Gemini',await reader.read(),clock);
 clock=reset;
 const after=store.update('Gemini',await reader.read(),clock);
 assert.equal(before.model.sessionRemaining,4);
 assert.equal(after.model.sessionRemaining,100);
 assert.equal(after.model.weeklyRemaining,55);assert.equal(before.model.daily,after.model.daily);
 assert.equal(after.model.resetAt,iso(reset+86400000));
});

test('a same-date drop shows reported weekly quota but never invents daily credit or merges chart segments',()=>{
 const store=new Store({schedule,weekdayWeights:true});
 store.update('Claude',raw('Claude',reset,reset+week,80),reset);
 const later=reset+60000;
 const next=store.update('Claude',raw('Claude',later,reset+week,30),later);
 assert.equal(next.model.weeklyRemaining,70);assert.equal(next.model.daily,null);
 const chart=Series.view(next.dashboard,later);
 assert.equal(chart.end,reset+week);assert.equal(chart.decreases,1);assert.equal(chart.segments.length,2);
});

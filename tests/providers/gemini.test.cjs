const {test}=require('node:test'),assert=require('node:assert/strict');
const {parse,create}=require('../../build/app/providers/gemini.cjs');
const now=Date.parse('2026-09-12T23:00:00Z');
function report(){
 return {status:'SUCCESS',command:{name:'usage',data:{groups:[
 {name:'Claude',buckets:[{window:'weekly',remaining_fraction:.25,reset_time:'2026-09-17T18:40:27Z'}]},
 {name:'Gemini Models',buckets:[{window:'weekly',remaining_fraction:.86,reset_time:'2026-09-17T18:40:27Z'},{window:'5h',remaining_fraction:.95,reset_time:'2026-09-13T03:48:04Z'}]}]}}};
}
test('reads Gemini only, refuses non-usage data and invalid weekly readings',()=>{
 const data=report(),rows=parse(data,now);
 assert.deepEqual(rows.map(r=>r.usedPercent),[14,5]);
 for(const fraction of [null,'1',1.2,-.1,undefined]){
  const v=report();v.command.data.groups[1].buckets[0].remaining_fraction=fraction;
  assert.throws(()=>parse(v,now));
 }
 assert.throws(()=>parse({...data,status:'FAILED'},now));
 assert.throws(()=>parse(data,now+7*86400000));
 assert.throws(()=>parse({groups:[data.command.data.groups[0]]},now));
 data.command.data.groups[1].buckets[0].remaining_fraction=0;
 assert.equal(parse(data,now)[0].usedPercent,100);
});
test('one read per interval, forced refresh and sign-in guidance',async()=>{
 let calls=0;const g=create({now:()=>now,run:async()=>{calls++;return report()}});
 await Promise.all([g.read(),g.read()]);await g.read();assert.equal(calls,1);
 await g.read(true);assert.equal(calls,2);
 const failed=create({run:async()=>{throw Error('Please sign in to view account usage.')}});
 assert.equal((await failed.read()).actionRequired,'sign-in');
});
test('real pacing pipeline keeps Gemini separate and produces daily, weekly and session metrics',async()=>{
 const g=create({now:()=>now,run:async()=>report()});
 const schedule={timezone:'America/New_York',startHour:7,endHour:23,weekdayWeights:[1,1,.5,1,1,1,1]};
 const store=new(require('../../build/app/providers/provider-readings.cjs').Store)({schedule,weekdayWeights:true});
 const pair=store.update('Gemini',await g.read(),now);
 assert.equal(pair.model.collection.state,'connected');assert.equal(pair.model.weeklyRemaining,86);
 assert.equal(pair.model.sessionRemaining,95);assert.ok(Number.isFinite(pair.model.daily));
 const chart=require('../../build/app/pace/weekly-series.js').view(pair.dashboard,now);
 assert.equal(chart.available,true);assert.equal(chart.latest.used,14);
 assert.equal(chart.cycle.preferences.timezone,schedule.timezone);
 const view=require('../../build/app/usage/fullscreen-model.js').view(pair.dashboard,now);
 assert.equal(view.week.remaining,86);assert.equal(view.constraints.length,1);assert.equal(view.constraints[0].remaining,95);
 const stale=store.update('Gemini',{error:'Sign in',actionRequired:'sign-in'},now+1000);
 assert.equal(stale.model.collection.actionRequired,'sign-in');assert.equal(stale.model.daily,null);
});

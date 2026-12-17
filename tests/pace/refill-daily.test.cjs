// A confirmed full Claude weekly refill before the same reported reset starts a
// new daily budget from the refilled balance. Spending before the refill is
// archived but never debited again.
const test=require('node:test'),assert=require('node:assert/strict');
const {Store}=require('../../build/app/providers/provider-readings.cjs'),{History}=require('../../build/app/usage/weekly-history-store.cjs');
const Series=require('../../build/app/pace/weekly-series.js'),Weights=require('../../build/app/pace/weekday-weights.js');
const P=require('../../build/app/pace/pacing.js'),Budget=require('../../build/app/pace/budget-display.js');
const {raw,reset,schedule}=require('../fixtures/reset-fixtures.cjs');
const H=3600000,day=reset-2*86400000-6*H; // 2026-09-12T08:00Z, a Saturday; reset is Monday 14:00Z.
const close=(a,b,m)=>assert.ok(Math.abs(a-b)<1e-7,`${m??''} ${a} != ${b}`);
const weekly=pair=>pair.dashboard.windows.find(w=>w.slot==='seven_day'||w.limitId==='codex');
const share=(at,prefs=schedule)=>Weights.allocation(100,at,day+14*H,reset,prefs).amount;
function run(store,readings,name='Claude'){
 let pair;for(const [h,used] of readings)pair=store.update(name,raw(name,day+h*H,reset,used),day+h*H);return pair;
}
const open=(history=new History(),prefs=schedule)=>new Store({history,schedule:prefs,weekdayWeights:true});
const midday=[[0,90],[4,98],[4.5,0],[5,5]];

test('a midday refill sets today from the refilled balance and never debits earlier spending',()=>{
 const pair=run(open(),midday),w=weekly(pair),refillAt=day+4.5*H;
 assert.equal(w.budget.status,'budget');
 close(w.budget.allocation,share(refillAt),'allocation');close(w.budget.allocation,100*9.5/29.5);
 assert.equal(w.budget.usedToday,5);assert.equal(w.budget.baselineUsed,0);
 assert.equal(w.budget.allocationAt,new Date(refillAt).toISOString());
 close(pair.model.daily,share(refillAt)-5);assert.equal(pair.model.usedToday,5);
 // The ideal share restarts at the refill and runs through the same reported reset.
 const ideal=100*0.5/29.5;
 close(w.fixed.elapsedPercent,ideal,'elapsed');close(w.fixed.gap,5-ideal,'gap');
 // Days chart: the refill day uses the same allocation and counts only post-refill use.
 const v=Series.view(pair.dashboard,day+5*H),today=Series.allowanceDays(v,day+5*H).days.find(d=>d.day==='2026-09-12');
 assert.equal(today.allowanceKind,'saved');close(today.allowance,share(refillAt));
 assert.equal(today.actual.used,5);assert.equal(today.baselineUsed,0);
 // Raw archive, full samples and provider identity are preserved.
 assert.deepEqual(v.points.map(p=>p.used),[90,98,0,5]);
 assert.equal(w.source,'Official Claude Code /usage UI');assert.equal(w.resetAt,new Date(reset).toISOString());
});

test('restart, repeated readings and the next morning keep the post-refill baseline',()=>{
 const history=new History();
 run(open(history),[[0,90],[4,98],[4.5,0],[4.75,0]]);
 const again=open(history).update('Claude',raw('Claude',day+5.5*H,reset,7),day+5.5*H),w=weekly(again);
 close(w.budget.allocation,share(day+4.5*H));assert.equal(w.budget.usedToday,7);
 // Next morning: a post-refill reading just before wake reconstructs the morning baseline.
 const store=open(history);
 run(store,[[23.9,20],[24.1,20]]);
 const next=weekly(store.update('Claude',raw('Claude',day+25*H,reset,24),day+25*H));
 assert.equal(next.budget.basis,'morning reconstructed');assert.equal(next.budget.baselineUsed,20);
 close(next.budget.allocation,80*14/20);assert.equal(next.budget.usedToday,4);
});

test('a pre-refill reading cannot reconstruct the morning of a refill just after wake',()=>{
 const pair=run(open(),[[-0.1,98],[0.05,0],[1,3]]),w=weekly(pair);
 assert.equal(w.budget.basis,'first-reading estimate');assert.equal(w.budget.baselineUsed,0);
 close(w.budget.allocation,share(day+0.05*H));assert.equal(w.budget.usedToday,3);
});

test('weekday weights apportion the refilled balance through the real reset',()=>{
 const prefs={...schedule,weekdayWeights:[0.5,1,1,1,1,1,2]},pair=run(open(new History(),prefs),midday),w=weekly(pair);
 close(w.budget.allocation,share(day+4.5*H,prefs));
 close(w.budget.allocation,100*9.5*2/(9.5*2+14*0.5+6));
});

test('a source budget from before the refill cannot override the refilled baseline',()=>{
 const at=day+5*H,row=(h,used)=>raw('Claude',day+h*H,reset,used).observations[0];
 const rows=[row(0,3),row(4,98),row(4.5,0),row(5,5)],source=raw('Claude',at,reset,5);
 // The collector missed the refill: its baseline is the 3% morning reading.
 source.observations=rows;source.windows[0].budget=Budget.display(P.analyze([rows[3]],at),{history:[rows[0],rows[3]]});
 assert.equal(source.windows[0].budget.baselineUsed,3);
 const scheduled=weekly(new Store({schedule,weekdayWeights:true}).update('Claude',structuredClone(source),at));
 assert.equal(scheduled.budget.baselineUsed,0);close(scheduled.budget.allocation,share(day+4.5*H));
 const unscheduled=weekly(new Store({weekdayWeights:true}).update('Claude',structuredClone(source),at));
 assert.notEqual(unscheduled.budget.status,'budget');assert.equal(unscheduled.budget.today,null);
});

test('ambiguous decreases and unsupported providers keep the conservative default',()=>{
 for(const [name,readings] of [['Claude',[[0,60],[4,80],[4.5,30],[5,35]]],['Codex',midday]]){
  const w=weekly(run(open(),readings,name));
  assert.notEqual(w.budget.status,'budget',name);assert.match(w.budget.reason,/decreased/,name);
 }
});

test('without a refill the daily budget is unchanged',()=>{
 const w=weekly(run(open(),[[0,40],[4,45]]));
 close(w.budget.allocation,60*14/(14+14+6));assert.equal(w.budget.usedToday,5);assert.equal(w.budget.basis,'morning reading');
});

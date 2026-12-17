'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),W=require('../../build/app/pace/weekday-weights.js'),Plan=require('../../build/app/pace/weekday-plan.cjs'),Active=require('../../build/app/pace/active-time.js'),P=require('../../build/app/pace/pacing.js'),B=require('../../build/app/pace/budget-display.js'),D=require('../../build/app/usage/dashboard-model.cjs'),M=require('../../build/app/usage/models.cjs'),Series=require('../../build/app/pace/weekly-series.js'),Chart=require('../../build/app/charts/weekly-chart.js'),Insights=require('../../build/app/strip/popup-insights.js'),Store=require('../../build/app/providers/provider-readings.cjs').Store;
const H=3600000,T=s=>Date.parse(s),iso=t=>new Date(t).toISOString(),plain={timezone:'America/Los_Angeles',startHour:8,endHour:24},prefs={...plain,weekdayWeights:[...W.DEFAULT]},close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`),clone=v=>JSON.parse(JSON.stringify(v));
function source(name='Codex',start=T('2026-10-12T15:00:00Z'),morning=T('2026-10-13T15:00:00Z'),latest=morning+3*H,base=20,used=24){
 const row=(at,value,slot=name==='Codex'?'primary':'seven_day')=>({limitId:name==='Codex'?'codex':'claude-shared',slot,usedPercent:value,startAt:iso(start),resetAt:iso(start+7*24*H),observedAt:iso(at),source:name==='Codex'?'official app-server automatic':'Official Claude Code /usage UI',startInferred:true});
 const history=[row(morning,base),row(latest,used)],p=P.analyze(history,latest,plain);p.budget=B.display(p,{history,allocations:B.recordAllocations(history,plain)});
 if(name==='Codex')return {settings:plain,lastSuccess:iso(latest),observations:history,pace:[p]};
 return {settings:plain,source:{lastReceivedAt:iso(latest)},access:{numeric:true},windows:[{slot:'seven_day',numeric:true,remaining:p.remaining,resetAt:p.latest.resetAt,budget:p.budget,pace:p},{slot:'five_hour',numeric:true,remaining:70,resetAt:iso(latest+2*H),pace:{latest:row(latest,30,'five_hour'),used:30,remaining:70,totalActiveHours:5,remainingActiveHours:2,activePreferences:plain}}]};
}
test('Full Tue and Thu receive 75% and 50% of the same normal-day allowance',()=>{
 const start=T('2026-10-12T15:00:00Z'),reset=start+7*24*H,remaining=100,shares=Array.from({length:7},(_,i)=>{const at=start+i*24*H;return W.allocation(remaining,at,at+24*H,reset,prefs);});
 // Use a single decision horizon for all day shares, rather than granting remaining twice.
 const units=W.duration(start,reset,prefs),amounts=Array.from({length:7},(_,i)=>100*W.duration(start+i*24*H,start+(i+1)*24*H,prefs)/units);
 close(amounts[1]/amounts[0],.75);close(amounts[3]/amounts[0],.5);close(amounts.reduce((a,b)=>a+b),100);assert.ok(shares.every(s=>s.amount>=0&&s.amount<=remaining));
});
test('All other weekday coefficients are exactly one and reduced shares are redistributed',()=>{
 for(const day of ['2026-10-12','2026-10-14','2026-10-16','2026-10-17','2026-10-18'])assert.equal(W.dayWeight(day,prefs),1);
 const a=T('2026-10-12T15:00:00Z'),b=a+7*24*H;close(W.duration(a,b,prefs)/H,100);close(W.allocation(100,a,a+24*H,b,prefs).amount,16);
});
test('A horizon with only normal weekdays preserves the original allowance exactly',()=>{
 const a=T('2026-10-16T15:00:00Z'),b=T('2026-10-18T21:00:00Z'),d=T('2026-10-17T15:00:00Z');close(W.duration(a,b,prefs),Active.duration(a,b,plain));close(W.allocation(61,a,d,b,prefs).amount,61*Active.duration(a,d,plain)/Active.duration(a,b,plain));
});
test('Explicit all-one weights preserve the old uniform allocation and ideal mathematics',()=>{
 const neutral={...plain,weekdayWeights:[...W.UNIFORM]},a=T('2026-10-13T18:20:00Z'),b=T('2026-10-20T07:48:38Z'),d=T('2026-10-14T15:00:00Z');close(W.duration(a,b,neutral),Active.duration(a,b,plain));close(W.allocation(87,a,d,b,neutral).amount,87*Active.duration(a,d,plain)/Active.duration(a,b,plain));
});
test('Partial current days and partial reset days are weighted by eligible time',()=>{
 const a=T('2026-10-14T23:00:00Z'),wake=T('2026-10-15T15:00:00Z'),end=T('2026-10-15T19:00:00Z');close(W.duration(a,end,prefs)/H,10);close(W.allocation(100,a,wake,end,prefs).amount,80);close(100*W.duration(wake,end,prefs)/W.duration(a,end,prefs),20);
});
test('A reset in quiet hours does not invent eligible time for the next day',()=>{
 const a=T('2026-10-15T15:00:00Z'),end=T('2026-10-16T12:00:00Z');close(W.duration(a,end,prefs)/H,8);close(W.allocation(37,a,end,end,prefs).amount,37);
});
test('After-midnight use belongs to the preceding waking weekday until exactly 8 AM',()=>{
 assert.equal(W.at(T('2026-10-14T07:30:00Z'),prefs),.75);assert.equal(W.period(T('2026-10-14T07:30:00Z'),prefs).day,'2026-10-13');assert.equal(W.at(T('2026-10-14T15:00:00Z'),prefs),1);assert.equal(W.at(T('2026-10-16T07:30:00Z'),prefs),.5);assert.equal(W.at(T('2026-10-16T15:00:00Z'),prefs),1);
});
test('A configured 10 AM boundary is honored for weekday attribution',()=>{
 const custom={...prefs,startHour:10};assert.equal(W.at(T('2026-10-14T16:59:59Z'),custom),.75);assert.equal(W.at(T('2026-10-14T17:00:00Z'),custom),1);
});
test('Spring and fall DST waking days preserve the real 23/25-hour domains and waking units',()=>{
 for(const [now,length]of [['2026-03-08T10:00:00Z',23],['2026-11-01T10:00:00Z',25]]){const day=W.period(T(now),prefs);assert.equal(day.end-day.start,length*H);close(W.duration(day.start,day.end,prefs)/H,16);}
});
test('DST weeks conserve the quota with exactly the eligible weighted hours',()=>{
 for(const [a,b]of [['2026-03-05T16:00:00Z','2026-03-12T15:00:00Z'],['2026-10-29T15:00:00Z','2026-11-05T16:00:00Z']]){const start=T(a),end=T(b),total=W.duration(start,end,prefs);close(total/H,100);let sum=0;for(let at=start;at<end;){const period=W.period(at,prefs),next=Math.min(end,period.end);sum+=W.duration(at,next,prefs)/total*83;at=next;}close(sum,83);}
});
test('Saved Tuesday plans are repriced from the original morning, with use deducted once',()=>{
 const start=T('2026-10-13T07:48:38Z'),morning=T('2026-10-13T15:00:00Z'),now=T('2026-10-14T07:30:00Z'),raw=source('Codex',start,morning,now,4,11),old=raw.pace[0].budget,b=Plan.project('Codex',raw,now).pace[0].budget;close(b.allocation,11.52);assert.equal(b.usedToday,7);close(b.today,4.52);assert.equal(b.baselineUsed,old.baselineUsed);assert.equal(b.allocationAt,old.allocationAt);assert.equal(b.record.referenceAt,old.record.referenceAt);assert.equal(b.day,'2026-10-13');assert.equal(b.weekdayPlanning.dayWeight,.75);
});
test('Elapsed time, refreshes and restarting cannot reprice the same day from the later remaining balance',()=>{
 const raw=source(),at=T(raw.pace[0].latest.observedAt),first=Plan.project('Codex',raw,at),later=Plan.project('Codex',raw,at+2*H);assert.equal(first.pace[0].budget.allocation,later.pace[0].budget.allocation);assert.equal(first.pace[0].budget.today,later.pace[0].budget.today);assert.deepEqual(Plan.project('Codex',first,at),first);assert.deepEqual(Plan.project('Codex',clone(raw),at),first);
});
test('Negative daily balances remain negative rather than granting a new allowance',()=>{
 const raw=source('Claude',T('2026-10-10T12:00:00Z'),T('2026-10-13T15:00:00Z'),T('2026-10-14T07:30:00Z'),50,65),b=Plan.project('Claude',raw,T('2026-10-14T07:30:00Z')).windows[0].budget;close(b.allocation,50*12/52);assert.equal(b.usedToday,15);close(b.today,50*12/52-15);assert.ok(b.today<0);assert.equal(b.hourly,null);
});
test('Missing or conflicting morning evidence withholds a weighted budget rather than guessing',()=>{
 for(const change of [b=>delete b.record,b=>b.record.remainingAtAllocation++,b=>b.usedToday++,b=>b.record.epoch='different-cycle',b=>b.record.day='2026-10-15',b=>b.record.periodEnd=iso(T(b.record.periodEnd)+H)]){const raw=source();change(raw.pace[0].budget);const b=Plan.project('Codex',raw,T(raw.pace[0].latest.observedAt)).pace[0].budget;assert.equal(b.status,'unknown');assert.equal(b.today,null);assert.equal(b.allocation,null);}
});
test('Claude five-hour quota, use, reset, timing and pacing remain byte-for-byte unchanged',()=>{
 const raw=source('Claude'),before=JSON.stringify(raw.windows[1]),result=Plan.project('Claude',raw,T(raw.source.lastReceivedAt));assert.equal(JSON.stringify(result.windows[1]),before);assert.equal(JSON.stringify(raw.windows[1]),before);
});
test('Projection never mutates actual reports, observations or source records',()=>{
 for(const name of ['Codex','Claude']){const raw=source(name),before=JSON.stringify(raw),weighted=Plan.project(name,raw);assert.equal(JSON.stringify(raw),before);if(name==='Codex'){assert.deepEqual(weighted.observations,raw.observations);assert.deepEqual(weighted.pace[0].latest,raw.pace[0].latest);}else assert.deepEqual(weighted.windows[0].pace.latest,raw.windows[0].pace.latest);}
});
test('Weighted weekly ideal and pacing comparison use exactly the same series arithmetic',()=>{
 for(const name of ['Codex','Claude']){const raw=source(name),now=T(name==='Codex'?raw.lastSuccess:raw.source.lastReceivedAt),weighted=Plan.project(name,raw,now),dash=D.build(name,weighted,now),w=dash.windows[0],v=Series.view(dash,now);close(v.expected,w.fixed.elapsedPercent);close(v.delta,w.fixed.gap);assert.equal(v.latest.used,w.used);assert.equal(v.plan.points[0].used,0);assert.equal(v.plan.points.at(-1).used,100);close(v.plan.totalWeightedHours,100);}
});
test('All four graph variants retain absolute usage and y scale while ideal slope follows weekday shares',()=>{
 const raw=source(),now=T(raw.lastSuccess),dash=D.build('Codex',Plan.project('Codex',raw,now),now),weekly=Series.view(dash,now),day=Series.today(weekly,now);for(const v of [weekly,day]){assert.equal(v.maxUsed,weekly.maxUsed);assert.ok(Chart.svg(v,800,180,125).includes('data-chart-y-max="125"'));for(const p of v.plan.points)close(p.used,Series.idealAt(weekly.plan,p.at));}
 const start=weekly.start,tue=T('2026-10-13T15:00:00Z'),thu=T('2026-10-15T15:00:00Z'),mon=Series.idealAt(weekly.plan,start+24*H)-Series.idealAt(weekly.plan,start);close((Series.idealAt(weekly.plan,tue+24*H)-Series.idealAt(weekly.plan,tue))/mon,.75);close((Series.idealAt(weekly.plan,thu+24*H)-Series.idealAt(weekly.plan,thu))/mon,.5);
});
test('New reset epochs do not carry old daily usage or reuse an old allocation record',()=>{
 const raw=source(),first=Plan.project('Codex',raw,T(raw.lastSuccess));raw.pace[0].latest.resetAt=iso(T(raw.pace[0].latest.resetAt)+24*H);const changed=Plan.project('Codex',raw,T(raw.lastSuccess));assert.equal(changed.pace[0].budget.status,'unknown');assert.equal(changed.pace[0].budget.today,null);assert.equal(first.pace[0].budget.usedToday,4);
});
test('Invalid coefficients and zero eligible horizons never divide by zero',()=>{
 for(const values of [[],[1,1,1,1,1,1,-1],[1,1,1,1,1,1,Infinity]])assert.throws(()=>W.duration(T('2026-10-13T15:00Z'),T('2026-10-14T15:00Z'),{...plain,weekdayWeights:values}));const noTime=W.allocation(40,T('2026-10-14T07:00Z'),T('2026-10-14T12:00Z'),T('2026-10-14T12:00Z'),prefs);assert.equal(noTime.amount,0);assert.equal(W.plan(40,T('2026-10-14T07:00Z'),T('2026-10-14T12:00Z'),T('2026-10-14T08:00Z'),prefs).nominalPerHour,null);
});
test('Malformed or failed responses preserve the last good weighted reading without refreshing its source time',()=>{
 const raw=source(),now=T(raw.lastSuccess),store=new Store({weekdayWeights:true}),good=store.update('Codex',raw,now),bad=clone(raw);bad.pace[0].activePreferences.timezone='Wrong/Zone';const failed=store.update('Codex',bad,now+60000);assert.equal(failed.model.lastKnown.daily,good.model.daily);assert.equal(failed.model.lastKnown.observedAt,good.model.observedAt);assert.equal(failed.dashboard.windows[0].lastKnown.budget.allocation,good.dashboard.windows[0].budget.allocation);
});
test('Provider pipeline makes compact, dashboard and graph values coherent with original usage',()=>{
 for(const name of ['Codex','Claude']){const raw=source(name),now=T(name==='Codex'?raw.lastSuccess:raw.source.lastReceivedAt),pair=new Store({weekdayWeights:true}).update(name,raw,now),w=pair.dashboard.windows[0];assert.equal(pair.model.daily,w.budget.today);assert.equal(pair.model.usedToday,w.budget.usedToday);assert.equal(pair.model.allocation,w.budget.allocation);close(Series.view(pair.dashboard,now).expected,w.fixed.elapsedPercent);assert.equal(pair.model.usedToday,4);}
});
test('Physical wake-day metrics and measured-rate scenarios remain actual clock-time quantities',()=>{
 const raw=source(),now=T(raw.lastSuccess),d=D.build('Codex',Plan.project('Codex',raw,now),now),w=d.windows[0],i=Insights.summarize(d,w,now);assert.equal(w.fixed.totalHours,112);assert.equal(w.fixed.remainingHours,raw.pace[0].remainingActiveHours);assert.equal(i.plan.wakingDays,w.fixed.remainingHours/16);close(i.plan.averagePerHour,w.remaining/w.fixed.remainingHours);close(Insights.scenario(w,i.plan.averagePerDay,now).rawLeft,0);assert.equal(i.plan.weighted,true);
});
test('Sequential morning allocations consume exactly the original balance when each saved plan is followed',()=>{
 const start=T('2026-10-12T15:00:00Z'),reset=T('2026-10-19T20:00:00Z'),initial=87;let remaining=initial,total=0,nominal=null;
 for(let at=start;at<reset;){const next=Math.min(reset,W.period(at,prefs).end),share=W.allocation(remaining,at,next,reset,prefs),normal=remaining/(W.duration(at,reset,prefs)/H);if(nominal===null)nominal=normal;else close(normal,nominal);total+=share.amount;remaining-=share.amount;at=next;}
 close(total,initial);close(remaining,0);
});
test('The popup history axis and four-plot ideal use the same weighted progress at every source report',()=>{
 const raw=source(),now=T(raw.lastSuccess),d=D.build('Codex',Plan.project('Codex',raw,now),now),w=d.windows[0],v=Series.view(d,now);assert.equal(w.chartAxis,'weighted waking time');for(const point of w.chart)close(point.x*100,Series.idealAt(v.plan,T(point.at)));
});

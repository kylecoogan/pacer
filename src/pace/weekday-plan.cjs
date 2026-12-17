'use strict';
const Schedule=require('./schedule.cjs');
const Series=require('./weekly-series.js');
const Active=require('./active-time.js'),Weights=require('./weekday-weights.js'),Budget=require('./budget-display.js');
const copy=v=>JSON.parse(JSON.stringify(v)),time=v=>typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
function eligible(name,w){
 if(name==='Claude'&&w.slot==='seven_day_fable'&&w.numeric===false)return false;
 const p=name==='Codex'?w:w.pace,o=p?.latest,start=time(o?.startAt),end=time(o?.resetAt);
 return !!o&&start!==null&&end!==null&&end-start<=32*86400000&&(name==='Codex'?o.limitId==='codex'&&end-start>=6*86400000:['seven_day','seven_day_fable'].includes(w.slot));
}
function reprice(b,p,prefs,now,point=null){
 if(!b||b.status!=='budget')return b;
 const saved=Schedule.baseline(b,p);
 // A baseline read before a confirmed refill would debit spending the refill erased.
 if(saved&&point&&time(saved.r.referenceAt)<point.at)return {...b,status:'unknown',today:null,allocation:null,hourly:null,rawHourly:null,label:null,reason:'The saved baseline predates the confirmed weekly refill; no new budget is inferred.'};
 if(!saved)return {...b,status:'unknown',today:null,allocation:null,hourly:null,rawHourly:null,label:null,reason:'The weekday plan needs the original saved morning baseline; no new budget is inferred.'};
 const {r,o,begin,end,reset}=saved;
 const savedPrefs={...r.preferences,weekdayWeights:[...prefs.weekdayWeights]},share=Weights.allocation(r.remainingAtAllocation,begin,end,reset,savedPrefs);if(!share)return {...b,status:'unknown',today:null,allocation:null,hourly:null,label:null,reason:'The saved reset horizon is unconfirmed.'};
 const allocation=share.amount,today=allocation-b.usedToday,hours=Active.duration(now,end,savedPrefs)/Active.HOUR,rawHourly=hours>0?today/hours:null,policy={version:Weights.VERSION,weights:[...prefs.weekdayWeights],day:r.day,dayWeight:Weights.dayWeight(r.day,savedPrefs),sourceAllocation:b.allocation,morningRemaining:r.remainingAtAllocation,weightedDayHours:share.weightedDayHours,weightedHorizonHours:share.weightedHorizonHours,baselineUsed:r.baselineUsed,allocationAt:r.allocationAt,referenceAt:r.referenceAt,resetAt:o.resetAt};
 return {...b,allocation,today,label:Budget.label(today),todayHours:hours,rawHourly,hourly:rawHourly===null?null:Math.max(0,rawHourly),overspent:Math.max(0,-today),weekdayPlanning:policy,record:{...r,allocation,originalAllocation:r.allocation,weekdayPlanning:policy}};
}
function project(name,input,now=Date.now(),values=Weights.DEFAULT,schedule=null,retained=[]){
 if(!input||typeof input!=='object')return input;const raw=copy(input);if(!schedule&&raw.weekdayPlanning?.version===Weights.VERSION)return raw;
 const windows=name==='Codex'?raw.pace:raw.windows;if(!Array.isArray(windows))return raw;
 for(const w of windows){if(!eligible(name,w))continue;const p=name==='Codex'?w:w.pace,o=p.latest,start=time(o.startAt),reset=time(o.resetAt),observed=time(o.observedAt);if(start===null||reset===null||observed===null||reset<=start)continue;
  const point=schedule?Schedule.apply(name,raw,w,p,now,schedule,retained):Schedule.refill(name,raw,p);
  const prefs=Active.prefs({...p.activePreferences,...(!p.activePreferences?raw.settings:{}),weekdayWeights:[...values]});
  const from=point?.at??start,plan=Weights.plan(p.remaining,from,reset,now,prefs);
  const total=Weights.duration(from,reset,prefs)/Active.HOUR;
  const elapsed=Weights.duration(from,observed,prefs)/Active.HOUR;
  // Use the same remaining-hours curve as the weekly graph and agent report.
  const guide=point?Series.ideal({...o,preferences:prefs},point):null;
  const share=t=>guide?Series.idealAt(guide,t)/100:total>0?Weights.duration(from,Math.min(reset,Math.max(from,t)),prefs)/Active.HOUR/total:0;
  p.activePreferences=prefs;
  p.weightedTotalActiveHours=total;
  p.weightedElapsedActiveHours=elapsed;
  p.weightedRemainingActiveHours=plan.weightedRemainingHours;
  p.elapsed=share(observed);
  p.elapsedNow=share(now);
  p.gap=point&&!guide?null:p.used-100*p.elapsed;
  p.idealRemaining=point&&!guide?null:100*(1-p.elapsedNow);
  p.fixedHourlyTarget=total>0?(100-(point?.used??0))/total:null;
  p.sustainablePerActiveHour=plan.currentPerHour;
  p.sustainablePerDay=plan.nominalPerHour===null?null:plan.nominalPerHour*(prefs.endHour-prefs.startHour);
  p.weekdayPlanning=plan;
  if(!['future','reset','exhausted','missing','no-active-time'].includes(p.state))p.state=Math.abs(p.gap)<=5?'on-pace':p.gap>5?'too-fast':'too-slow';
  const sourceBudget=name==='Codex'?p.budget:w.budget??p.budget,weightedBudget=reprice(sourceBudget,p,prefs,now,point);if(name==='Codex')p.budget=weightedBudget;else{if(w.budget!==undefined)w.budget=weightedBudget;if(p.budget!==undefined)p.budget=weightedBudget;}
 }
 if(schedule)raw.settings={...raw.settings,...schedule};
 raw.weekdayPlanning={version:Weights.VERSION,weights:[...values]};return raw;
}
function archive(value){if(!value?.weeklyCycle?.preferences)return value;const result=copy(value);result.weeklyCycle.preferences.weekdayWeights=[...Weights.DEFAULT];return result;}
module.exports={project,reprice,eligible,archive};

'use strict';
const Active=require('./active-time.js');
const Pacing=require('./pacing.js');
const Budget=require('./budget-display.js');
const Weights=require('./weekday-weights.js');
const Allowances=require('../usage/allowance-history.cjs');
const Series=require('./weekly-series.js');
const RECONSTRUCTION_MS=15*60000;

function normalize({timezone,startHour,endHour,weekdayWeights}){
 if(typeof timezone!=='string'||!timezone.trim()||startHour>=endHour)throw Error('Provide a timezone and a nonempty waking interval.');
 return Active.prefs({timezone,startHour,endHour,weekdayWeights:[...Weights.weights({weekdayWeights:weekdayWeights??Weights.DEFAULT})]});
}

function sameHours(a,b){
 return a?.timezone===b.timezone&&a.startHour===b.startHour&&a.endHour===b.endHour;
}

// Recovery and weekday repricing must accept exactly the same saved records.
function baseline(b,p){
 if(b?.status!=='budget')return null;
 const time=Series.time,finite=Number.isFinite;
 const r=b.record,o=p.latest,begin=time(r?.allocationAt),end=time(r?.periodEnd),reset=time(o.resetAt),observed=time(o.observedAt),reference=time(r?.referenceAt),epoch=JSON.stringify([o.limitId,o.slot,time(o.startAt),reset]);
 const period=r&&begin!==null?Weights.period(begin,r.preferences):null;
 const valid=r&&r.epoch===epoch&&begin!==null&&begin>=time(o.startAt)
  &&end!==null&&reset!==null&&reference!==null&&reference<=observed&&begin<=observed
  &&end>begin&&end===Math.min(period.end,reset)&&r.day===period.day
  &&finite(r.baselineUsed)&&finite(r.remainingAtAllocation)&&r.remainingAtAllocation>=0
  &&Math.abs(r.remainingAtAllocation-Math.max(0,100-r.baselineUsed))<1e-7
  &&finite(b.usedToday)&&b.usedToday>=0&&Math.abs(p.used-r.baselineUsed-b.usedToday)<1e-7
  &&finite(b.allocation)&&finite(b.today)&&Math.abs(b.allocation-b.usedToday-b.today)<1e-7;
 return valid?{r,o,begin,end,reset}:null;
}

// Both the projection and chart supply sorted, deduplicated observations.
function conflictingTimes(rows){
 const conflicts=new Set();
 for(let i=1;i<rows.length;i++){
  const at=Date.parse(rows[i].observedAt);
  if(at===Date.parse(rows[i-1].observedAt))conflicts.add(at);
 }
 return conflicts;
}

// Only the nearest observations around each boundary can establish its baseline.
// Keep the complete series for the usage-decrease check and pace analysis.
function allocations(rows,prefs,conflicts){
 const boundaries=new Set();
 let previous,period;
 for(const row of rows){
  const at=Date.parse(row.observedAt);
  if(!period||at>=period.end){
   period=Weights.period(at,prefs);
   if(previous&&at-period.start<=RECONSTRUCTION_MS)boundaries.add(previous);
   boundaries.add(row);
  }
  previous=row;
 }
 return Budget.recordAllocations([...boundaries],prefs).map(record=>{
  // A conflicting pre-wake sample cannot prove usage stayed flat across wake.
  const [before,after]=record.sources;
  if(record.basis==='morning reconstructed'&&conflicts.has(Date.parse(before.observedAt))){
   return Budget.recordAllocations([after],prefs)[0];
  }
  return record;
 });
}

// Valid observations of the latest reading's provider cycle, oldest first.
function cycleRows(o,inputs){
 const unique=new Map();
 for(let row of inputs){
  // Restore the Fable counter only from observations explicitly paired
  // by the collector. It has its own balance, even on a shared deadline.
  if(o.slot==='seven_day_fable'&&row?.slot==='seven_day'&&Number.isFinite(row.fableUsedPercent)){
   row={...row,slot:'seven_day_fable',usedPercent:row.fableUsedPercent};
  }
  if(!row||row.source!==o.source||Pacing.key(row)!==Pacing.key(o)||Pacing.timestamp(row.observedAt)>Date.parse(o.observedAt))continue;
  try{Pacing.validate(row);}catch{continue;}
  const key=JSON.stringify([Date.parse(row.observedAt),row.usedPercent]);
  unique.set(key,Series.mergeSample(unique.get(key),row));
 }
 return [...unique.values()].sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt));
}

// A confirmed refill inside one reported cycle starts a new spending
// baseline. Earlier readings stay in the archive but never set a budget again.
function since(point,rows){
 return point?rows.filter(row=>Date.parse(row.observedAt)>=point.at):rows;
}

function refill(name,raw,p,retained=[]){
 const o=p?.latest;if(!o)return null;
 const observations=Array.isArray(raw?.observations)?raw.observations:[];
 return Series.refill(name,cycleRows(o,[...observations,...retained,o]));
}

// Returns the confirmed refill it applied, or null.
function apply(name,raw,w,p,now,prefs,retained){
 const sourceBudget=w.budget??p.budget,saved=sourceBudget?.record;
 const unchanged=sameHours(p.activePreferences??raw.settings,prefs)&&(!saved||sameHours(saved.preferences,prefs));
 const o=p.latest;
 const observations=Array.isArray(raw.observations)?raw.observations:[];
 const history=cycleRows(o,[...observations,...retained,...(saved?.sources||[]),o]);
 // The dashboard and the next poll need the same evidence as today's budget.
 raw.observations=[...observations.filter(row=>row&&Pacing.key(row)!==Pacing.key(o)),...history];
 const point=Series.refill(name,history),current=since(point,history);
 const start=Weights.period(now,prefs).start;
 const conflicts=conflictingTimes(current);
 const conflict=[...conflicts].some(at=>at>=start);
 if(unchanged&&!point){
  // A restarted reader can supply a new first-reading estimate even when its
  // hours match ours. It may also have missed a peak before a counter drop.
  if(sourceBudget?.status!=='budget'||!saved)return null;
  const reference=Date.parse(saved.referenceAt);
  const earlier=saved.basis==='first-reading estimate'&&history.some(row=>{
   const at=Date.parse(row.observedAt);
   return at>=start-RECONSTRUCTION_MS&&at<reference;
  });
  const today=history.filter(row=>Date.parse(row.observedAt)>=start);
  const decrease=today.some((row,i)=>i&&row.usedPercent<today[i-1].usedPercent);
  const disputed=saved.basis==='morning reconstructed'&&conflicts.has(Date.parse(saved.sources?.[0]?.observedAt));
  if(!earlier&&!decrease&&!conflict&&!disputed)return null;
  if(!baseline(sourceBudget,p))return null;
 }else{
  // After a refill, a source budget can only describe the spent allowance.
  const analysis=Pacing.analyze(current,now,prefs,point);
  if(analysis.used!==p.used||analysis.remaining!==p.remaining)throw Error('Inconsistent quota readings.');
  Object.assign(p,analysis,{latest:o,stale:p.stale||analysis.stale});
 }
 const records=allocations(current,prefs,conflicts);
 const budget=conflict?{status:'unknown',reason:'Conflicting observations prevent a reliable daily budget.'}:Budget.display(p,{history:current,allocations:records});
 p.budget=budget;
 if(name!=='Codex'){w.budget=budget;delete w.daily;}
 else delete p.display;
 return point;
}

function chart(name,w,prefs){
 if(!w?.weeklyCycle)return;
 const cycle=w.weeklyCycle;
 cycle.preferences=structuredClone(prefs);
 const rows=Series.rows(name,w.weeklySamples,cycle),conflicts=conflictingTimes(rows),point=Series.refill(name,rows);
 let records;
 if(point){
  // Days before the refill keep their own baselines; the refill day and later
  // days are allocated only from the refilled balance.
  const day=Weights.period(point.at,prefs).day,before=rows.filter(row=>Date.parse(row.observedAt)<point.at);
  records=[...allocations(before,prefs,conflicts).filter(r=>r.day<day),...allocations(since(point,rows),prefs,conflicts)];
 }else records=allocations(rows,prefs,conflicts);
 w.weeklyAllowances=records.map(r=>
  r.sources.some(o=>conflicts.has(Date.parse(o.observedAt)))
   ?{day:r.day,conflict:true,reason:'Conflicting observations at the daily baseline.'}
   :Allowances.project(r,cycle));
}
module.exports={normalize,apply,chart,baseline,refill};

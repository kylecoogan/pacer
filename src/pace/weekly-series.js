(function(root,factory){const node=typeof module==='object'&&module.exports,api=factory(node?require('./active-time.js'):root.ActiveTime,node?require('./weekday-weights.js'):root.WeekdayWeights);if(node)module.exports=api;else root.WeeklySeries=api;})(typeof globalThis!=='undefined'?globalThis:this,function(Active,Weights){
 'use strict';
 const DAY=86400000,GAP=30*60000,FRESH=15*60000,STEP=15*60000,cache=new Map();
 const sources={Gemini:'Google Antigravity CLI usage',Codex:'official app-server automatic',Claude:'Official Claude Code /usage UI'};
 const time=v=>typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
 const number=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
 function weekly(name,r){return name!=='Codex'?r?.slot==='seven_day':r?.limitId==='codex'&&time(r.resetAt)!==null&&time(r.startAt)!==null&&time(r.resetAt)-time(r.startAt)>=6*DAY;}
 function sample(name,row){
  if(!row||row.source!==sources[name]||!weekly(name,row))return null;
  const start=time(row.startAt),end=time(row.resetAt),at=time(row.observedAt),used=number(row.usedPercent);
  if(start===null||end===null||at===null||end<=start||end-start>32*DAY||at<start||at>=end||used===null||used<0)return null;
  const fable=row.fableUsedPercent;
  const companion=name==='Claude'&&(fable===null||Number.isFinite(fable)&&fable>=0&&fable<=100)?{fableUsedPercent:fable}:{};
  return {provider:name,...companion,limitId:String(row.limitId),slot:String(row.slot),startAt:new Date(start).toISOString(),resetAt:new Date(end).toISOString(),observedAt:new Date(at).toISOString(),usedPercent:used,startInferred:row.startInferred===true,...(time(row.reportedStartAt)===null?{}:{reportedStartAt:new Date(time(row.reportedStartAt)).toISOString()}),source:sources[name]};
 }
 const cycleKey=r=>JSON.stringify([r.provider,r.limitId,r.slot,r.startAt,r.resetAt]);
 const rowKey=r=>JSON.stringify([cycleKey(r),r.observedAt,r.usedPercent]);
 // Join only simultaneous, official readings of the same account window.
 // A null auxiliary value marks a conflict, so later copies cannot erase it.
 function mergeSample(old,row){
  if(old?.fableUsedPercent===undefined||old.fableUsedPercent===row.fableUsedPercent)return row;
  return {...row,fableUsedPercent:row.fableUsedPercent===undefined?old.fableUsedPercent:null};
 }
 function pairClaude(input){
  const key=r=>JSON.stringify([r.limitId,time(r.startAt),time(r.resetAt),time(r.observedAt)]);
  const fable=new Map();
  for(const r of input){
   if(r?.slot!=='seven_day_fable'||r.source!==sources.Claude||!Number.isFinite(r.usedPercent)||r.usedPercent<0||r.usedPercent>100)continue;
   const k=key(r);
   fable.set(k,fable.has(k)&&fable.get(k)!==r.usedPercent?null:r.usedPercent);
  }
  return input.map(r=>{
   if(r?.slot!=='seven_day'||r.source!==sources.Claude)return r;
   const value=fable.get(key(r));
   return value===undefined?r:mergeSample(r,{...r,fableUsedPercent:value});
  });
 }
 function cycle(name,row,preferences){
  const latest=sample(name,row);if(!latest)return null;
  let schedule=null;try{if(typeof preferences?.timezone==='string'&&Number.isInteger(preferences.startHour)&&Number.isInteger(preferences.endHour))schedule=Active.prefs({timezone:preferences.timezone,startHour:preferences.startHour,endHour:preferences.endHour,...(preferences.weekdayWeights?{weekdayWeights:[...Weights.weights(preferences)]}:{})});}catch{}
  return {...latest,key:cycleKey(latest),latest,preferences:schedule,resetPrecisionMs:name==='Claude'?60000:1000,boundary:'Start inferred from reported reset minus window duration; reset is the provider report.'};
 }
 function rows(name,input,c){
  if(!c)return [];
  const found=new Map();for(const row of [...(Array.isArray(input)?input:[]),c.latest]){const r=sample(name,row);if(r&&cycleKey(r)===c.key&&time(r.observedAt)<=time(c.latest.observedAt)){const k=rowKey(r);found.set(k,mergeSample(found.get(k),r));}}
  return [...found.values()].sort((a,b)=>time(a.observedAt)-time(b.observedAt)||a.usedPercent-b.usedPercent);
 }
 // A provider deadline identifies a week. A refill changes the spending
 // baseline inside that week, without changing the identity of any sample.
 function refill(name,observations){
  if(name!=='Claude')return null;
  let result=null,previous=null;
  for(let i=0;i<observations.length;i++){
   const row=observations[i],at=time(row.observedAt);
   if(at===null||row.source!==sources.Claude||!['seven_day','seven_day_fable'].includes(row.slot)||
     !Number.isFinite(row.usedPercent)||row.usedPercent<0||row.usedPercent>100||
     time(observations[i-1]?.observedAt)===at||time(observations[i+1]?.observedAt)===at){
    previous=null;
    continue;
   }
   // Claude displays whole percentages, so a one-point correction alone
   // does not establish a refill. Repeated zero readings keep the first time.
   if(previous&&time(previous.observedAt)<at&&previous.slot===row.slot&&previous.limitId===row.limitId&&
     time(previous.resetAt)===time(row.resetAt)&&time(previous.startAt)===time(row.startAt)&&
     previous.usedPercent-row.usedPercent>1&&
     (row.usedPercent===0||row.slot==='seven_day'&&previous.fableUsedPercent>1&&row.fableUsedPercent===0)){
    result={at,used:row.usedPercent};
   }
   previous=row;
  }
  return result;
 }
 function ideal(c,baseline=null){
  if(!c?.preferences)return null;
  const start=baseline?.at??time(c.startAt),initial=baseline?.used??0,end=time(c.resetAt);
  const key=JSON.stringify([start,initial,end,c.preferences]);if(cache.has(key))return cache.get(key);
  if(start===null||end===null||end<=start)return null;
  const steps=[{at:start,active:0}];let total=0;
  for(let t=start;t<end;){const next=Math.min(end,(Math.floor(t/STEP)+1)*STEP);total+=Weights.duration(t,next,c.preferences);steps.push({at:next,active:total});t=next;}
  if(total<=0)return null;
  const points=[];for(const s of steps){const point={at:s.at,used:initial+(100-initial)*(s.active/total)};points.push(point);while(points.length>2){const a=points.at(-3),b=points.at(-2),d=points.at(-1),expected=a.used+(d.used-a.used)*(b.at-a.at)/(d.at-a.at);if(Math.abs(expected-b.used)>1e-9)break;points.splice(points.length-2,1);}}
  const result={points,totalHours:Active.duration(start,end,c.preferences)/Active.HOUR,totalWeightedHours:total/Active.HOUR,start,end};if(cache.size>=12)cache.delete(cache.keys().next().value);cache.set(key,result);return result;
 }
 function idealAt(plan,at){
  if(!plan||!Number.isFinite(at))return null;if(at<=plan.start)return plan.points[0].used;if(at>=plan.end)return 100;
  for(let i=1;i<plan.points.length;i++){const b=plan.points[i],a=plan.points[i-1];if(at<=b.at)return a.used+(b.used-a.used)*(at-a.at)/(b.at-a.at);}
  return null;
 }
 function windowFor(p){return (p?.windows||[]).find(w=>weekly(p.name,w));}
 function view(p,now=Date.now()){
  const current=windowFor(p),w=current?.lastKnown||current||p?.weeklyArchive,c=w?.weeklyCycle;
  if(!c||time(c.startAt)===null||time(c.resetAt)===null)return {available:false,reason:'Weekly history and cycle boundaries are unconfirmed.',provider:p?.name,clockAt:now,dayPreferences:c?.preferences||w?.fixed?.preferences};
  const start=time(c.startAt),end=time(c.resetAt),cutoff=Math.min(now,time(c.latest.observedAt)),all=rows(p.name,w.weeklySamples,c).filter(r=>time(r.observedAt)<=cutoff),points=all.map(r=>({at:time(r.observedAt),used:r.usedPercent}));
  const grouped=new Map();for(const r of points){const values=grouped.get(r.at)||new Set();values.add(r.used);grouped.set(r.at,values);}
  const segments=[];let segment=[],last=null,gaps=0,decreases=0,conflicts=0;
  for(const [at,values]of grouped)if(values.size>1)conflicts++;
  for(const r of points){const conflict=grouped.get(r.at).size>1,previousConflict=last&&grouped.get(last.at).size>1;const gap=last&&r.at-last.at>GAP,decrease=last&&r.used<last.used;if(gap)gaps++;if(decrease)decreases++;
   if(gap||decrease||conflict||previousConflict){if(segment.length)segments.push(segment);segment=[];}segment.push(r);last=r;
  }if(segment.length)segments.push(segment);
  const baseline=refill(p.name,all);
  const plan=ideal(c,baseline),latest=points.at(-1)||null,latestConflict=!!latest&&grouped.get(latest.at).size>1,expected=latest?idealAt(plan,latest.at):null,delta=latest&&expected!==null&&!latestConflict?latest.used-expected:null;
  const tolerance=p.name==='Claude'?1:.5,tone=delta===null?'unknown':Math.abs(delta)<=tolerance?'near':delta>0?'ahead':'behind';
  const stale=!latest||now-latest.at>FRESH,ended=now>=end,diagnostic=p.collection?.state||p.status;
  const maxUsed=Math.max(100,...points.map(r=>r.used));
  return {available:true,provider:p.name,cycle:c,allowanceRecords:w.weeklyAllowances||[],allowanceError:w.weeklyAllowanceError,start,end,points,segments,plan,refill:baseline,latest,latestConflict,expected,delta,tone,tolerance,stale,ended,checking:diagnostic==='refreshing',saved:(!current||!!current.lastKnown)&&(!current?.numeric||stale||ended),sourceState:diagnostic,dayPreferences:c.preferences||w.fixed?.preferences,clockAt:now,now:Math.min(end,Math.max(start,now)),maxUsed,missingStart:!points.length||points[0].at>start,firstAt:points[0]?.at??null,gaps,decreases,conflicts,retention:w.weeklyHistory||null,
   reason:ended?'Previous week; waiting for a new reported cycle.':!points.length?'No genuine observations in this reported cycle.':!plan?'Waking schedule unconfirmed; ideal curve unavailable.':conflicts?'Conflicting readings are shown separately.':decreases?'Counter decreases break the actual line.':''};
 }
 const TODAY_ZONE='America/Los_Angeles',dayCache=new Map();
 function dayWindow(at=Date.now(),preferences){
  const startHour=Number.isInteger(preferences?.startHour)&&preferences.startHour>=0&&preferences.startHour<=24?preferences.startHour:8;
  let zone=TODAY_ZONE;try{if(typeof preferences?.timezone==='string'){new Intl.DateTimeFormat('en-US',{timeZone:preferences.timezone});zone=preferences.timezone;}}catch{}
  const key=JSON.stringify([zone,startHour]),cached=dayCache.get(key);if(cached&&at>=cached.start&&at<cached.end)return {...cached};
  // This is the configured allocation day, not a claim that sleep or activity was detected.
  const period=Active.wakingPeriod(at,{timezone:zone,startHour,endHour:24});
  const result={...period,zone,startHour:startHour===24?0:startHour};if(dayCache.size>=16)dayCache.delete(dayCache.keys().next().value);dayCache.set(key,result);return {...result};
 }
 // Clip only existing connected lines. Edge intersections are interpolations, not observations.
 function clipLine(points,start,end){
  if(!points?.length||end<start)return [];
  const result=[],add=p=>{const last=result.at(-1);if(!last||last.at!==p.at||last.used!==p.used)result.push(p);};
  if(points.length===1)return points[0].at>=start&&points[0].at<=end?[points[0]]:[];
  for(let i=1;i<points.length;i++){
   const a=points[i-1],b=points[i];if(b.at<start||a.at>end||b.at<=a.at)continue;
   const left=Math.max(start,a.at),right=Math.min(end,b.at);if(left>right)continue;
   const at=t=>t===a.at?a:t===b.at?b:{at:t,used:a.used+(b.used-a.used)*(t-a.at)/(b.at-a.at),edge:true};
   add(at(left));add(at(right));
  }
  return result;
 }
 function today(v,now=v.clockAt??Date.now()){
  const domain=dayWindow(now,v.dayPreferences||v.cycle?.preferences),base={...v,...domain,window:'today',clockAt:now,now:Math.min(domain.end,Math.max(domain.start,now))};
  if(!v.available)return {...base,points:[],segments:[],plan:null,latest:null,firstAt:null};
  const points=v.points.filter(p=>p.at>=domain.start&&p.at<domain.end&&p.at<=now),segments=v.segments.map(s=>clipLine(s,domain.start,Math.min(domain.end,now))).filter(s=>s.length),latest=points.at(-1)||null;
  const latestConflict=!!latest&&v.points.some(p=>p.at===latest.at&&p.used!==latest.used),expected=latest?idealAt(v.plan,latest.at):null,delta=latest&&!latestConflict&&expected!==null?latest.used-expected:null;
  const idealPoints=v.plan?clipLine(v.plan.points,domain.start,domain.end):[],plan=idealPoints.length?{...v.plan,points:idealPoints}:null,firstPlottedAt=segments[0]?.[0]?.at??null;
  return {...base,points,segments,plan,latest,latestConflict,expected,delta,tone:delta===null?'unknown':Math.abs(delta)<=v.tolerance?'near':delta>0?'ahead':'behind',firstAt:points[0]?.at??null,firstPlottedAt,missingStart:firstPlottedAt===null||firstPlottedAt>domain.start,
   reason:!points.length?'No saved reports in this waking day for this weekly cycle.':v.reason};
 }
 const allowanceCache=new Map();
 function allowanceDomains(v){
  const key=JSON.stringify([v.cycle.key,v.cycle.preferences,v.refill]);if(allowanceCache.has(key))return allowanceCache.get(key);
  const days=[];
  for(let cursor=v.start;cursor<v.end;){
   const period=dayWindow(cursor,v.cycle.preferences),end=Math.min(period.end,v.end);
   if(end<=cursor)throw Error('Waking-day boundary did not advance.');
   // Retain earlier daily history. The refill day starts its calculation
   // at the first post-refill reading, even if it arrived mid-afternoon.
   const plan=v.refill&&end<=v.refill.at?ideal(v.cycle):v.plan;
   const difference=idealAt(plan,end)-idealAt(plan,cursor);
   days.push({day:period.day,dayStart:period.start,dayEnd:period.end,start:cursor,end,partial:cursor!==period.start||end!==period.end,allowance:Math.abs(difference)<1e-9?0:difference});cursor=end;
  }
  if(allowanceCache.size>=12)allowanceCache.delete(allowanceCache.keys().next().value);allowanceCache.set(key,days);return days;
 }

 function allowanceActual(v,day,now,records,conflicts,record){
  const unknown=reason=>({used:null,status:'unknown',reason,through:null,from:null,interpolated:false,lowerBound:false});
  if(day.start>now)return {...unknown('Future plan; no actual use is assumed.'),status:'future'};
  const latest=v.latest?.at;if(latest===undefined||latest<day.start)return unknown('No recorded usage in this waking day.');
  const boundary=at=>{
   if(conflicts.has(at))return null;
   const exact=v.points.find(p=>p.at===at);if(exact)return {...exact,estimated:false};
   const saved=records.find(r=>!r.conflict&&r.allocationAt===at);if(saved)return {at,used:saved.baselineUsed,estimated:saved.basis!=='morning reading'};
   const connected=v.segments.find(s=>s.length>1&&s[0].at<at&&s.at(-1).at>at);if(connected){const p=clipLine(connected,at,at)[0];if(p)return {...p,estimated:true};}
   return null;
  };
  const limit=Math.min(day.end,now,latest);
  let first=record&&!record.conflict?{at:record.allocationAt,used:record.baselineUsed,estimated:record.basis!=='morning reading'}:boundary(day.start);
  if(!first)first=v.points.find(p=>p.at>=day.start&&p.at<=limit);
  if(!first||first.at>limit)return unknown('The saved morning baseline is later than the available report.');
  let last=boundary(limit);if(!last)last=v.points.filter(p=>p.at>=first.at&&p.at<=limit).at(-1);
  if(!last)return unknown('No recorded endpoint follows this baseline.');
  if(first.at===last.at&&first.at>day.start&&!record)return unknown('One reading cannot establish daily consumption.');
  if([...conflicts].some(at=>at>=first.at&&at<=last.at))return unknown('Conflicting quota readings make this day unconfirmed.');
  let previous=first.used;for(const p of v.points.filter(p=>p.at>=first.at&&p.at<=last.at)){if(p.used<previous)return unknown('Counter decreased inside this quota epoch; no daily total is assumed.');previous=p.used;}
  if(last.used<previous||last.used<first.used)return unknown('Counter decrease at the day edge.');
  const used=last.used-first.used,complete=first.at===day.start&&last.at===day.end,lowerBound=first.at>day.start||(now>=day.end&&last.at<day.end);
  return {used,status:complete?'complete':'partial',through:last.at,from:first.at,interpolated:!!(first.estimated||last.estimated),lowerBound,reason:lowerBound?'Recorded interval only; some of this waking day is missing.':complete?'Daily difference between recorded boundary baselines.':'Actual use through the last report; this waking day is still in progress.'};
 }
 function allowanceDays(v,now=v.clockAt??Date.now()){
  const preferences=v.cycle?.preferences,period=dayWindow(now,preferences),base={available:false,provider:v.provider,window:'allowances',clockAt:now,cycle:v.cycle,zone:period.zone,startHour:period.startHour,start:v.start,end:v.end,currentDay:period.day,days:[],maximum:0};
  if(!v.available||!v.plan)return {...base,reason:v.available?'Waking plan unconfirmed; daily budgets are unavailable.':v.reason};
  const conflicts=new Set();if(v.conflicts){const values=new Map();for(const p of v.points){if(values.has(p.at)&&values.get(p.at)!==p.used)conflicts.add(p.at);values.set(p.at,p.used);}}
  const cutoff=Math.min(now,v.latest?.at??now),records=(v.allowanceRecords||[]).filter(r=>r.conflict||r.referenceAt<=cutoff),days=allowanceDomains(v).map(domain=>{
   const saved=records.find(r=>r.day===domain.day),compatible=saved&&!saved.conflict&&saved.periodStart===domain.dayStart&&saved.periodEnd===domain.end;
   const weighted=compatible&&preferences?.weekdayWeights?Weights.allocation(saved.remainingAtAllocation,saved.allocationAt,saved.periodEnd,v.end,{...saved.preferences,weekdayWeights:preferences.weekdayWeights}):null;
   const allowance=compatible?(weighted?weighted.amount:saved.sourceAllocation??saved.allocation):domain.allowance,phase=domain.start>now?'future':now<domain.end&&domain.day===period.day?'current':'past';
   const actual=saved?.conflict?{used:null,status:'unknown',reason:saved.reason,through:null,from:null,interpolated:false,lowerBound:false}:allowanceActual(v,domain,now,records,conflicts,compatible?saved:null);
   return {...domain,idealAllowance:domain.allowance,allowance,allowanceKind:compatible?'saved':'ideal',allowanceBasis:compatible?saved.basis:saved?.conflict?'Conflicting saved baseline; weekly ideal reference only.':'No saved morning baseline; weekly ideal reference only.',baselineAt:compatible?saved.allocationAt:null,baselineUsed:compatible?saved.baselineUsed:null,current:phase==='current',future:phase==='future',phase,actual,overage:actual.used===null||!compatible?null:Math.max(0,actual.used-allowance)};
  });
  return {...base,available:true,days,ended:v.ended,maximum:Math.max(0,...days.flatMap(d=>[d.allowance,d.actual.used??0])),reason:v.allowanceError||''};
 }
 return {sample,cycle,rows,cycleKey,rowKey,weekly,mergeSample,pairClaude,refill,ideal,idealAt,view,today,dayWindow,clipLine,allowanceDays,TODAY_ZONE,windowFor,time,GAP,FRESH};
});

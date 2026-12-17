(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PaceDisplay=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const Active=typeof module==='object'&&module.exports?require('./active-time.js'):globalThis.ActiveTime;
 const definition="Today's observed or estimated burn / adaptive remaining-allowance burn needed to reach 0% at reset.";
 function label(ratio){if(ratio===0)return '0x';if(ratio<.05)return '<.1x';if(ratio>=99.5)return '>99x';return (ratio<9.95?ratio.toFixed(1).replace(/\.0$/,''):Math.round(ratio).toString())+'x';}
 function color(ratio){const anchors=[[0,[36,92,157]],[1,[36,118,77]],[1.2,[205,173,48]],[2,[206,116,32]],[3,[175,53,53]]];for(let i=1;i<anchors.length;i++)if(ratio<=anchors[i][0]){const [x0,c0]=anchors[i-1],[x1,c1]=anchors[i],t=(ratio-x0)/(x1-x0);return c0.map((v,j)=>Math.round(v+t*(c1[j]-v)));}return anchors.at(-1)[1];}
 const windowKey=o=>JSON.stringify([o.limitId,o.slot,Date.parse(o.startAt),Date.parse(o.resetAt)]);
 function recordBaselines(history,preferences={},saved=[]){
  const p=Active.prefs(preferences),records=new Map();
  for(const item of saved)if(item?.observation&&item.timezone===p.timezone&&item.day===Active.parts(Date.parse(item.observation.observedAt),p).day){const key=windowKey(item.observation)+'|'+p.timezone+'|'+item.day;records.set(key,item);}
  for(const o of history){const day=Active.parts(Date.parse(o.observedAt),p).day,key=windowKey(o)+'|'+p.timezone+'|'+day,old=records.get(key);if(!old||Date.parse(o.observedAt)<Date.parse(old.observation.observedAt))records.set(key,{day,timezone:p.timezone,observation:o});}
  return [...records.values()].sort((a,b)=>Date.parse(a.observation.observedAt)-Date.parse(b.observation.observedAt)).slice(-1000);
 }
 function todayBurn(history,p,baselines=[]){
  const at=Date.parse(p.latest.observedAt),now=at+p.ageMs,prefs=p.activePreferences,day=Active.parts(now,prefs).day,start=Date.parse(p.latest.startAt);
  if(Active.parts(at,prefs).day!==day)return {reason:'No quota reading for today yet. Yesterday\'s rate is not today\'s rate.'};
  const rows=[...history,...baselines.filter(b=>b.day===day&&b.timezone===prefs.timezone).map(b=>b.observation),p.latest].filter(o=>windowKey(o)===windowKey(p.latest)&&Date.parse(o.observedAt)<=at&&Active.parts(Date.parse(o.observedAt),prefs).day===day).sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt));
  for(let i=1;i<rows.length;i++)if(rows[i].usedPercent<rows[i-1].usedPercent||(Date.parse(rows[i].observedAt)===Date.parse(rows[i-1].observedAt)&&rows[i].usedPercent!==rows[i-1].usedPercent))return {reason:'Conflicting or decreasing readings today; daily burn is unknown.'};
  const dayStart=Active.dayStart(at,prefs),startsToday=Active.parts(start,prefs).day===day;
  const first=rows[0],from=startsToday?start:Date.parse(first.observedAt),change=startsToday?p.used:p.used-first.usedPercent,hours=Active.duration(from,at,prefs)/Active.HOUR;
  if(!Number.isFinite(hours)||hours<1/60)return {reason:startsToday?'Less than one elapsed waking minute in today\'s window; daily rate is unknown.':'Need a second reading separated by waking time today. No midnight baseline is available; earlier weekly use is not assigned to today.'};
  const inferred=startsToday&&(p.latest.startInferred===true||/app-server/.test(p.latest.source||''));
  const partial=!startsToday&&from!==dayStart,basis=startsToday?'today since-reset estimate':partial?'partial-day observed':'today observed';
  return {rate:change/hours,hours,samples:new Set(rows.map(o=>o.observedAt)).size,change,from:new Date(from).toISOString(),to:p.latest.observedAt,day,basis,partial,windowStartInferred:inferred,uncertaintyPerHour:1/hours,note:startsToday?(inferred?'Current window began today; start inferred from official reset minus duration.':'Current window began today; uses supplied window start.'):(partial?'No midnight baseline: uses only changes since the first saved reading today. Earlier today is unobserved.':'Uses today\'s exact midnight quota baseline.'),uncertaintyNote:'Assumes roughly 1-point granularity. This daily interval average is not instantaneous burn; unchanged percentages do not prove zero actual usage.'};
 }
 function forecast(p,measurement){
  const now=Date.parse(p.latest.observedAt)+p.ageMs,reset=Date.parse(p.latest.resetAt),rate=measurement.rate,remainingAtReset=Math.max(0,p.remaining-rate*p.remainingActiveHours);
  if(rate===0)return {state:'zero-observed',at:null,remainingAtReset:p.remaining,basis:measurement.basis,note:'No observed burn in today\'s measured interval; no finite exhaustion time.'};
  if(rate*p.remainingActiveHours<p.remaining)return {state:'not-before-reset',at:null,remainingAtReset,basis:measurement.basis,note:'At today\'s pace, allowance will not run out before the current reset.'};
  const at=Active.advance(now,p.remaining/rate,p.activePreferences);
  if(at===null||at>reset)return {state:'not-before-reset',at:null,remainingAtReset,basis:measurement.basis};
  return {state:'before-reset',at,remainingAtReset:0,basis:measurement.basis,note:'Estimated from the same today-based burn as the tray multiplier, advancing waking hours only.'};
 }
 function display(p,{paused=false,error=null,history=[],baselines=[]}={}){
  const base={multiplier:null,label:null,color:[131,144,139],definition,forecast:null};
  if(paused)return {...base,status:'paused'};if(error)return {...base,status:'error',color:[175,53,53]};if(!p)return {...base,status:'unknown'};
  if(p.stale)return {...base,status:'stale'};if(p.state==='reset')return {...base,status:'reset'};
  if(['future','missing','no-active-time'].includes(p.state)||!Number.isFinite(p.used)||p.used<0)return {...base,status:'unknown'};
  if(p.remaining<=0)return {...base,status:'exhausted',color:[175,53,53],reason:'No allowance remains; required-burn multiplier is undefined.'};
  if(p.remainingActiveHours<=0)return {...base,status:'no-time',reason:'No waking hours remain before the actual reset.'};
  if(!p.latest||!p.activePreferences)return {...base,status:'unknown',reason:'Missing observation or waking-hour schedule.'};
  const measurement=todayBurn(history,p,baselines),target=p.sustainablePerActiveHour;
  if(!Number.isFinite(measurement.rate))return {...base,status:'unknown',reason:measurement.reason};
  if(!Number.isFinite(target)||target<=0)return {...base,status:'unknown',reason:'Adaptive target unavailable.'};
  const multiplier=measurement.rate/target;if(!Number.isFinite(multiplier))return {...base,status:'unknown'};
  return {...base,status:'pace',multiplier,label:label(multiplier),color:color(multiplier),basis:measurement.basis,measurement,target,ratioUncertainty:measurement.uncertaintyPerHour/target,forecast:forecast(p,measurement)};
 }
 return {definition,label,color,todayBurn,forecast,recordBaselines,display};
});

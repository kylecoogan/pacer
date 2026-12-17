(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BudgetDisplay=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const Active=typeof module==='object'&&module.exports?require('./mac-collector-active-time.cjs'):globalThis.ActiveTime,neutral=[65,78,83],MINUTE=60000;
 const epoch=o=>JSON.stringify([o.limitId,o.slot,Date.parse(o.startAt),Date.parse(o.resetAt)]),id=(o,p,day)=>epoch(o)+'|'+p.timezone+'|'+day;
 function label(points){if(points===0)return '0';if(points<=-1000)return '-99+';if(Math.abs(points)<.1)return points<0?'-<.1':'<.1';return (Math.abs(points)<10?Math.floor((points+1e-9)*10)/10:Math.floor(points+1e-9)).toString();}
 function validateRecord(r){if(!r||r.version!==1||typeof r.id!=='string'||!r.epoch||!r.day||!r.preferences||!Number.isFinite(r.baselineUsed)||r.baselineUsed<0||!Number.isFinite(r.allocation)||r.allocation<0||!Number.isFinite(r.wakingHours)||r.wakingHours<0||!Number.isFinite(r.horizonHours)||r.horizonHours<0||!Number.isFinite(Date.parse(r.allocationAt))||!Number.isFinite(Date.parse(r.periodEnd))||!Number.isFinite(Date.parse(r.referenceAt))||Date.parse(r.periodEnd)<=Date.parse(r.allocationAt)||!Array.isArray(r.sources)||!r.sources.length)throw new Error('Invalid saved daily allocation.');Active.prefs(r.preferences);return r;}
 function recordAllocations(history,preferences={},saved=[]){
  const prefs=Active.prefs(preferences),records=new Map(saved.map(r=>{validateRecord(r);return[r.id,r];})),groups=new Map();
  for(const o of history){const key=epoch(o);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(o);}
  for(const [key,input]of groups){const rows=input.slice().sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt)),periods=new Map();for(const o of rows){const period=Active.wakingPeriod(Date.parse(o.observedAt),prefs);periods.set(period.day,period);}
   for(const period of periods.values()){
    const firstWindow=rows[0],recordId=id(firstWindow,prefs,period.day);if(records.has(recordId))continue;
    const target=Math.max(period.start,Date.parse(firstWindow.startAt)),end=Math.min(period.end,Date.parse(firstWindow.resetAt));if(target>=end)continue;
    const after=rows.find(o=>Date.parse(o.observedAt)>=target&&Date.parse(o.observedAt)<end);if(!after)continue;
    const before=rows.filter(o=>Date.parse(o.observedAt)<=target).at(-1),afterAt=Date.parse(after.observedAt);let allocationAt,basis,sources;
    if(afterAt===target){allocationAt=target;basis='morning reading';sources=[after];}
    else if(before&&target-Date.parse(before.observedAt)<=15*MINUTE&&afterAt-target<=15*MINUTE&&before.usedPercent===after.usedPercent){allocationAt=target;basis='morning reconstructed';sources=[before,after];}
    else{allocationAt=afterAt;basis='first-reading estimate';sources=[after];}
    const wakingHours=Active.duration(allocationAt,end,prefs)/Active.HOUR,horizonHours=Active.duration(allocationAt,Date.parse(after.resetAt),prefs)/Active.HOUR,remaining=Math.max(0,100-after.usedPercent),allocation=horizonHours>0?remaining*wakingHours/horizonHours:0;
    const r={version:1,id:recordId,epoch:key,day:period.day,preferences:prefs,allocationAt:new Date(allocationAt).toISOString(),periodStart:new Date(period.start).toISOString(),periodEnd:new Date(end).toISOString(),referenceAt:after.observedAt,baselineUsed:after.usedPercent,remainingAtAllocation:remaining,wakingHours,horizonHours,allocation,basis,sources};records.set(recordId,r);
   }
  }
  return [...records.values()].sort((a,b)=>Date.parse(a.allocationAt)-Date.parse(b.allocationAt)).slice(-1000);
 }
 function display(p,{paused=false,error=null,history=[],allocations=[]}={}){
  const base={status:'unknown',today:null,hourly:null,label:null,color:neutral,units:'percentage points of total budget',todayHours:null,remainingHours:null};
  if(paused)return {...base,status:'paused'};if(error)return {...base,status:'error',color:[175,53,53]};if(!p||!p.latest)return base;if(p.stale)return {...base,status:'stale'};if(p.state==='reset')return {...base,status:'reset'};
  if(['future','missing'].includes(p.state)||!Number.isFinite(p.used)||p.used<0||!Number.isFinite(p.remainingActiveHours))return base;
  const prefs=p.activePreferences,now=Date.parse(p.latest.observedAt)+p.ageMs,period=Active.wakingPeriod(now,prefs),key=id(p.latest,prefs,period.day),records=allocations.length?allocations:recordAllocations(history.length?history:[p.latest],prefs),record=records.find(r=>r.id===key);
  if(!record)return {...base,reason:'Awaiting an actual reading for the new morning allocation; no budget is invented.'};
  if(Date.parse(p.latest.observedAt)<Date.parse(record.referenceAt))return {...base,reason:'Current reading predates the saved allocation baseline.'};
  const rows=history.filter(o=>epoch(o)===record.epoch&&Date.parse(o.observedAt)>=Date.parse(record.referenceAt)&&Date.parse(o.observedAt)<=Date.parse(p.latest.observedAt)).sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt));
  if(p.used<record.baselineUsed||rows.some((o,i)=>i>0&&o.usedPercent<rows[i-1].usedPercent))return {...base,reason:'Usage decreased without a new quota epoch; daily budget is unavailable rather than renewed.'};
  const usedToday=p.used-record.baselineUsed,today=record.allocation-usedToday,todayHours=Active.duration(now,Date.parse(record.periodEnd),record.preferences)/Active.HOUR,rawHourly=todayHours>0?today/todayHours:null,hourly=rawHourly===null?null:Math.max(0,rawHourly);
  return {...base,status:'budget',today,hourly,rawHourly,label:label(today),todayHours,remainingHours:p.remainingActiveHours,remaining:p.remaining,resetAt:p.latest.resetAt,allocation:record.allocation,usedToday,overspent:Math.max(0,-today),basis:record.basis,day:record.day,allocationAt:record.allocationAt,periodEnd:record.periodEnd,baselineUsed:record.baselineUsed,record,reason:todayHours===0?'No waking hours remain in this budget day; the balance is retained until the next morning.':null};
 }
 return {display,label,neutral,recordAllocations,validateRecord,epoch};
});

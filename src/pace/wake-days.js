(function(root,factory){if(typeof module==='object')module.exports=factory(require('./active-time.js'));else root.wakeDays=factory(root.ActiveTime);})(typeof window==='object'?window:globalThis,function(Active){
 'use strict';
 const validDate=v=>typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v)),cache=new Map();
 function remaining(resetAt,preferences,now=Date.now()){
  if(!validDate(resetAt)||!Number.isFinite(now)||typeof preferences?.timezone!=='string'||!Number.isInteger(preferences.startHour)||!Number.isInteger(preferences.endHour)||preferences.startHour<0||preferences.endHour>24||preferences.endHour<=preferences.startHour)return null;
  let p;try{p=Active.prefs(preferences);}catch{return null;}
  const reset=Date.parse(resetAt),dayHours=p.endHour-p.startHour;
  if(reset<=now)return {days:0,hours:0,dayHours,preferences:p,ended:true};
  if(reset-now>8*86400000)return null;
  const minute=Math.floor(now/60000)*60000,key=JSON.stringify([reset,minute,p.timezone,p.startHour,p.endHour]);
  let total=cache.get(key);if(total===undefined){total=Active.duration(minute,reset,p);if(cache.size>=32)cache.delete(cache.keys().next().value);cache.set(key,total);}
  const hours=Math.max(0,total-Active.duration(minute,now,p))/Active.HOUR;
  return {days:hours/dayHours,hours,dayHours,preferences:p,ended:false};
 }
 function format(days){if(typeof days!=='number'||!Number.isFinite(days)||days<0)return '-';return days>0&&days<.005?'<0.01':days.toFixed(2);}
 function resetLabel(resetAt,preferences){if(!validDate(resetAt))return 'Unconfirmed';const options={timeZone:preferences?.timezone||'UTC',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'};try{return new Intl.DateTimeFormat('en-US',options).format(new Date(resetAt));}catch{return new Intl.DateTimeFormat('en-US',{...options,timeZone:'UTC'}).format(new Date(resetAt));}}
 return {remaining,format,resetLabel};
});

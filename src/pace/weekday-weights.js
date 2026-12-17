(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./active-time.js'):root.ActiveTime);if(typeof module==='object'&&module.exports)module.exports=api;else root.WeekdayWeights=api;})(typeof globalThis!=='undefined'?globalThis:this,function(Active){
 'use strict';
 const DEFAULT=Object.freeze([1,1,.75,1,.5,1,1]),UNIFORM=Object.freeze([1,1,1,1,1,1,1]),VERSION='weekday-v1',cache=new Map(),periods=new Map();
 function weights(p={}){const values=p.weekdayWeights??UNIFORM;if(!Array.isArray(values)||values.length!==7||values.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0))throw Error('Seven nonnegative weekday weights are required.');return values;}
 function weekday(day){if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))throw Error('An explicit local waking-day date is required.');const [y,m,d]=day.split('-').map(Number);return new Date(Date.UTC(y,m-1,d)).getUTCDay();}
 function dayWeight(day,p={}){return weights(p)[weekday(day)];}
 function period(at,p={}){p=Active.prefs(p);const key=JSON.stringify([p.timezone,p.startHour]),old=periods.get(key);if(old&&at>=old.start&&at<old.end)return {...old};const next=Active.wakingPeriod(at,p);if(periods.size>=16)periods.delete(periods.keys().next().value);periods.set(key,next);return {...next};}
 function at(at,p={}){return dayWeight(period(at,p).day,p);}
 function duration(start,end,p={}){
  p=Active.prefs(p);const values=weights(p);if(end<=start)return 0;if(!Number.isFinite(start)||!Number.isFinite(end))throw Error('Finite allocation boundaries are required.');
  const key=JSON.stringify([start,end,p.timezone,p.startHour,p.endHour,values]);if(cache.has(key))return cache.get(key);
  let sum=0;for(let t=start;t<end;){const next=Math.min(end,(Math.floor(t/900000)+1)*900000),local=Active.parts((t+next)/2,p);if(local.hour>=p.startHour&&local.hour<p.endHour)sum+=(next-t)*values[weekday(local.day)];t=next;}
  if(cache.size>=512)cache.delete(cache.keys().next().value);cache.set(key,sum);return sum;
 }
 function allocation(remaining,start,dayEnd,reset,p={}){if(!Number.isFinite(remaining)||remaining<0||!Number.isFinite(start)||!Number.isFinite(reset)||reset<=start)return null;const total=duration(start,reset,p),day=duration(start,Math.min(dayEnd,reset),p);return {amount:total>0?remaining*day/total:0,weightedDayHours:day/Active.HOUR,weightedHorizonHours:total/Active.HOUR,remaining};}
 function plan(remaining,start,reset,now,p={}){const physical=Active.duration(Math.max(start,now),reset,p)/Active.HOUR,weighted=duration(Math.max(start,now),reset,p)/Active.HOUR,currentWeight=at(now,p),nominal=weighted>0&&remaining>=0?remaining/weighted:null;return {version:VERSION,weights:[...weights(p)],day:period(now,p).day,dayWeight:currentWeight,remainingHours:physical,weightedRemainingHours:weighted,nominalPerHour:nominal,currentPerHour:nominal===null?null:nominal*currentWeight,averagePerHour:physical>0?remaining/physical:null};}
 return {DEFAULT,UNIFORM,VERSION,weights,weekday,dayWeight,period,at,duration,allocation,plan,HOUR:Active.HOUR};
});

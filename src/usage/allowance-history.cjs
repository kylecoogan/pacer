'use strict';
const fs=require('node:fs'),path=require('node:path'),S=require('../pace/weekly-series.js'),Active=require('../pace/active-time.js'),Weights=require('../pace/weekday-weights.js');
const MAX_BYTES=12*1024*1024,MAX_ROWS=2000,KEEP_MS=56*86400000,time=S.time,finite=n=>typeof n==='number'&&Number.isFinite(n),near=(a,b)=>Math.abs(a-b)<1e-7,epoch=c=>JSON.stringify([c.limitId,c.slot,time(c.startAt),time(c.resetAt)]);
const signature=(name,r)=>JSON.stringify([name,r?.version,r?.id,r?.epoch,r?.day,r?.preferences?.timezone,r?.preferences?.startHour,r?.preferences?.endHour,r?.allocationAt,r?.periodStart,r?.periodEnd,r?.referenceAt,r?.baselineUsed,r?.remainingAtAllocation,r?.wakingHours,r?.horizonHours,r?.originalAllocation??r?.allocation,r?.basis,Array.isArray(r?.sources)?r.sources.map(o=>o&&[o.limitId,o.slot,o.startAt,o.resetAt,o.observedAt,o.usedPercent,o.source]):null]);
function record(name,input,now=Date.now()){
 try{
  if(!['Codex','Claude','Gemini'].includes(name))return null;const r=input;if(r?.version!==1||!Array.isArray(r.sources)||!r.sources.length||r.sources.length>2)return null;
  const sources=r.sources.map(o=>S.sample(name,o));if(sources.some(o=>!o))return null;
  const first=sources[0],key=epoch(first);if(sources.some(o=>epoch(o)!==key)||r.epoch!==key)return null;
  const preferences=Active.prefs({timezone:r.preferences.timezone,startHour:r.preferences.startHour,endHour:r.preferences.endHour}),at=time(r.allocationAt),end=time(r.periodEnd),reference=time(r.referenceAt),start=time(first.startAt),reset=time(first.resetAt),period=Active.wakingPeriod(at,preferences),amount=finite(r.originalAllocation)?r.originalAllocation:r.allocation;
  if(at===null||end===null||reference===null||at<start||at>reference||reference>=end||reference>now||end!==Math.min(period.end,reset)||r.day!==period.day||time(r.periodStart)!==period.start||r.id!==key+'|'+preferences.timezone+'|'+period.day)return null;
  if(!finite(r.baselineUsed)||r.baselineUsed<0||!finite(r.remainingAtAllocation)||!near(r.remainingAtAllocation,Math.max(0,100-r.baselineUsed))||!finite(amount)||amount<0)return null;
  const after=sources.find(o=>time(o.observedAt)===reference&&near(o.usedPercent,r.baselineUsed));if(!after||sources.some(o=>time(o.observedAt)>reference))return null;
  if(!['morning reading','morning reconstructed','first-reading estimate'].includes(r.basis))return null;
  const target=Math.max(period.start,start);
  if(r.basis==='morning reading'&&(at!==target||reference!==at))return null;
  if(r.basis==='morning reconstructed'&&(at!==target||sources.length!==2||!sources.some(o=>time(o.observedAt)<=at&&at-time(o.observedAt)<=900000)||!sources.some(o=>time(o.observedAt)>=at&&time(o.observedAt)-at<=900000)||sources.some(o=>!near(o.usedPercent,r.baselineUsed))))return null;
  if(r.basis==='first-reading estimate'&&at!==reference)return null;
  const wakingHours=Active.duration(at,end,preferences)/Active.HOUR,horizonHours=Active.duration(at,reset,preferences)/Active.HOUR,expected=horizonHours>0?r.remainingAtAllocation*wakingHours/horizonHours:0;
  if(!near(r.wakingHours,wakingHours)||!near(r.horizonHours,horizonHours)||!near(amount,expected))return null;
  return {provider:name,version:1,id:r.id,epoch:key,day:period.day,preferences,allocationAt:new Date(at).toISOString(),periodStart:new Date(period.start).toISOString(),periodEnd:new Date(end).toISOString(),referenceAt:new Date(reference).toISOString(),baselineUsed:r.baselineUsed,remainingAtAllocation:r.remainingAtAllocation,wakingHours,horizonHours,allocation:amount,basis:r.basis,sources:sources.map(({startInferred,reportedStartAt,...o})=>o)};
 }catch{return null;}
}
function project(r,cycle){
 const weights=cycle.preferences?.weekdayWeights,preferences={...r.preferences,...(weights?{weekdayWeights:[...weights]}:{})},share=weights?Weights.allocation(r.remainingAtAllocation,time(r.allocationAt),time(r.periodEnd),time(cycle.resetAt),preferences):null;
 return {id:r.id,epoch:r.epoch,day:r.day,periodStart:time(r.periodStart),allocationAt:time(r.allocationAt),periodEnd:time(r.periodEnd),referenceAt:time(r.referenceAt),baselineUsed:r.baselineUsed,remainingAtAllocation:r.remainingAtAllocation,allocation:share?share.amount:r.allocation,sourceAllocation:r.allocation,basis:r.basis,preferences,fromSavedBaseline:true};
}
class Allowances{
 constructor({file=null,io=fs}={}){this.file=file;this.io=io;this.records=new Map();this.seen=new Map();this.error=null;this.writable=true;if(file)this.load();}
 load(){try{if(this.io.statSync(this.file).size>MAX_BYTES)throw Error('Daily history too large');const data=JSON.parse(this.io.readFileSync(this.file,'utf8'));if(data.version!==1||!Array.isArray(data.records))throw Error('Unsupported daily-history format');for(const input of data.records){const r=record(input.provider,input);if(r)this.records.set(JSON.stringify(r),r);}}catch(e){if(e.code!=='ENOENT'){this.error='Saved daily budget history is unavailable; the existing file is preserved.';this.writable=false;}}}
 ingest(name,inputs,now=Date.now()){
  let changed=false;for(const input of inputs){if(time(input?.referenceAt)>now)continue;const inputKey=signature(name,input);let r;if(this.seen.has(inputKey))r=this.seen.get(inputKey);else{r=record(name,input,now);if(this.seen.size>=4000)this.seen.delete(this.seen.keys().next().value);this.seen.set(inputKey,r);}if(!r)continue;const key=JSON.stringify(r);if(!this.records.has(key)){this.records.set(key,r);changed=true;}}
  // Retry a failed atomic replace even when this poll repeats the same receipt.
  if(!changed&&!(this.writable&&this.error))return;
  this.save();
 }
 // Drops the records of the given windows.
 forget(name,epochs){
  let changed=false;for(const [key,r] of this.records)if(r.provider===name&&epochs.has(r.epoch)){this.records.delete(key);changed=true;}
  if(changed)this.save();
 }
 save(){
  const rows=[...this.records.values()].sort((a,b)=>time(a.allocationAt)-time(b.allocationAt)),cutoff=(time(rows.at(-1)?.allocationAt)??0)-KEEP_MS,kept=rows.filter(r=>time(r.allocationAt)>=cutoff).slice(-MAX_ROWS);this.records=new Map(kept.map(r=>[JSON.stringify(r),r]));
  if(this.file&&this.writable)try{this.io.mkdirSync(path.dirname(this.file),{recursive:true});const temporary=this.file+'.next';this.io.writeFileSync(temporary,JSON.stringify({version:1,records:kept},null,2));this.io.renameSync(temporary,this.file);this.error=null;}catch{this.error='Daily budget retention failed; original files and in-memory baselines are kept.';}
 }
 forCycle(name,cycle){
  if(!cycle)return [];const groups=new Map();for(const r of this.records.values())if(r.provider===name&&r.epoch===epoch(cycle)){const group=groups.get(r.id)||[];group.push(r);groups.set(r.id,group);}
  return [...groups.values()].map(group=>group.length===1?project(group[0],cycle):{day:group[0].day,conflict:true,reason:'Conflicting saved morning baselines.'}).sort((a,b)=>String(a.day).localeCompare(String(b.day)));
 }
}
module.exports={Allowances,record,project,epoch,MAX_ROWS,KEEP_MS};

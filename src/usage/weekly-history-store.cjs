'use strict';
const fs=require('node:fs'),path=require('node:path'),Series=require('../pace/weekly-series.js'),Pacing=require('../pace/pacing.js');
const MAX_BYTES=12*1024*1024,MAX_ROWS=25000,KEEP_MS=56*86400000;
// Validate time before retention uses the latest sample to trim older ones.
function retain(records,name,row,through){
 const sample=Series.sample(name,row);
 if(!sample||Series.time(sample.observedAt)>through)return false;
 const key=Series.rowKey(sample);
 const previous=records.get(key),merged=Series.mergeSample(previous,sample);
 if(previous&&previous.fableUsedPercent===merged.fableUsedPercent)return false;
 records.set(key,merged);
 return true;
}
// Only quota observations are retained. Local GET polls never create a new source timestamp.
class History{
 constructor({file=null,claudeFile=null,allowanceFile=null,io=fs}={}){this.file=file;this.claudeFile=claudeFile;this.io=io;this.allowances=allowanceFile?new(require('./allowance-history.cjs').Allowances)({file:allowanceFile,io}):null;this.records=new Map();this.error=null;this.sourceError=null;this.writable=true;if(file)this.load();if(claudeFile)this.seedClaude();}
 read(file){if(this.io.statSync(file).size>MAX_BYTES)throw Error('Quota history exceeds the bounded local read size.');return JSON.parse(this.io.readFileSync(file,'utf8'));}
 load(){
  try{
   const data=this.read(this.file),now=Date.now();
   if(data.version!==1||!Array.isArray(data.observations))throw Error('Unsupported local quota-history format.');
   for(const row of data.observations)retain(this.records,row.provider,row,now);
   this.trim();
  }catch(e){if(e.code!=='ENOENT'){this.error='Saved history could not be loaded; the existing file is preserved.';this.writable=false;}}
 }
 trim(){for(const name of ['Codex','Claude','Gemini']){const rows=[...this.records.values()].filter(r=>r.provider===name).sort((a,b)=>Series.time(a.observedAt)-Series.time(b.observedAt));const cutoff=(Series.time(rows.at(-1)?.observedAt)??0)-KEEP_MS,kept=rows.filter(r=>Series.time(r.observedAt)>=cutoff).slice(-MAX_ROWS),keys=new Set(kept.map(Series.rowKey));for(const r of rows)if(!keys.has(Series.rowKey(r)))this.records.delete(Series.rowKey(r));}}
 // Codex moves an unused week on every read. Keep only its latest position, so it adds no weeks or daily budgets.
 dropReplaced(name){
  const replaced=Pacing.replacedPlaceholders([...this.records.values()].filter(r=>r.provider===name));
  if(!replaced.size)return false;
  for(const [key,r] of this.records)if(r.provider===name&&replaced.has(Pacing.key(r)))this.records.delete(key);
  this.allowances?.forget(name,replaced);
  return true;
 }
 save(){
  if(!this.file||!this.writable)return;
  this.retryWrite=false;
  try{
   // Pretty printing eight weeks of three-provider samples exceeds the read limit.
   const temporary=this.file+'.next',data=JSON.stringify({version:1,observations:[...this.records.values()]});
   if(Buffer.byteLength(data)>MAX_BYTES){
    this.error='Local sample retention failed because the archive exceeds the read limit. Keeping the last readable file and in-memory readings.';
    return;
   }
   this.io.mkdirSync(path.dirname(this.file),{recursive:true});
   this.io.writeFileSync(temporary,data);
   this.io.renameSync(temporary,this.file);
   this.error=null;
  }catch{this.retryWrite=true;this.error='Local sample retention failed; keeping the in-memory readings and existing saved history.';}
 }
 claudeSnapshot(){
  if(!this.claudeFile)return null;
  try{
   const data=this.read(this.claudeFile);
   if(!Array.isArray(data.history))throw Error('Missing quota history');
   return {rows:Series.pairClaude(data.history).map(row=>Series.sample('Claude',row)).filter(Boolean),
    allocations:Array.isArray(data.allocations)?data.allocations:[]};
  }catch{return {rows:[],allocations:[],error:'Earlier Claude samples could not be read; retaining the available readings.'};}
 }
 seedClaude(){
  const snapshot=this.claudeSnapshot(),now=Date.now();
  if(!snapshot)return;
  this.sourceError=snapshot.error||null;
  this.allowances?.ingest('Claude',snapshot.allocations,now);
  let changed=false;
  for(const row of snapshot.rows)if(retain(this.records,'Claude',row,now))changed=true;
  if(changed){this.trim();this.save();}
 }
 baselineSamples(name){
  return this.allowances?[...this.allowances.records.values()].filter(r=>r.provider===name).flatMap(r=>r.sources):[];
 }
 fallback(name,now=Date.now()){
  // The daily archive can survive a failed weekly save. Use its validated
  // observations on the first poll, without treating them as a live receipt.
  const records=[...this.baselineSamples(name),...this.records.values()]
   .filter(r=>r.provider===name&&Series.time(r.observedAt)<=now)
   .sort((a,b)=>Series.time(a.observedAt)-Series.time(b.observedAt));
  const latest=records.at(-1);
  if(!latest)return null;
  const c=Series.cycle(name,latest,{timezone:'America/Los_Angeles',startHour:8,endHour:24});
  return {limitId:latest.limitId,slot:latest.slot,startAt:latest.startAt,resetAt:latest.resetAt,numeric:false,weeklyCycle:c,weeklyAllowances:this.allowances?.forCycle(name,c)||[],weeklyAllowanceError:this.allowances?.error,weeklySamples:Series.rows(name,records,c),weeklyHistory:{retention:'Genuine source observations retained locally for up to eight weeks.',error:this.error||this.sourceError,origin:'Saved quota history; current budget unconfirmed'}};
 }
 enrich(name,raw,dashboard,snapshot=name==='Claude'?this.claudeSnapshot():null){
  const incoming=Array.isArray(raw?.observations)?raw.observations:[];
  const archive=snapshot?.rows??[],allocationArchive=snapshot?.allocations??[];
  this.sourceError=snapshot?.error||null;
  const receipt=Series.time(dashboard.observedAt)??Series.time(dashboard.windows.find(w=>w.weeklyCycle)?.weeklyCycle.latest?.observedAt)??Date.now();
  this.allowances?.ingest(name,[...(Array.isArray(raw?.dailyAllowances)?raw.dailyAllowances:[]),...allocationArchive,...(name==='Codex'?raw?.pace||[]:raw?.windows||[]).flatMap(w=>{const r=w.budget?.record||w.pace?.budget?.record;return r?[r]:[];})],receipt);
  const baselineObservations=this.baselineSamples(name);
  let changed=false;for(const row of [...incoming,...archive,...baselineObservations,...dashboard.windows.flatMap(w=>w.weeklyCycle?[w.weeklyCycle.latest]:[])]){
   if(retain(this.records,name,row,receipt))changed=true;
  }
  if(this.dropReplaced(name))changed=true;
  if(changed)this.trim();
  // An earlier atomic replace can fail while the in-memory sample survives.
  if(changed||this.retryWrite)this.save();
  const saved=[...this.records.values()].filter(r=>r.provider===name);
  return {...dashboard,windows:dashboard.windows.map(w=>w.weeklyCycle?{...w,weeklySamples:Series.rows(name,saved,w.weeklyCycle),weeklyAllowances:this.allowances?.forCycle(name,w.weeklyCycle)||[],weeklyAllowanceError:this.allowances?.error,weeklyHistory:{retention:'Genuine source observations retained locally for up to eight weeks.',error:this.error||this.sourceError,origin:name==='Claude'&&this.claudeFile?'Existing local Claude quota history and reported readings':'Existing local quota endpoint and reported readings'}}:w)};
 }
}
function claudeQuotaFile(config){const file=config?.Claude;if(typeof file!=='string'||!path.win32.isAbsolute(file)||path.win32.basename(file).toLowerCase()!=='claudepacer-v0.3.exe')return null;return path.win32.join(path.win32.dirname(file),'pacer-state.local.json');}
module.exports={History,claudeQuotaFile,MAX_ROWS,MAX_BYTES,KEEP_MS};

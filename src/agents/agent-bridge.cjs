'use strict';
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {linker}=require('./agent-links.cjs');
const {report,publish}=require('./agent-export.cjs');
const {limitMemory}=require('./limit-memory.cjs');
const {ageLimit}=require('./agent-advice.cjs');
const {validate}=require('../settings/setup.cjs');
// A good reading answers agents until it is 15 minutes old or its week resets, whatever a later check did. Only an
// expired sign-in overrides it. The row keeps the reading's own time, so its age still ends it.
function keepReading(row,now){
 const {last}=row;
 if(['ready','signin','reset'].includes(row.state)||!last||last.weekLeft===null)return;
 if(now<last.observedAt||now-last.observedAt>ageLimit||!(last.resetAt>now))return;
 Object.assign(row,last,{state:'ready'});
}
// limitFile: where the memory of omitted limits is saved (the app passes its own data folder).
function create({home=os.homedir(),node=process.execPath,cli=path.join(__dirname,'agent-cli.cjs'),limitFile=path.join(home,'.pacer','limit-memory.local.json')}={}){
 const links=linker({home,node,cli}),file=path.join(home,'.pacer','agent-status.local.json');
 const selected=(settings,dashboard)=>dashboard.filter(d=>settings.providers.includes(d.name));
 // Omitted limits and the last good reading are carried forward with their own times (see limit-memory.cjs).
 const limits=limitMemory({file:limitFile,seed:file});
 let publishError=false;
 // The full report for every provider Pacer reads, with omitted limits carried forward, whatever the
 // agent-access setting. The team snapshot sends it.
 function full(settings,dashboard,now=Date.now()){
  const next=report(selected(settings,dashboard),settings.agents,now);
  limits.carry(next.accounts,now);
  for(const row of next.accounts)keepReading(row,now);
  return next;
 }
 // Call after every reading. Updates the memory of omitted limits that the agent report and the team snapshot
 // share, only while agent access or team mode uses it: with both off, nothing is worked out or written.
 // Returns whether the memory was updated. It never throws, so a failure cannot hold back the reading.
 function remember(settings,dashboard,{team=false}={},now=Date.now()){
  if(!settings.agents?.enabled&&!team)return false;
  try{full(settings,dashboard,now);return true}catch{return false}
 }
 function snapshot(settings,dashboard,now){
  return settings.agents?.enabled?full(settings,dashboard,now):report(selected(settings,dashboard),settings.agents,now);
 }
 function info(settings,dashboard,now=Date.now()){
  let status;
  try{status=links.status()}catch{status={connected:[],changed:[],installed:false,warning:'Check the local agent configuration files.'}}
  return {...status,disconnected:settings.agents?.enabled&&!status.installed&&!status.warning,detected:links.detected(),publishError,command:links.bin,report:snapshot(settings,dashboard,now)};
 }
 function update(settings,dashboard,now=Date.now()){
  if(!settings.agents?.enabled)return false;
  try{
   if(!links.installed())return false;
   const data=snapshot(settings,dashboard,now);
   data.accounts=data.accounts.filter(row=>data.preferences.allowed.includes(row.name));
   publish(file,data);
   publishError=false;
   return true;
  }catch{publishError=true;return false}
 }
 function apply(before,input,write,{changedLinks=true}={}){
  const next=validate(input),prefs=next.agents;
  // A budget worked out for another schedule no longer counts. The reading itself does.
  const save=value=>{
   const saved=write(value);
   if(JSON.stringify(next.schedule)!==JSON.stringify(before.schedule))limits.forgetPlan();
   return saved;
  };
  if(!prefs.enabled&&!before.agents?.enabled)return save(next);
  let undo;
  try{
   if(prefs.enabled&&(!fs.existsSync(node)||!fs.existsSync(cli)))throw Error('Local CLI runtime is missing.');
   if(changedLinks)undo=links.configure(prefs.clients,prefs.alerts,prefs.enabled);
   // Invalidate previous readings before exposing a different set of providers.
   publish(file,null);
  }catch(error){
   undo?.();
   const e=new Error('Agent settings could not be applied.');e.code='agent_links';
   e.userMessage=error.code==='EACCES'||error.code==='EPERM'?'Close the agent settings files and retry. Access was denied.':
    'Could not update the local agents. Check their profile files and the Pacer command, or leave agent access off.';
   throw e;
  }
  try{return save(next)}catch(error){undo?.();throw error}
 }
 return {info,update,apply,full,remember};
}
module.exports={create};

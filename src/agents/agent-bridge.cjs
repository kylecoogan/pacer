'use strict';
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {linker}=require('./agent-links.cjs');
const {report,publish}=require('./agent-export.cjs');
const {validate}=require('../settings/setup.cjs');
function create({home=os.homedir(),node=process.execPath,cli=path.join(__dirname,'agent-cli.cjs')}={}){
 const links=linker({home,node,cli}),file=path.join(home,'.pacer','agent-status.local.json');
 const selected=(settings,dashboard)=>dashboard.filter(d=>settings.providers.includes(d.name));
 let publishError=false,prior=null;
 // A temporarily omitted sublimit must not grant capacity. Only a newer
 // provider observation or its own reset can supersede the earlier limit.
 function snapshot(settings,dashboard,now){
  const next=report(selected(settings,dashboard),settings.agents,now);
  if(!settings.agents?.enabled)return next;
  if(prior===null){
   prior=[];
   try{
    if(fs.lstatSync(file).isFile()&&fs.statSync(file).size<=32768){
     const saved=JSON.parse(fs.readFileSync(file,'utf8'));
     if(saved.version===1&&Array.isArray(saved.accounts))prior=saved.accounts;
    }
   }catch{}
  }
  for(const item of next.accounts){
   const old=prior.find(p=>p?.name===item.name);
   for(const kind of ['session','fable']){
    const limit=old?.[kind],incoming=item[kind];
    if(!Number.isSafeInteger(limit?.resetAt)||limit.resetAt<=now||limit.resetAt-now>8*86400000||
       !Number.isSafeInteger(limit.observedAt)||limit.observedAt>now)continue;
    if(incoming?.left!=null&&incoming.observedAt>=limit.observedAt&&
       (incoming.observedAt>limit.observedAt||limit.left!==0||incoming.left===0))continue;
    item[kind]={left:limit.left===0?0:null,observedAt:limit.observedAt,resetAt:limit.resetAt};
   }
  }
  return next;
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
   prior=data.accounts;
   publishError=false;
   return true;
  }catch{publishError=true;return false}
 }
 function apply(before,input,save,{changedLinks=true}={}){
  const next=validate(input),prefs=next.agents;
  if(!prefs.enabled&&!before.agents?.enabled)return save(next);
  let undo;
  try{
   if(prefs.enabled&&(!fs.existsSync(node)||!fs.existsSync(cli)))throw Error('Local CLI runtime is missing.');
   if(changedLinks)undo=links.configure(prefs.clients,prefs.alerts,prefs.enabled);
   // Invalidate previous readings before exposing a different set of providers.
   publish(file,null);
   if(!prefs.enabled)prior=null;
  }catch(error){
   undo?.();
   const e=new Error('Agent settings could not be applied.');e.code='agent_links';
   e.userMessage=error.code==='EACCES'||error.code==='EPERM'?'Close the agent settings files and retry. Access was denied.':
    'Could not update the local agents. Check their profile files and the Pacer command, or leave agent access off.';
   throw e;
  }
  try{return save(next)}catch(error){undo?.();throw error}
 }
 return {info,update,apply};
}
module.exports={create};

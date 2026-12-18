'use strict';
// A small local record of the latest checks of each provider, to explain a missing reading afterwards. It holds
// times, states and reason codes: no usage numbers, provider text or account details.
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const kept=60,saveEvery=60000;
const word=v=>typeof v==='string'&&/^[a-z-]{1,32}$/.test(v)?v:null;
function create({file,now=Date.now}){
 let log=null,savedAt=-Infinity;
 function load(){
  try{
   const saved=JSON.parse(fs.readFileSync(file,'utf8'));
   if(saved.version===1&&saved.providers&&typeof saved.providers==='object'){
    return Object.fromEntries(Object.entries(saved.providers).filter(([,list])=>Array.isArray(list)).map(([name,list])=>[name,list.slice(-kept)]));
   }
  }catch{}
  return {};
 }
 function save(){
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(tmp,JSON.stringify({version:1,providers:log}),{flag:'wx',mode:0o600});fs.renameSync(tmp,file)}
  catch{}finally{try{fs.unlinkSync(tmp)}catch{}}
 }
 // Equal results in a row share one entry with a count. Never throws.
 function record(name,collection){
  if(!['Codex','Claude','Gemini'].includes(name)||!collection)return;
  log??=load();
  const at=new Date(now()).toISOString(),list=log[name]??=[],last=list.at(-1);
  const next={state:word(collection.state),reason:word(collection.code),readingAt:Number.isFinite(Date.parse(collection.sourceObservedAt))?collection.sourceObservedAt:null};
  const same=last&&last.state===next.state&&last.reason===next.reason;
  if(same)Object.assign(last,{to:at,count:last.count+1,readingAt:next.readingAt});
  else{list.push({from:at,to:at,count:1,...next});list.splice(0,list.length-kept)}
  if(!same||Math.abs(now()-savedAt)>=saveEvery){savedAt=now();save()}
 }
 return {record};
}
module.exports={create,kept};

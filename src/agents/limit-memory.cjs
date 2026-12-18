'use strict';
// Usage screens sometimes leave out the session or Fable limit, and checks sometimes fail. The memory keeps each
// provider's latest limits and last good reading, and puts them back into a report that lacks them. Each keeps
// its own value and time, so an earlier limit never counts as newer than it is: agent-advice.cjs uses a value for
// 15 minutes, and a limit at 0 until its reset. Only a newer provider observation or the limit's own reset can
// supersede it. It is shared by the local agent report and the team
// snapshot, covers every provider Pacer reads whatever the agent-access setting, and is saved in its own small
// file so the rule also holds after a restart. The file holds only provider names and limit numbers.
//
// const limits = limitMemory({ file, seed });  // file: where the memory is saved; seed: an older saved report
//                                               // (the agent report), read once for providers the file lacks
// limits.carry(accounts, now)                   // fills omitted limits in place, remembers them, returns accounts
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const maxBytes=32768;
const number=v=>Number.isSafeInteger(v)?v:null;
const limit=v=>v&&typeof v==='object'?{left:amount(v.left),observedAt:number(v.observedAt),resetAt:number(v.resetAt)}:null;
const amount=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
const reading=v=>v&&typeof v==='object'&&number(v.observedAt)!==null?{observedAt:v.observedAt,weekLeft:amount(v.weekLeft),resetAt:number(v.resetAt),
 todayLeft:amount(v.todayLeft),budget:amount(v.budget),dayEnds:number(v.dayEnds),estimated:v.estimated===true,delta:amount(v.delta)}:null;
const entry=a=>({name:a.name,session:limit(a.session),fable:limit(a.fable),last:reading(a.last)});
function accounts(file){
 try{
  if(file&&fs.lstatSync(file).isFile()&&fs.statSync(file).size<=maxBytes){
   const data=JSON.parse(fs.readFileSync(file,'utf8'));
   if(data.version===1&&Array.isArray(data.accounts))return data.accounts.filter(a=>typeof a?.name==='string').map(entry);
  }
 }catch{}
 return [];
}
function limitMemory({file=null,seed=null}={}){
 let prior=null,written=null;
 function load(){
  const own=accounts(file),names=new Set(own.map(a=>a.name));
  written=JSON.stringify({version:1,accounts:own});
  return [...own,...accounts(seed).filter(a=>!names.has(a.name))];
 }
 function save(){
  if(!file)return;
  const text=JSON.stringify({version:1,accounts:prior});
  if(text===written||Buffer.byteLength(text)>maxBytes)return;
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
   fs.mkdirSync(path.dirname(file),{recursive:true});
   fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600});fs.renameSync(tmp,file);
   written=text;
  }catch{}finally{try{fs.unlinkSync(tmp)}catch{}}
 }
 function carry(list,now){
  prior??=load();
  for(const item of list){
   const old=prior.find(p=>p?.name===item.name);
   if(old?.last&&old.last.observedAt<=now&&!(item.last?.observedAt>=old.last.observedAt))item.last=old.last;
   for(const kind of ['session','fable']){
    const limit=old?.[kind],incoming=item[kind];
    if(!Number.isSafeInteger(limit?.resetAt)||limit.resetAt<=now||limit.resetAt-now>8*86400000||
       !Number.isSafeInteger(limit.observedAt)||limit.observedAt>now)continue;
    if(incoming?.left!=null&&incoming.observedAt>=limit.observedAt&&
       (incoming.observedAt>limit.observedAt||limit.left!==0||incoming.left===0))continue;
    item[kind]={left:limit.left,observedAt:limit.observedAt,resetAt:limit.resetAt};
   }
  }
  const names=new Set(list.map(a=>a.name));
  prior=[...prior.filter(p=>!names.has(p?.name)),...list.map(entry)];
  save();
  return list;
 }
 return {carry};
}
module.exports={limitMemory};

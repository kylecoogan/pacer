'use strict';
// A temporarily omitted session or Fable sublimit must not grant capacity. The memory keeps each provider's
// latest limits and puts an earlier limit back into a report that leaves it out. Only a newer provider
// observation or the limit's own reset can supersede it. It starts from the last saved agent report, so the
// rule also holds after a restart, and it is shared by the local agent report and the team snapshot.
//
// const limits = limitMemory({ file });   // file: the saved agent report, read once
// limits.carry(accounts, now)              // fills omitted limits in place, remembers them, returns accounts
const fs=require('node:fs');
function saved(file){
 try{
  if(file&&fs.lstatSync(file).isFile()&&fs.statSync(file).size<=32768){
   const data=JSON.parse(fs.readFileSync(file,'utf8'));
   if(data.version===1&&Array.isArray(data.accounts))return data.accounts;
  }
 }catch{}
 return [];
}
function limitMemory({file=null}={}){
 let prior=null;
 function carry(accounts,now){
  prior??=saved(file);
  for(const item of accounts){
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
  const names=new Set(accounts.map(a=>a.name));
  prior=[...prior.filter(p=>!names.has(p?.name)),...accounts.map(({name,session,fable})=>({name,session,fable}))];
  return accounts;
 }
 return {carry};
}
module.exports={limitMemory};

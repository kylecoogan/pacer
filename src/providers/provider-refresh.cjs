'use strict';
// A check owns just one provider. Replacing the settings or starting a manual
// check revokes pending reads before they can modify history or the UI.
function create({read,receive,begin=()=>{}}){
 const jobs=new Map();
 let stopped=false;
 function poll(name,manual=false){
  if(stopped)return Promise.resolve();
  const existing=jobs.get(name);
  if(existing&&(!manual||existing.manual))return existing.promise;
  const job={manual};
  const current=()=>jobs.get(name)===job;
  job.promise=Promise.resolve().then(async()=>{
   if(!current())return;
   begin(name,manual);
   let answer;
   try{answer=await read(name,manual)}catch{answer=null}
   if(current())return receive(name,answer,manual);
  }).finally(()=>{if(current())jobs.delete(name)});
  jobs.set(name,job);
  return job.promise;
 }
 return {poll,cancel:name=>jobs.delete(name),stop(){stopped=true;jobs.clear()}};
}
// One click fans out to the selected providers. Each still publishes as soon
// as its own reading arrives. An older schedule cannot complete a new batch.
function batch({selected,check,changed}){
 let job=null,state=null;
 function run(){
  if(job)return job;
  const providers=[...new Set(selected())];
  const current=Promise.allSettled(providers.map(name=>Promise.resolve().then(()=>{
   if(job===current)return check(name);
  }))).then(results=>{
   if(job!==current)return;
   const failed=providers.filter((_,i)=>results[i].status==='rejected'||!results[i].value);
   job=null;
   state={busy:false,failed,finishedAt:Date.now()};
   changed(state);
  });
  job=current;
  state={busy:true,failed:[]};
  changed(state);
  return job;
 }
 return {run,get state(){return state},stop(){job=null;state=null}};
}
module.exports={create,batch};

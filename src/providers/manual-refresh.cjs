'use strict';
const Local=require('./local-status.cjs');
const providers={Codex:4317,Claude:4318};
const stamp=(name,raw)=>name==='Claude'?raw?.source?.receivedAt:raw?.lastSuccess;
const fresh=(name,raw,before,now=Date.now())=>{
 const at=Date.parse(stamp(name,raw));
 return Object.hasOwn(providers,name)&&typeof stamp(name,raw)==='string'&&Number.isFinite(at)&&at>(Date.parse(before)||0)&&at<=now&&now-at<=15*60000&&!raw.paused&&!raw.error&&!raw.allowanceError&&(name!=='Claude'||raw.access?.numeric===true);
};
function failure(name,raw){
 if(raw?.paused)return 'Collection paused';
 if(name==='Claude'&&(raw?.reader?.actionRequired==='sign-in'||raw?.access?.actionRequired==='sign-in'))return 'Sign-in required';
 return 'Check failed; saved reading kept';
}
function create({read=Local.read,request=Local.refresh,onState=()=>{},onStatus=()=>{},now=Date.now,wait=ms=>new Promise(r=>setTimeout(r,ms)),timeout=45000}={}){
 const states={},jobs=new Map();
 function set(name,next){states[name]=next;onState(name,next);}
 function check(name){
  if(!Object.hasOwn(providers,name))return Promise.resolve(null);
  if(jobs.has(name))return jobs.get(name);
  // Set the lock before starting any async callback, including onState.
  const job=Promise.resolve().then(async()=>{
   const startedAt=new Date(now()).toISOString();let before;
   set(name,{state:'checking',message:'Checking…',startedAt});
   try{
    const port=providers[name],deadline=now()+timeout,readCurrent=()=>read(port,{timeout:Math.max(1,Math.min(15000,deadline-now()))}),baseline=await readCurrent();before=stamp(name,baseline);
    if(!baseline||baseline.paused){
     if(name==='Codex')onStatus(name,baseline);
     throw new Error(baseline?'Collection paused':'Local collector unavailable');
    }

    let raw=baseline;
    if(!(name==='Claude'&&baseline.reader?.sessionRunning)){
     let response=await request(name,{timeout:Math.max(1,deadline-now())});
     // A cooldown did not start a read. Retry once within the original deadline.
     if(name==='Codex'&&response?.status===429&&response.raw?.refreshing===false&&Number.isFinite(response.raw.retryAfterMs)){
      const delay=Math.max(1,Math.min(5000,response.raw.retryAfterMs));
      if(now()+delay>=deadline)throw new Error('Wait a few seconds before checking again; saved reading kept');
      await wait(delay);response=await request(name,{timeout:Math.max(1,deadline-now())});
      if(response?.status===429&&response.raw?.refreshing===false)throw new Error('Wait a few seconds before checking again; saved reading kept');
     }
     if(!response?.raw){
      if(name==='Codex')onStatus(name,null);
      throw new Error('Local collector unavailable');
     }
     raw=response.raw;
     if(response.status!==200||!fresh(name,raw,before,now()))onStatus(name,raw);
     if(response.status!==200&&response.status!==429)throw new Error(failure(name,raw));
     // Codex responds after its guarded read completes. 429 can mean a scheduled read is already in progress.
     if(name==='Codex'&&response.status===200&&!fresh(name,raw,before,now()))throw new Error(failure(name,raw));
    }
    while(!fresh(name,raw,before,now())){
     if(raw.paused)throw new Error('Collection paused');
     if(name==='Claude'&&!raw.reader?.sessionRunning)throw new Error(failure(name,raw));
     if(now()>=deadline)throw new Error('Still waiting; saved reading kept');
     await wait(500);const latest=await readCurrent();if(latest){raw=latest;onStatus(name,raw);}
    }
    if(onStatus(name,raw)===false)throw new Error(failure(name,raw));
    set(name,{state:'success',message:'Check complete',finishedAt:new Date(now()).toISOString(),observedAt:stamp(name,raw)});return raw;
   }catch(e){set(name,{state:'error',message:e.message||'Check failed; saved reading kept',startedAt,before,finishedAt:new Date(now()).toISOString()});return null;}
  }).finally(()=>jobs.delete(name));jobs.set(name,job);return job;
 }
 // GET receipt times never renew freshness. Recover only after this provider's
 // successful acquisition advances beyond the failed check's baseline.
 function observe(name,raw){
  const previous=states[name];if(jobs.has(name)||previous?.state!=='error')return false;
  const before=Number.isFinite(Date.parse(previous.before))?previous.before:previous.startedAt;
  if(!fresh(name,raw,before,now()))return false;
  set(name,{state:'success',message:'Check recovered',finishedAt:new Date(now()).toISOString(),observedAt:stamp(name,raw)});return true;
 }
 return {check,observe,states,busy:name=>jobs.has(name)};
}
module.exports={create,stamp,fresh};

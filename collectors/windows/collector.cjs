// Supported official protocol; no inference, authentication mutation, or raw diagnostic logging.
const {spawn}=require('node:child_process'),readline=require('node:readline'),path=require('node:path'),Runtime=require('./codex-runtime.cjs');
function sanitizeResult(result){
 const map=result?.rateLimitsByLimitId||(result?.rateLimits?{[result.rateLimits.limitId||'codex']:result.rateLimits}:null);
 if(!map)throw new Error('Official quota response contained no allowance data.');
 const rateLimitsByLimitId=Object.create(null);
 for(const [id,b]of Object.entries(map)){
  const clean={limitId:id,limitName:typeof b?.limitName==='string'?b.limitName:null};
  for(const slot of ['primary','secondary']){
   const w=b?.[slot];clean[slot]=null;if(!w)continue;
   if(![w.usedPercent,w.windowDurationMins,w.resetsAt].every(x=>typeof x==='number'&&Number.isFinite(x))||w.usedPercent<0||w.windowDurationMins<=0)throw new Error('Quota window is missing valid percent, duration, or reset.');
   clean[slot]={usedPercent:w.usedPercent,windowDurationMins:w.windowDurationMins,resetsAt:w.resetsAt};
  }
  rateLimitsByLimitId[id]=clean;
 }
 const cleanResult={rateLimitsByLimitId};
 // Documented, read-only account/rateLimits/read field. Detail rows may be capped;
 // only the authoritative whole count is retained. Never retain opaque credit IDs.
 if(Object.hasOwn(result,'rateLimitResetCredits')){
  const count=result.rateLimitResetCredits?.availableCount;
  cleanResult.rateLimitResetCredits=Number.isSafeInteger(count)&&count>=0?{availableCount:count}:null;
 }
 return cleanResult;
}
// An expired sign-in is the one failure that needs the user. Only this yes or no leaves the message.
const signedOut=error=>error.code===401||/unauthorized|not (?:logged|signed) in|authenticat|login required|sign in|\b401\b/i.test(String(error.message));
class Collector{
 constructor({executable,profile,spawnProcess=spawn,timeoutMs=20000}){Object.assign(this,{executable,profile,spawnProcess,timeoutMs});this.sequence=0;this.pending=new Map();this.proc=null;this.ready=null;this.busy=null;}
 request(method,params){
  if(!['initialize','account/rateLimits/read'].includes(method))return Promise.reject(new Error('Method is not allowed.'));
  const id=++this.sequence;return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('Official quota request timed out.'));this.stop();},this.timeoutMs);
   this.pending.set(id,{resolve,reject,timer});this.proc.stdin.write(JSON.stringify({id,method,...(params?{params}:{})})+'\n');
  });
 }
 async start(){
  if(this.ready)return this.ready;
  this.ready=(async()=>{
   const env={...process.env,HOME:this.profile,USERPROFILE:this.profile,CODEX_HOME:path.join(this.profile,'.codex')};
   const executable=Runtime.resolve(this.executable);
   const proc=this.spawnProcess(executable,['app-server','--listen','stdio://'],{env,windowsHide:true,stdio:['pipe','pipe','pipe']});this.proc=proc;
   const failed=()=>{if(this.proc===proc)this.stop(new Error('Installed Codex runtime could not start. Open Codex to finish its update, then check again.'));};
   proc.stderr.on('data',()=>{});proc.on('error',failed);proc.stdin.on('error',failed);
   proc.on('exit',()=>{if(this.proc===proc)this.stop(new Error('Official app-server exited. Check approved execution context and existing sign-in.'));});
   readline.createInterface({input:proc.stdout}).on('line',line=>{
    let m;try{m=JSON.parse(line);}catch{return;}
    const task=this.pending.get(m.id);if(!task)return;this.pending.delete(m.id);clearTimeout(task.timer);
    if(m.error)task.reject(Object.assign(new Error('Official quota read failed (code '+String(m.error.code)+'). Check existing sign-in and access.'),signedOut(m.error)?{actionRequired:'sign-in'}:{}));else task.resolve(m.result);
   });
   await this.request('initialize',{clientInfo:{name:'local_codex_pace',title:'Local Codex Pace',version:'0.2.0'}});
   proc.stdin.write(JSON.stringify({method:'initialized',params:{}})+'\n');
  })();
  try{await this.ready;}catch(e){this.stop();throw e;}
 }
 async read(){
  if(this.busy)return this.busy;this.busy=(async()=>{await this.start();const result=sanitizeResult(await this.request('account/rateLimits/read'));return {observedAt:new Date().toISOString(),result};})();
  try{return await this.busy;}finally{this.busy=null;}
 }
 stop(error=new Error('Collector stopped.')){const proc=this.proc;this.proc=null;this.ready=null;for(const t of this.pending.values()){clearTimeout(t.timer);t.reject(error);}this.pending.clear();if(proc){proc.stdin.end();proc.kill();}}
}
module.exports={Collector,sanitizeResult};

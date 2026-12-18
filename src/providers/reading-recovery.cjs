'use strict';
// Reads a provider again by itself when its scheduled reading failed or did not come, for example after the
// computer slept. Collectors read every 5 minutes, so the third miss in a row would leave agents without a current
// reading. Retries wait longer each time, and each provider has one read at a time.
//
// force(name)            // starts an official read; resolves to the collector's answer, or null
// status(name)           // the collector's answer without a new read, or null
// publish(name, answer)  // hands over the final answer
const delays=[60000,120000,300000];
// One missed 5-minute reading, plus time for the read itself.
const missed=6.5*60000;
function create({force,status,publish,now=Date.now,wait=ms=>new Promise(r=>setTimeout(r,ms)),timeout=45000}){
 const jobs=new Map(),tries=new Map();
 const checking=answer=>answer?.reader?.sessionRunning===true||answer?.refreshing===true;
 function renew(name){
  if(jobs.has(name))return jobs.get(name);
  const job=(async()=>{
   const deadline=now()+timeout;
   let answer=await force(name);
   while(checking(answer)&&now()<deadline){await wait(1000);answer=await status(name)??answer}
   // A read that is still running can answer later, through the usual polling.
   if(!checking(answer))await publish(name,answer);
  })().catch(()=>{}).finally(()=>jobs.delete(name));
  jobs.set(name,job);
  return job;
 }
 // An expired sign-in or a paused collector needs its own change first; the usual schedule notices it.
 function due(row,at){
  const c=row.collection;
  if(!c||c.code==='sign-in'||c.actionRequired||c.state==='paused'){tries.delete(row.name);return false}
  const read=Date.parse(c.sourceObservedAt),late=at-read>missed;
  if(!late&&!['error','offline'].includes(c.state)){tries.delete(row.name);return false}
  let next=tries.get(row.name);
  if(!next)tries.set(row.name,next={count:0,at:late?at:at+delays[0]});
  if(at<next.at||jobs.has(row.name))return false;
  next.at=at+delays[Math.min(next.count++,delays.length-1)];
  return true;
 }
 // Call with the dashboard rows at every scheduled poll. Returns the providers it started to read.
 function tick(rows,at=now()){
  const started=rows.filter(row=>due(row,at)).map(row=>row.name);
  for(const name of started)renew(name);
  return started;
 }
 // After sleep, earlier waits no longer count.
 return {renew,tick,wake:()=>tries.clear(),busy:name=>jobs.has(name)};
}
module.exports={create,delays,missed};

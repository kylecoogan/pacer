'use strict';
// A small client for the sync server's member API (see server/README.md). Errors carry a code:
//   unreachable  no answer, a timeout, a server error or an unreadable answer
//   refused      the server rejected the token (401 or 403)
//   clock_ahead  this computer's clock is over 5 minutes ahead of the server's; a send works once it is corrected
//   unknown_member, too_large, invalid  other refusals the caller can report
const {checkServer}=require('./team-rules.cjs');
const responseLimit=2*1024*1024;
function failure(code,message){const e=Error(message);e.code=code;return e}
function client({server,token,timeoutMs=10000,fetch=globalThis.fetch}){
 const base=checkServer(server);
 async function call(method,route,body){
  let response,text;
  try{
   response=await fetch(base+route,{method,redirect:'error',signal:AbortSignal.timeout(timeoutMs),
    headers:{authorization:'Bearer '+token,...body?{'content-type':'application/json'}:{}},
    body:body===undefined?undefined:JSON.stringify(body)});
   if(Number(response.headers.get('content-length'))>responseLimit)throw Error('too large');
   text=await response.text();
   if(text.length>responseLimit)throw Error('too large');
  }catch{throw failure('unreachable','The team server could not be reached.')}
  let data=null;
  try{data=JSON.parse(text)}catch{}
  if(response.status===401||response.status===403)throw failure('refused','The team server refused this member token. Ask the team admin for a new one.');
  if(response.status===404&&data?.error==='unknown_member')throw failure('unknown_member',data.message||'No such team member.');
  if(response.status===413)throw failure('too_large','The snapshot is over the server’s 64 KB limit.');
  if(response.status>=500||!response.ok&&!data)throw failure('unreachable','The team server failed to answer.');
  if(data?.error==='clock_ahead')throw failure('clock_ahead','This computer’s clock is more than 5 minutes ahead of the team server’s. Correct the date and time on this computer.');
  if(!response.ok)throw failure('invalid',data?.message||'The team server refused the request.');
  if(!data||typeof data!=='object')throw failure('unreachable','The team server sent an unreadable answer.');
  return data;
 }
 return {
  // { serverTime, members: [{ name, snapshot: null | { version, reportedAt, receivedAt, data } }] }
  async snapshots(){
   const data=await call('GET','/v1/snapshots');
   if(!Array.isArray(data.members))throw failure('unreachable','The team server sent an unreadable answer.');
   return data;
  },
  // Sends this member's own snapshot, as built by buildSnapshot.
  sendSnapshot(name,snapshot){return call('PUT','/v1/snapshots/'+encodeURIComponent(name),snapshot)},
 };
}
module.exports={client};

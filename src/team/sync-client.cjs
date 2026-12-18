'use strict';
// A small client for the sync server's member API (see server/README.md). Errors carry a code:
//   unreachable  no answer, a timeout, a server error or an unreadable answer
//   refused      the server rejected the token (401 or 403)
//   unknown_member, too_large, invalid  other refusals the caller can report
const responseLimit=2*1024*1024;
function failure(code,message){const e=Error(message);e.code=code;return e}
function checkServer(server){
 let url;
 try{url=new URL(server)}catch{throw failure('invalid','The team server address is not a valid URL.')}
 const loopback=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&loopback))throw failure('invalid','The team server address must use https.');
 if(url.username||url.password||url.search||url.hash)throw failure('invalid','The team server address must not include a user name, query or fragment.');
 return url.origin+url.pathname.replace(/\/+$/,'');
}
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
module.exports={client,checkServer};

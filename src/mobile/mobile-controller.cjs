'use strict';
const Mobile=require('./mobile-share.cjs');
const Tailscale=require('./tailscale-serve.cjs');

// One listener at a time. The owner of a foreground Serve session is also
// responsible for closing it before releasing the loopback port.
function controller({save=()=>{},onChange=()=>{},gateway=Tailscale,reconnectDelays=[2500,8000,20000,60000],...options}){
 const share=Mobile.create({...options,onChange});
 let retry=null,attempt=0,disposed=false;
 function cancelRetry(){clearTimeout(retry);retry=null}
 function reconnect(){
  if(!requested||disposed||retry||current||stopping||chosen==='wifi')return;
  const delay=reconnectDelays[Math.min(attempt++,reconnectDelays.length-1)];
  retry=setTimeout(()=>{retry=null;start(chosen,{restore:true})},delay);
  retry.unref?.();
  onChange();
 }
 let current=null,stopping=null,lastError='',chosen='',requested=false;
 function state(){
  const s=share.state(),active=!!current?.ready&&s.active;
  return {...s,active,starting:!!current&&!current.ready&&!stopping,stopping:!!stopping,
   requested,retrying:!!retry,transport:chosen||'tailscale',error:lastError,
   url:active?s.url:null,qr:active?s.qr:null,expiresAt:active?s.expiresAt:null,
   origin:active?s.origin:null,connected:active&&s.connected,
   message:stopping?'Stopping…':lastError||(current&&!active?'Connecting…':s.message)};
 }
 async function closeRun(run){
  if(!run)return;
  run.cancel.abort();
  await run.opening?.catch(()=>{});
  try{await run.close?.()}finally{await share.stop()}
 }
 async function close({remember=true,reason='',recover=false}={}){
  cancelRetry();
  if(stopping){await stopping;if(remember&&requested)return close();return state()}
  const run=current;
  current=null;lastError=reason;
  if(remember){
   try{save({enabled:false});requested=false}
   catch{lastError='Sharing stopped, but Pacer couldn’t save that change. Try turning it off again before restarting.'}
  }
  stopping=closeRun(run);onChange();
  try{await stopping}finally{stopping=null;if(recover)reconnect();onChange()}
  return state();
 }
 async function start(choice,{pair=true,restore=false}={}){
  if(disposed||stopping)return state();
  if(current){
   const s=state();
   if(current.choice!==choice)s.error='Stop sharing before changing the connection.';
   return s;
  }
  cancelRetry();
  const tail=choice==='tailscale'||choice==='tailscale-https';
  const run={choice,ready:false,cancel:new AbortController()};
  current=run;chosen=tail?choice:'wifi';lastError='';
  if(restore)requested=true;
  onChange();
  const live=()=>current===run&&!run.cancel.signal.aborted;
  run.opening=(async()=>{
   const route=tail?await gateway.inspect(choice==='tailscale-https',run.cancel.signal):null;
   if(!live())return;
   const opened=await share.start(tail?'tailscale':choice,{pair:false,privateOrigin:route?.origin});
   if(!live())return;
   if(!opened.active)throw Object.assign(Error(),{userMessage:opened.message});
   if(tail)run.close=await gateway.open(route,opened.port,()=>{
    if(live())return close({remember:false,recover:true,reason:'Tailscale disconnected. Check the connection and try again.'});
   },run.cancel.signal);
   if(!live())return;
   if(!restore){
    try{save({enabled:true,transport:chosen})}
    catch{throw Object.assign(Error(),{userMessage:'Pacer couldn’t save the connection. Check file permissions and try again.'})}
   }
   requested=true;run.ready=true;attempt=0;
   if(pair&&!restore)share.newPairing();
  })();
  try{await run.opening}
  catch(e){
   if(live())await close({remember:false,recover:restore&&tail&&!!e.retryable,reason:e.userMessage||'Pacer couldn’t start sharing. Check Tailscale and try again.'});
  }
  onChange();
  return state();
 }
 return {start,state,stop:()=>close(),dispose:()=>{disposed=true;return close({remember:false})},
  setControl(id,enabled){return enabled&&!current?.ready?false:share.setControl(id,enabled)},
  notify:share.notify,clientState:share.clientState,pairings:share.pairings,forget:share.forget,
  newPairing(){if(current?.ready)share.newPairing();return state()},
  refreshNetworks(){share.refreshNetworks();return state()},
  get active(){return !!current?.ready&&share.active}};
}
module.exports={controller};

(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PacerMobileSession=factory();})(typeof globalThis==='object'?globalThis:this,function(){
 'use strict';
 const MAX_DISPLAY_AGE=45000,RESYNC_GAP=60000;
 const KEY='pacer.mobile.pairing.v2',CACHE='pacer.mobile.saved.v2',validToken=t=>typeof t==='string'&&/^[A-Za-z0-9_-]{43}$/.test(t),validQR=t=>typeof t==='string'&&/^[A-Za-z0-9_-]{22}$/.test(t);
 const validDisplay=d=>Array.isArray(d?.providers)&&d.providers.length>0&&d.providers.length<=3&&
  new Set(d.providers.map(p=>p?.name)).size===d.providers.length&&
  d.providers.every(p=>['Codex','Claude','Gemini'].includes(p?.name)&&Array.isArray(p.constraints)&&typeof p.manualResets?.text==='string');
 function randomToken(){const bytes=new Uint8Array(32);globalThis.crypto.getRandomValues(bytes);let binary='';for(const b of bytes)binary+=String.fromCharCode(b);return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
 function create({fragment='',storage=null,cacheStorage=null,fetch:request=globalThis.fetch,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,onChange=()=>{},onPaired=()=>{},visible=true,timeout=32000,makeToken=randomToken,label='Browser'}={}){
  let clockOffset=0,removal=null,control=false,device=null,build=null;
  const actions=new Set();
  let bootstrap=fragment.replace(/^#/,''),token=null,id=null,pendingPair=false,persistent=false,saved=null,lastContact=0,lastDisplayAt=0,lastResyncAt=-Infinity,forceNext=false,disposed=false,phase='connecting',revision=null,timer=null,flight=null,failures=0,lastResume=-Infinity;
  const remove=()=>{try{storage?.removeItem(KEY);}catch{}try{cacheStorage?.removeItem(KEY);cacheStorage?.removeItem(CACHE);}catch{}};
  function remember(){const text=JSON.stringify({token,id,pending:pendingPair});try{if(storage){storage.setItem(KEY,text);persistent=true;return true;}}catch{}try{cacheStorage?.setItem(KEY,text);}catch{}persistent=false;return false;}
  for(const target of [storage,cacheStorage]){try{const record=JSON.parse(target?.getItem(KEY)||'null');if(validToken(record?.token)){token=record.token;id=record.id||null;pendingPair=record.pending===true;persistent=target===storage;break;}}catch{}}
  try{const cache=JSON.parse(cacheStorage?.getItem(CACHE)||'null');if(validDisplay(cache?.saved)&&cache.token===token){saved=cache.saved;lastContact=cache.lastContact||0;lastDisplayAt=cache.lastDisplayAt||cache.lastContact||0;}}catch{}
  if(token)phase='reconnecting';else if(!validQR(bootstrap))phase='unpaired';
  const view=()=>({phase,control,device,build,computerNow:now()+clockOffset,saved,lastContact,lastDisplayAt,dataStale:!!saved&&now()-lastDisplayAt>MAX_DISPLAY_AGE,offline:phase!=='connected'||!saved||now()-lastContact>45000||!!saved&&now()-lastDisplayAt>MAX_DISPLAY_AGE,visible,paired:!!token&&!pendingPair,persistent});
  const emit=()=>onChange(view()),terminal=()=>phase==='unpaired'||phase==='forgotten'||phase==='full';
  function stopActions(reason){
   for(const action of actions)action.cancel(reason);
   actions.clear();
  }
  function clearAccess(){
   control=false;device=null;stopActions('readonly');
  }
  function unpair(nextPhase){
   cancel();clearAccess();token=null;id=null;pendingPair=false;persistent=false;
   bootstrap='';revision=null;saved=null;remove();phase=nextPhase;emit();
  }
  async function action(name,input={}){
   if(!token||!control||removal||disposed)return {error:'readonly'};
   if(!visible||phase!=='connected'||now()-lastContact>45000)return {error:'offline'};
   const controller=new AbortController();
   let deadline,entry;
   const cancelAction=new Promise(resolve=>{
    entry={cancel:reason=>{resolve({error:reason});controller.abort()}};
    actions.add(entry);
    deadline=setTimer(()=>entry.cancel('timeout'),name==='refresh'?45000:20000);
   });
   async function send(){
    const response=await request('/api/controls/'+name,{method:'POST',headers:{
     Authorization:'Bearer '+token,'Content-Type':'application/json'
    },body:JSON.stringify(input),credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'same-origin',signal:controller.signal});
    if(controller.signal.aborted)return {error:'cancelled'};
    if(response.status===401){actions.delete(entry);unpair('unpaired');return {error:'unpaired'}}
    if(response.status===403){control=false;stopActions('readonly');emit();return {error:'readonly'}}
    if(response.status===429)return {error:'busy'};
    const answer=await response.json();
    if(!response.ok)return {error:answer?.error||'unavailable'};
    return answer;
   }
   try{return await Promise.race([send(),cancelAction])}
   catch{return {error:'unavailable'}}
   finally{actions.delete(entry);clearTimer(deadline)}
  }
  function cancel(){clearTimer(timer);timer=null;if(flight){const old=flight;flight=null;clearTimer(old.deadline);old.controller.abort();old.reject(Error('Cancelled'));}}
  function schedule(delay){clearTimer(timer);timer=null;if(!disposed&&visible&&!terminal())timer=setTimer(()=>{timer=null;const force=forceNext;forceNext=false;connect(force);},delay);}
  function tick(){if(disposed||removal||!visible||terminal())return;const at=now(),transportExpired=at-lastContact>45000,displayExpired=!!saved&&at-lastDisplayAt>MAX_DISPLAY_AGE;if(phase==='connected'&&transportExpired){phase='reconnecting';emit();}if(at-lastResyncAt>=RESYNC_GAP&&((displayExpired&&phase==='connected')||(transportExpired&&flight&&at-flight.startedAt>=timeout)||(!!saved&&!flight&&!timer))){lastResyncAt=at;connect(true);}}
  function finishPair(){pendingPair=false;remember();bootstrap='';try{onPaired();}catch{}}
  function connect(force=false){
   if(disposed||removal||!visible||terminal())return Promise.resolve(view());if(flight&&!force)return flight.promise;cancel();
   if(phase!=='connected'||view().offline){phase=saved?'reconnecting':'connecting';emit();}
   const current={startedAt:now(),controller:new AbortController(),deadline:null,reject:null,promise:null};flight=current;
   const deadline=new Promise((resolve,reject)=>{current.reject=reject;current.deadline=setTimer(()=>{current.controller.abort();reject(Error('PC did not respond'));},timeout);});
   async function fetchDisplay(){return request('/api/display'+(!force&&revision!==null?'?after='+revision:''),{headers:{Authorization:'Bearer '+token},cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'same-origin',signal:current.controller.signal});}
   const operation=Promise.resolve().then(async()=>{
    if(flight!==current||!visible)throw Error('Cancelled');
    if(!token){token=makeToken();pendingPair=true;remember();}
    let response=await fetchDisplay();if(flight!==current)throw Error('Cancelled');
    if(response.status===401&&validQR(bootstrap)){
     const paired=await request('/api/pair',{method:'POST',headers:{Authorization:'Bearer '+bootstrap,'Content-Type':'application/json'},body:JSON.stringify({label,token}),cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'same-origin',signal:current.controller.signal});
     if(flight!==current)throw Error('Cancelled');if(paired.status===409){throw Object.assign(Error('Device list full'),{full:true,revoked:true})}if(paired.status===401){const e=Error('Pairing QR expired or used');e.revoked=true;throw e;}if(!paired.ok)throw Error('Pairing unavailable');const record=await paired.json();if(flight!==current)throw Error('Cancelled');if(record.token!==token)throw Error('Invalid pairing response');id=record.id;finishPair();response=await fetchDisplay();
    }
    if(response.status===401){const e=Error('Device forgotten or not paired');e.revoked=true;throw e;}
    if(!response.ok)throw Error('PC unavailable');const data=await response.json();
    if(data.protocol!==2||!Number.isInteger(data.revision)||!data.heartbeat&&!validDisplay(data))throw Error('Invalid usage display');
    const serverTime=Number(response.headers?.get?.('X-Pacer-Time'));
    current.build=response.headers?.get?.('X-Pacer-Build');
    current.control=response.headers?.get?.('X-Pacer-Control')==='edit';
    current.device=response.headers?.get?.('X-Pacer-Device');
    if(flight===current&&Number.isSafeInteger(serverTime)&&serverTime>0)clockOffset=serverTime-now();
    return data;
   });
   current.promise=Promise.race([operation,deadline]).then(data=>{
    if(flight!==current)return view();if(pendingPair||bootstrap)finishPair();
    build=/^[a-f0-9]{16}$/.test(current.build)?current.build:null;
    control=current.control;device=/^[A-F0-9]{8}$/.test(current.device)?current.device:null;
    if(!control)stopActions('readonly');
    if(data.heartbeat&&(!saved||data.streamId&&saved.streamId&&data.streamId!==saved.streamId)){revision=null;forceNext=true;}else revision=data.revision;if(!data.heartbeat){const changed=!saved||saved.revision!==data.revision||saved.generatedAt!==data.generatedAt||saved.streamId!==data.streamId;if(changed){saved=data;lastDisplayAt=now();try{cacheStorage?.setItem(CACHE,JSON.stringify({token,saved,lastContact:now(),lastDisplayAt}));}catch{}}}
    lastContact=now();failures=0;phase='connected';emit();return view();
   }).catch(error=>{
    if(flight!==current)return view();if(error.revoked)unpair(error.full?'full':'unpaired');else{failures++;phase='unreachable';emit()}return view();
   }).finally(()=>{clearTimer(current.deadline);if(flight===current){flight=null;schedule(phase==='connected'?200:[1000,3000,10000,30000][Math.min(failures-1,3)]||30000);}});return current.promise;
  }
  function pause(){visible=false;lastResume=-Infinity;cancel();stopActions('offline');if(!terminal()){phase='paused';emit();}}
  function resume(){visible=true;if(terminal()){emit();return Promise.resolve(view());}if(flight&&now()-lastResume<250)return flight.promise;lastResume=now();return connect(true);}
  function forget(){
   if(removal)return removal;
   if(!token)return Promise.resolve(true);
   cancel();
   stopActions('cancelled');removal=removeDevice().finally(()=>{removal=null;});
   return removal;
  }
  async function removeDevice(){const controller=new AbortController();let deadline;try{const response=await Promise.race([request('/api/forget',{method:'POST',headers:{Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'same-origin',signal:controller.signal}),new Promise((resolve,reject)=>{deadline=setTimer(()=>{controller.abort();reject(Error('Revocation timed out'));},5000);})]);if(!response.ok&&response.status!==401)throw Error('Revocation failed');unpair('forgotten');return true;}catch{phase='unreachable';emit();schedule(30000);return false;}finally{clearTimer(deadline);}}
  emit();return {connect,resume,pause,tick,forget,view,
   getSettings:()=>action('settings'),save:(settings,revision)=>action('save',{settings,revision}),
   windowControl:change=>action('window',change),refresh:()=>action('refresh'),check:(name,connect)=>action('check',{name,connect}),
   dispose:()=>{disposed=true;cancel();clearAccess();}
  };
 }
 return {create,KEY,CACHE,validDisplay,MAX_DISPLAY_AGE,RESYNC_GAP};
});

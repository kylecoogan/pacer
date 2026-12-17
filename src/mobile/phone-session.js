(function(root,factory){'use strict';if(typeof module==='object'&&module.exports)module.exports=factory();else root.PacerPhoneSession=factory();})(typeof globalThis==='object'?globalThis:this,function(){
 'use strict';
 const KEY='pacer.phone.session.v1',HOUR=3600000,validToken=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{22}$/.test(value),validDisplay=data=>Array.isArray(data?.providers)&&data.providers.length>0&&data.providers.length<=3&&new Set(data.providers.map(p=>p?.name)).size===data.providers.length&&data.providers.every(p=>['Codex','Claude','Gemini'].includes(p?.name)&&typeof p.manualResets?.text==='string'&&Array.isArray(p.constraints)&&(!p.chart?.available||['points','segments','ideal'].every(k=>Array.isArray(p.chart[k]))));
 function create({fragment='',storage=null,fetch:request=globalThis.fetch,now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,onChange=()=>{},onStored=()=>{},visible=true,timeout=5000}={}){
  let token=fragment.replace(/^#/,''),saved=null,expires=0,lastContact=0,phase='connecting',flight=null,timer=null,failures=0,sequence=0,lastResume=-Infinity;
  const remove=()=>{try{storage?.removeItem(KEY);}catch{}};
  const cache=()=>{if(!storage||!token||!saved||expires<=now())return false;try{storage.setItem(KEY,JSON.stringify({token,expiresAt:expires,saved,lastContact}));return true;}catch{return false;}};
  try{
   const raw=storage?.getItem(KEY);if(raw){const record=JSON.parse(raw);
    if(!validToken(record.token)||!Number.isFinite(record.expiresAt)||record.expiresAt>now()+HOUR||!validDisplay(record.saved)){remove();}
    else if(record.expiresAt<=now()){if(!token){saved=record.saved;phase='expired';}remove();}
    else if(!token||token===record.token){token=record.token;saved=record.saved;expires=record.expiresAt;lastContact=Number.isFinite(record.lastContact)?record.lastContact:0;phase='reconnecting';}
    else remove();
   }
  }catch{remove();}
  const terminal=()=>['ended','expired','invalid'].includes(phase);
  const view=()=>({phase,saved,expiresAt:expires?new Date(expires).toISOString():null,lastContact,offline:phase!=='connected'||now()-lastContact>15000,visible});
  const emit=()=>onChange(view());
  function cancel(){clearTimer(timer);timer=null;if(flight){const old=flight;flight=null;clearTimer(old.deadline);old.controller.abort();old.reject(Error('Request cancelled'));}}
  function end(reason){cancel();phase=reason;token=null;remove();emit();}
  function tick(){if(!terminal()&&expires&&now()>=expires){end('expired');return;}if(phase==='connected'&&now()-lastContact>15000){phase='reconnecting';emit();}else if(saved)emit();}
  function schedule(delay){clearTimer(timer);timer=null;if(visible&&!terminal())timer=setTimer(()=>{timer=null;connect();},delay);}
  function connect(force=false){
   if(!visible||terminal())return Promise.resolve(view());
   if(expires&&now()>=expires){end('expired');return Promise.resolve(view());}
   if(!validToken(token)){end('invalid');return Promise.resolve(view());}
   if(flight&&!force)return flight.promise;
   cancel();if(phase!=='connected'||now()-lastContact>15000||force){phase=saved?'reconnecting':'connecting';emit();}
   const current={id:++sequence,controller:new AbortController(),deadline:null,reject:null,promise:null};flight=current;
   const deadline=new Promise((resolve,reject)=>{current.reject=reject;current.deadline=setTimer(()=>{current.controller.abort();reject(Error('Request timed out'));},timeout);});
   const requestToken=token,operation=Promise.resolve().then(()=>{if(flight!==current||!visible)throw Error('Request cancelled');return request('/api/display',{headers:{Authorization:'Bearer '+requestToken},cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:current.controller.signal});}).then(async response=>{
    if([401,403,410].includes(response.status)){const e=Error('Session ended');e.ended=true;throw e;}if(!response.ok)throw Error('Display temporarily unavailable');return response.json();
   });
   current.promise=Promise.race([operation,deadline]).then(data=>{
    if(flight!==current)return view();const nextExpiry=Date.parse(data?.expiresAt);
    if(!Number.isFinite(nextExpiry)||!validDisplay(data))throw Error('Invalid usage display');
    if(nextExpiry<=now()){end('expired');return view();}
    expires=expires?Math.min(expires,nextExpiry):Math.min(nextExpiry,now()+HOUR);saved=data;lastContact=now();failures=0;phase='connected';
    if(cache()){try{onStored();}catch{}}emit();return view();
   }).catch(error=>{
    if(flight!==current)return view();if(error.ended){end(expires&&now()>=expires?'expired':'ended');return view();}
    failures++;phase='unreachable';emit();return view();
   }).finally(()=>{clearTimer(current.deadline);if(flight===current){flight=null;schedule(phase==='connected'?10000:[1000,3000,10000][Math.min(failures-1,2)]||10000);}});
   return current.promise;
  }
  function pause(){visible=false;lastResume=-Infinity;cancel();if(!terminal()){phase='paused';emit();}}
  function resume(){visible=true;if(terminal()){tick();emit();return Promise.resolve(view());}const time=now();if(flight&&time-lastResume<250)return flight.promise;lastResume=time;return connect(true);}
  if(phase!=='expired'&&!validToken(token))phase='invalid';emit();
  return {connect,pause,resume,tick,view,dispose:cancel};
 }
 return {create,KEY,HOUR};
});

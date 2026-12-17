(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PacerMobileHealth=factory();})(typeof globalThis==='object'?globalThis:this,function(){
 'use strict';
 function describe(state,now=Date.now()){
  const messages={connecting:'Connecting to PC.',paused:'Paused · resumes on return',reconnecting:'Reconnecting · last readings saved',unreachable:'Reconnecting · PC unavailable',unpaired:'Scan a new pairing QR on the PC.',forgotten:'Device forgotten · access revoked.'};
  if(state.phase!=='connected')return {text:messages[state.phase]||'Connecting to PC.',attention:true,transportConnected:false,live:false};
  if(!state.saved)return {text:'PC connected · waiting for usage readings',attention:true,transportConnected:true,live:false};
  if(state.dataStale)return {text:'PC connected · updates delayed; showing saved readings',attention:true,transportConnected:true,live:false};
  const providers=state.saved.providers||[],current=p=>p.available===true&&!p.historical&&Number.isFinite(Date.parse(p.observedAt))&&now-Date.parse(p.observedAt)>=0&&now-Date.parse(p.observedAt)<=15*60000&&(!p.week?.resetAt||now<Date.parse(p.week.resetAt)),bad=providers.filter(p=>!current(p));
  if(!bad.length&&providers.length)return {text:'PC connected · source readings current',attention:false,transportConnected:true,live:true};
  const names=bad.map(p=>p.name).join(' / '),stale=bad.some(p=>p.status==='stale'||p.observedAt&&now-Date.parse(p.observedAt)>15*60000);
  return {text:'PC connected · '+(bad.length===providers.length?(stale?'source readings stale':'usage sources unavailable'):names+' unavailable'),attention:true,transportConnected:true,live:false};
 }
 return {describe};
});

(function(root,factory){if(typeof module==='object')module.exports=factory();else root.manualResets=factory();})(typeof window==='object'?window:globalThis,function(){
 'use strict';
 const FRESH_MS=15*60000;
 const date=v=>typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
 const reasons={Codex:'This reading has no manual-reset count. The documented Codex field is account/rateLimits/read rateLimitResetCredits.availableCount.',Claude:'The existing Claude meter reports usage and reset times, but no manual-reset count. a manual reset count for this account has not been verified.'};
 // Pass through the exact documented field from the existing authorized collector.
 // Dates, monetary credits, notification preferences, plans and detail-row lengths are not counts.
 function fromSource(provider,raw){
  const source=provider==='Codex'?'Official Codex account/rateLimits/read via existing CodexPace':provider==='Claude'?'ClaudePacer GET /api/status on 4318':null;
  const at=raw?.snapshot?.observedAt,count=raw?.snapshot?.result?.rateLimitResetCredits?.availableCount;
  if(provider==='Codex'&&raw?.automatic===true&&!raw.paused&&!raw.error&&!raw.allowanceError&&date(at)&&raw.lastSuccess===at&&Number.isSafeInteger(count)&&count>=0){
   const rows=raw.snapshot.result.rateLimitResetCredits.credits;
   const credits=Array.isArray(rows)?rows.filter(c=>c?.status==='available').slice(0,count).map(({title,description,resetType,expiresAt})=>({title,description,resetType,expiresAt})):[];
   return {provider,status:'available',remaining:count,credits,verified:true,observedAt:at,source,reason:'Banked manual resets reported by the official Codex interface. Local receipt: '+at+'. Provider fetch time is not reported.'};
  }
  return {provider,status:'unavailable',remaining:null,verified:false,observedAt:null,source,reason:reasons[provider]||'No verified manual-reset count source is available.',sourceReachable:!!raw};
 }
 function current(reading,now=Date.now()){
  const r={...(reading||{}),remaining:null,status:reading?.status||'unavailable',reason:reading?.reason||'No verified manual-reset count has been reported.'};
  if(r.status==='available'){
   if(reading.verified!==true||!Number.isSafeInteger(reading.remaining)||reading.remaining<0||typeof reading.source!=='string'||!reading.source.trim()||!date(reading.observedAt)||!Number.isFinite(now)){
    r.status='unknown';r.reason='A nonnegative whole count, its source and a verified observation time are required.';
   }else{const age=now-Date.parse(reading.observedAt);if(age<0){r.status='unknown';r.reason='The manual-reset observation time is in the future.';}else if(age>FRESH_MS){r.status='stale';r.reason='The last verified manual-reset count is older than 15 minutes.';}else{r.remaining=reading.remaining;r.reason=reading.reason||'Verified count observed '+reading.observedAt+'.';}}
  }else if(!['unavailable','unknown','unsupported','stale'].includes(r.status)){r.status='unknown';r.reason='The manual-reset reading is unconfirmed.';}
  if(r.status==='available'&&r.credits?.some(c=>Number.isSafeInteger(c.expiresAt)&&now>=c.expiresAt*1000)){
   r.status='stale';r.remaining=null;r.reason='A reported reset has expired. Refresh to confirm the available count.';
  }
  if(r.status!=='available'||!r.credits)r.credits=[];
  r.text=r.status==='available'?String(r.remaining):({unavailable:'Not reported',unknown:'Unknown',unsupported:'Unsupported',stale:'Stale'})[r.status];
  r.compact=r.status==='available'?r.text:r.status==='unsupported'?'-':'?';
  r.aria='Manual weekly resets left: '+r.text+'. '+r.reason;
  return r;
 }
 return {fromSource,current,FRESH_MS};
});

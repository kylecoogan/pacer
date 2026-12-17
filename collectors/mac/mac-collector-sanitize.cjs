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
 // Never count detail rows or retain opaque credit IDs.
 if(Object.hasOwn(result,'rateLimitResetCredits')){
  const count=result.rateLimitResetCredits?.availableCount;
  cleanResult.rateLimitResetCredits=Number.isSafeInteger(count)&&count>=0?{availableCount:count}:null;
  const rows=result.rateLimitResetCredits?.credits;
  if(cleanResult.rateLimitResetCredits&&Array.isArray(rows)){
   cleanResult.rateLimitResetCredits.credits=rows.filter(row=>row?.status==='available').slice(0,count).map(row=>({
    status:'available',
    resetType:row.resetType==='codexRateLimits'?'codexRateLimits':'unknown',
    title:typeof row.title==='string'?row.title.slice(0,100):null,
    description:typeof row.description==='string'?row.description.slice(0,350):null,
    expiresAt:row.expiresAt===null?null:Number.isSafeInteger(row.expiresAt)&&row.expiresAt>0&&row.expiresAt<=8640000000000?row.expiresAt:undefined
   }));
  }
 }
 return cleanResult;
}
module.exports=sanitizeResult;

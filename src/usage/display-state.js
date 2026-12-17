(function(root){
 'use strict';
 function current(model,now=Date.now()){
  if(!model.resetAt)return model;
  const reset=Date.parse(model.resetAt),age=now-Date.parse(model.observedAt);
  const status=now>=reset?'reset':age>15*60000?'stale':null;
  if(!status){let current=model;if(model.dailyPeriodEnd&&now>=Date.parse(model.dailyPeriodEnd))current={...current,daily:null,usedToday:null,allocation:null,status:'unknown',tooltip:'The daily budget period ended. Waiting for the new morning baseline.'};if(model.sessionResetAt&&now>=Date.parse(model.sessionResetAt))current={...current,sessionRemaining:null,sessionResetAt:null};return current;}
  const reason=status==='reset'?'The recorded weekly window ended. Waiting for the existing collector.':'Last successful quota reading is older than 15 minutes.';
  return {...model,daily:null,usedToday:null,allocation:null,dailyPeriodEnd:null,weeklyRemaining:null,resetAt:null,sessionRemaining:null,sessionResetAt:null,status,tooltip:reason};
 }
 if(typeof module==='object')module.exports={current};else root.stripDisplay={current};
})(typeof window==='object'?window:globalThis);

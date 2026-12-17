(function(root){
 const clear=(w,status,reason)=>({...w,status,numeric:false,reason,used:null,remaining:null,fixed:null,adaptive:{status,reason},budget:{...w.budget,status,reason,today:null,usedToday:null,allocation:null,hourly:null,todayHours:null,overspent:null}});
 function current(provider,now=Date.now()){
  return {...provider,windows:provider.windows.map(w=>{
   if(!w.numeric)return w;
   const age=now-Date.parse(w.observedAt);
   if(now>=Date.parse(w.resetAt))return clear(w,'reset','The quota window ended. Waiting for a fresh source observation.');
   if(age>15*60000||age<0)return clear(w,age<0?'unavailable':'stale',age<0?'Source time is in the future.':'The last successful observation is older than 15 minutes.');
   if(w.budget.periodEnd&&now>=Date.parse(w.budget.periodEnd))return {...w,budget:{...w.budget,status:'unknown',reason:'The budget day ended. Waiting for a new morning baseline.',today:null,usedToday:null,allocation:null,hourly:null,todayHours:null,overspent:null}};
   return w;
  })};
 }
 if(typeof module==='object')module.exports={current};else root.dashboardState={current};
})(typeof window==='object'?window:globalThis);

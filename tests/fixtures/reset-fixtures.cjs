const P=require('../../build/app/pace/pacing.js'),Budget=require('../../build/app/pace/budget-display.js');
const reset=Date.parse('2026-09-14T14:00:00Z'),week=7*86400000,iso=t=>new Date(t).toISOString();
const schedule={timezone:'UTC',startHour:8,endHour:22,weekdayWeights:[1,1,1,1,1,1,1]};
function raw(name,at,end,used){
 const codex=name==='Codex',row={limitId:name.toLowerCase(),slot:codex?'primary':'seven_day',startAt:iso(end-week),resetAt:iso(end),observedAt:iso(at),usedPercent:used,source:{Codex:'official app-server automatic',Claude:'Official Claude Code /usage UI',Gemini:'Google Antigravity CLI usage'}[name]};
 const pace=P.analyze([row],at),budget=Budget.display(pace,{history:[row]});
 if(codex)return {pace:[{...pace,budget}],lastSuccess:iso(at),observations:[row]};
 return {source:{lastReceivedAt:iso(at)},access:{numeric:true},observations:[row],windows:[{slot:'seven_day',numeric:true,remaining:100-used,resetAt:iso(end),pace,budget}]};
}
// A complete provider response with a Fable refund and a fixed weekly deadline.
function refilledClaude(now){
 const {Store}=require('../../build/app/providers/provider-readings.cjs');
 const {History}=require('../../build/app/usage/weekly-history-store.cjs');
 const store=new Store({history:new History(),weekdayWeights:true,schedule:{...schedule,startHour:0,endHour:24}});
 const deadline=now+2*86400000;
 let pair;
 for(const [offset,used,fable] of [[10,70,80],[5,30,0],[0,31,2]]){
  const at=now-offset*60000,input=raw('Claude',at,deadline,used),limit=raw('Claude',at,deadline,fable).windows[0];
  limit.slot=limit.pace.latest.slot='seven_day_fable';
  limit.budget=null;
  input.windows.push(limit);
  pair=store.update('Claude',input,at);
 }
 return pair.dashboard;
}
module.exports={raw,reset,week,schedule,refilledClaude};

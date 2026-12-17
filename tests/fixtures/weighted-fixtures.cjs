'use strict';
const P=require('../../build/app/pace/pacing.js'),B=require('../../build/app/pace/budget-display.js'),D=require('../../build/app/usage/dashboard-model.cjs'),Plan=require('../../build/app/pace/weekday-plan.cjs'),W=require('../../build/app/pace/weekday-weights.js');
const iso=t=>new Date(t).toISOString(),H=3600000,prefs={timezone:'America/Los_Angeles',startHour:8,endHour:24};
function fixture(name,variant,now){
 const start=now-(name==='Codex'?4:5)*24*H,reset=start+7*24*H,morning=W.period(now,prefs).start,base=variant==='weighted-negative'?80:name==='Codex'?30:50,used=base+(variant==='weighted-negative'?15:6);
 const make=(at,value,slot=name==='Codex'?'primary':'seven_day',a=start,b=reset)=>({limitId:name==='Codex'?'codex':'claude-shared',slot,startAt:iso(a),resetAt:iso(b),observedAt:iso(at),usedPercent:value,startInferred:true,source:name==='Codex'?'official app-server automatic':'Official Claude Code /usage UI'});
 const rows=[make(morning,base),make(now-60000,used)],p=P.analyze(rows,now,prefs);p.budget=B.display(p,{history:rows,allocations:B.recordAllocations(rows,prefs)});
 let raw;if(name==='Codex'){raw={settings:prefs,lastSuccess:iso(now-60000),pace:[p],observations:rows};if(variant==='weighted-future')raw.observations.push(make(now+H,used+2));}
 else{const session=P.analyze([make(now-60000,30,'five_hour',now-3*H,now+2*H)],now,prefs),fable=P.analyze([make(now-60000,0,'seven_day_fable')],now,prefs);raw={settings:prefs,source:{lastReceivedAt:iso(now-60000)},access:{numeric:true},observations:rows,windows:[{slot:'seven_day',numeric:true,remaining:p.remaining,resetAt:p.latest.resetAt,budget:p.budget,pace:p},{slot:'five_hour',numeric:true,remaining:session.remaining,resetAt:session.latest.resetAt,pace:session},{slot:'seven_day_fable',numeric:true,remaining:fable.remaining,resetAt:fable.latest.resetAt,pace:fable}]};}
 return D.build(name,Plan.project(name,raw,now),now);
}
module.exports={fixture};

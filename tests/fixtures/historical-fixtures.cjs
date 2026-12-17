'use strict';
const P=require('../../build/app/pace/pacing.js'),B=require('../../build/app/pace/budget-display.js'),D=require('../../build/app/usage/dashboard-model.cjs'),Plan=require('../../build/app/pace/weekday-plan.cjs'),A=require('../../build/app/usage/allowance-history.cjs'),S=require('../../build/app/pace/weekly-series.js');
const H=3600000,DAY=24*H,prefs={timezone:'America/Los_Angeles',startHour:8,endHour:24},iso=t=>new Date(t).toISOString(),T=Date.parse;
function fixture(name,variant='history-complete',now=T('2026-10-16T22:00:00Z')){
 const start=T(name==='Codex'?'2026-10-12T15:00:00Z':'2026-10-10T15:00:00Z')+(variant==='history-reset-edge'?2*H:0),reset=start+7*DAY,source=name==='Codex'?'official app-server automatic':'Official Claude Code /usage UI';
 const make=(at,used,slot=name==='Codex'?'primary':'seven_day',a=start,b=reset)=>({limitId:name==='Codex'?'codex':'claude-shared',slot,startAt:iso(a),resetAt:iso(b),observedAt:iso(at),usedPercent:used,startInferred:true,source});
 const values=variant==='history-zero'?[0,0,0,0,0,0,0]:variant==='history-overage'?[0,36,72,92,100,104,109]:[0,22,46,56,60,64,66];
 let rows=[];for(let day=0;start+day*DAY<now;day++)rows.push(make(start+day*DAY,values[day]??70));
 const dayIndex=Math.floor((now-start)/DAY),lastBase=values[dayIndex]??70;rows.push(make(now-60000,lastBase+(variant==='history-zero'?0:variant==='history-overage'?5:3)));
 if(variant==='history-partial'){
  rows=rows.map((r,i)=>i>0&&i<rows.length-1?make(Date.parse(r.observedAt)+3*H,r.usedPercent):r);
  rows.splice(1,0,make(start+15*H,18));rows.splice(3,0,make(start+DAY+15*H,40));rows.sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt));
 }
 const allocations=B.recordAllocations(rows,prefs),p=P.analyze(rows,now,prefs);p.budget=B.display(p,{history:rows,allocations});
 let raw;if(name==='Codex')raw={settings:prefs,lastSuccess:rows.at(-1).observedAt,pace:[p],observations:rows,dailyAllowances:variant==='history-missing-baselines'?[]:allocations};
 else{
  const session=P.analyze([make(now-60000,30,'five_hour',now-3*H,now+2*H)],now,prefs),fable=P.analyze([make(now-60000,0,'seven_day_fable')],now,prefs);
  raw={settings:prefs,source:{lastReceivedAt:rows.at(-1).observedAt},access:{numeric:true},observations:rows,windows:[{slot:'seven_day',numeric:true,remaining:p.remaining,resetAt:p.latest.resetAt,budget:p.budget,pace:p},{slot:'five_hour',numeric:true,remaining:session.remaining,resetAt:session.latest.resetAt,pace:session},{slot:'seven_day_fable',numeric:true,remaining:fable.remaining,resetAt:fable.latest.resetAt,pace:fable}],dailyAllowances:variant==='history-missing-baselines'?[]:allocations};
 }
 const projected=Plan.project(name,raw,now),dashboard=D.build(name,projected,now),store=new A.Allowances();store.ingest(name,[...raw.dailyAllowances,...(p.budget?.record?[p.budget.record]:[])],now);
 const w=dashboard.windows.find(w=>S.weekly(name,w));w.weeklyAllowances=store.forCycle(name,w.weeklyCycle);
 return {dashboard,raw,allocations,rows,projected,start,reset,now,store};
}
module.exports={fixture,prefs,H,DAY,T};

'use strict';
const S=require('../../build/app/pace/weekly-series.js'),now=Date.parse('2026-10-14T19:00:00Z'),iso=t=>new Date(t).toISOString();
function fixture(name,variant,fixtureNow=now){
 const now=fixtureNow,start=now-(name==='Codex'?4:5)*86400000,end=start+7*86400000,mid=S.dayWindow(now).start,prefs={timezone:'America/Los_Angeles',startHour:variant==='configured-start'?10:8,endHour:24};
 const w={key:name+'-week',limitId:name==='Codex'?'codex':'claude',slot:name==='Codex'?'primary':'seven_day',status:'ready',numeric:true,observedAt:iso(now-60000),startAt:iso(start),resetAt:iso(end),remaining:40,used:60,budget:{status:'budget',today:8,usedToday:4,allocation:12,hourly:1,todayHours:8,periodEnd:iso(now+8*3600000),basis:'Morning observation'},fixed:{remainingHours:64,preferences:prefs,gap:3},adaptive:{status:'pace',measurement:{rate:.5,hours:8,change:4,uncertaintyPerHour:.02}}};
 const make=(at,used,changes={})=>({limitId:w.limitId,slot:w.slot,startAt:w.startAt,resetAt:w.resetAt,observedAt:iso(at),usedPercent:used,startInferred:true,source:name==='Codex'?'official app-server automatic':'Official Claude Code /usage UI',...changes});
 let rows=[make(mid-600000,45),make(mid+600000,46),make(now-600000,59),make(now-60000,60)];
 if(variant==='partial-history')rows=[make(now-60000,60)];
 if(variant==='no-today')rows=[make(mid-60000,60)];
 if(variant==='conflicts')rows=[make(now-600000,59),make(now-60000,60),make(now-60000,61)];
 if(variant==='decreases')rows=[make(mid-60000,60),make(mid+60000,2),make(now-60000,3)];
 if(variant==='over-limit')rows=[make(now-600000,109),make(now-60000,115)];
 if(variant==='near-reset'){w.resetAt=iso(now+30*60000);w.startAt=iso(now-7*86400000+30*60000);rows=[make(now-600000,90),make(now-60000,91)];w.fixed.remainingHours=.5;w.adaptive.measurement.rate=80;}
 w.weeklySamples=rows;w.weeklyCycle=S.cycle(name,rows.at(-1),variant==='unknown-plan'?null:prefs);
 const p={name,status:'connected',windows:[w],manualResets:{status:'available',remaining:3,verified:true,source:'QA fixture',observedAt:w.observedAt}};
 if(name==='Claude')for(const [slot,left]of [['five_hour',80],['seven_day_fable',30]])p.windows.push({...w,key:slot,slot,remaining:variant==='limits'?0:left,resetAt:slot==='five_hour'?iso(now+3*3600000):w.resetAt});
 if(variant==='negative'){w.budget.today=-12;w.budget.usedToday=24;}
 if(variant==='stale')w.observedAt=iso(now-16*60000);
 if(variant==='missing-history'){delete w.weeklyCycle;delete w.weeklySamples;}
 if(variant==='offline'){w.numeric=false;w.status='offline';}
 if(variant==='sign-in'){w.numeric=false;w.status='error';p.collection={state:'error',actionRequired:'sign-in'};}
 return p;
}

module.exports={fixture};

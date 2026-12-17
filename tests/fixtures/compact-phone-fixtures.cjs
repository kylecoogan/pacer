'use strict';
const Series=require('../../build/app/pace/weekly-series.js');
function fixture(name,variant='ready',now=Date.now()){
 const observed=now-60000,end=now+(name==='Codex'?3:2)*86400000,start=end-7*86400000,source=name==='Codex'?'official app-server automatic':'Official Claude Code /usage UI';
 const window={limitId:name==='Codex'?'codex':'claude',slot:name==='Codex'?'primary':'seven_day',status:'ready',numeric:true,observedAt:new Date(observed).toISOString(),startAt:new Date(start).toISOString(),resetAt:new Date(end).toISOString(),remaining:40,used:60,budget:{status:'budget',today:8,usedToday:4,allocation:12,hourly:1,todayHours:8,periodEnd:new Date(now+8*3600000).toISOString(),basis:'Morning observation'},fixed:{remainingHours:64,preferences:{startHour:8,endHour:24,timezone:'America/Los_Angeles'},gap:3},adaptive:{status:'pace',measurement:{rate:.5,hours:8,change:4,uncertaintyPerHour:.02}}};
 const rows=[observed-3*3600000,observed-900000,observed].map((at,i)=>({limitId:window.limitId,slot:window.slot,startAt:window.startAt,resetAt:window.resetAt,observedAt:new Date(at).toISOString(),usedPercent:56+i*2,source,startInferred:true}));
 window.weeklyCycle=Series.cycle(name,rows.at(-1),window.fixed.preferences);window.weeklySamples=rows;
 const p={name,status:'connected',observedAt:window.observedAt,collection:{state:'connected',sourceObservedAt:window.observedAt},windows:[window],manualResets:{status:'available',verified:true,remaining:name==='Codex'?2:0,observedAt:window.observedAt,source:'Verified test fixture only'}};
 if(name==='Claude')for(const [slot,remaining]of [['five_hour',80],['seven_day_fable',30]])p.windows.push({...window,slot,remaining,resetAt:new Date(now+(slot==='five_hour'?3*3600000:4*86400000)).toISOString(),budget:{status:'unknown'},weeklyCycle:null,weeklySamples:[]});
 if(variant==='large-negative'){window.budget={...window.budget,today:-123.45,usedToday:135.45,allocation:12};window.adaptive.measurement.rate=4.6;}
 if(variant==='limits'&&name==='Claude')for(const w of p.windows.slice(1))w.remaining=0;
 if(variant==='uncertain'){window.adaptive.measurement.rate=.6;window.adaptive.measurement.uncertaintyPerHour=.5;}
 if(variant==='missing-baseline')window.budget={status:'unknown'};
 if(variant==='unknown-resets')p.manualResets={status:'unavailable'};
 if(variant==='conflicts'){window.weeklySamples.push({...rows.at(-1),usedPercent:61});}
 if(variant==='over-limit'){window.remaining=0;window.used=115;window.weeklySamples=rows.map((r,i)=>({...r,usedPercent:110+i*2.5}));window.weeklyCycle=Series.cycle(name,window.weeklySamples.at(-1),window.fixed.preferences);}
 if(['stale','offline','expired'].includes(variant)){for(const w of p.windows){w.lastKnown=JSON.parse(JSON.stringify(w));w.numeric=false;w.status=variant==='expired'?'reset':variant;}p.status=variant==='expired'?'reset':variant;p.collection.state=variant==='offline'?'offline':'connected';if(variant==='stale')p.collection.sourceObservedAt=new Date(now-20*60000).toISOString();}
 if(variant==='unavailable'){p.windows=[];p.observedAt=null;p.collection.sourceObservedAt=null;p.status='offline';}
 return p;
}
module.exports={fixture};

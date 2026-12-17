'use strict';
// Use the existing schedule representation so a reset, a chart, and the
// agent recommendation cannot disagree on which hours count.
const every=[1,1,1,1,1,1,1],weekdays=[0,1,1,1,1,1,0];
// Waking hours must differ from customStart. People already have 8 AM to
// midnight saved as their own schedule, and it has to keep opening as Custom.
const patterns={
 smooth:{startHour:0,endHour:24,weekdayWeights:every},
 waking:{startHour:7,endHour:23,weekdayWeights:every},
 workdays:{startHour:0,endHour:24,weekdayWeights:weekdays},
 workhours:{startHour:9,endHour:17,weekdayWeights:weekdays}
};
const customStart={startHour:8,endHour:24,weekdayWeights:every};
const labels={smooth:'Even all week',waking:'Waking hours',workdays:'Weekdays only',workhours:'Weekday work hours',custom:'Custom schedule'};
const timed=s=>s.startHour!==0||s.endHour!==24;
const build=(pattern,timezone)=>({...pattern,timezone,weekdayWeights:[...pattern.weekdayWeights]});
function mode(s){
 if(s?.weekdayWeights?.length===7){
  for(const [key,p] of Object.entries(patterns)){
   if(p.startHour===s.startHour&&p.endHour===s.endHour&&p.weekdayWeights.every((v,i)=>v===s.weekdayWeights[i]))return key;
  }
 }
 return 'custom';
}
function preset(key,timezone){
 if(!Object.hasOwn(patterns,key))throw Error('Select one of the listed pace guides.');
 return build(patterns[key],timezone);
}
// Null when every hour of the day counts.
function hours(s){
 if(!timed(s))return null;
 const name=h=>h%24?(h%12||12)+(h<12?' AM':' PM'):'midnight';
 const text=name(s.startHour)+' to '+name(s.endHour);
 return text[0].toUpperCase()+text.slice(1);
}
// The editor's draft is {guide,schedule,custom}. `custom` holds the person's
// own schedule while they look at presets. Nothing here saves.
function choose(state,next){
 const {guide,schedule}=state,{timezone}=schedule;
 if(guide===next)return state;
 const custom=guide==='custom'?schedule:state.custom;
 if(next!=='custom')return {guide:next,schedule:preset(next,timezone),custom};
 const start=custom||(timed(schedule)?schedule:customStart);
 return {guide:next,schedule:build(start,timezone),custom};
}
// Edit the hours on screen instead of bringing an earlier custom schedule back.
function customize({schedule}){
 return {guide:'custom',schedule:build(schedule,schedule.timezone),custom:null};
}
module.exports={labels,preset,mode,hours,choose,customize};

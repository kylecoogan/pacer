'use strict';
const fs=require('node:fs');
const {names,preferences}=require('../agents/agent-advice.cjs');
function agentSettings(value,providers){
 const clients=['codex','claude','antigravity','copilot'].filter(k=>Array.isArray(value?.clients)&&value.clients.includes(k));
 return {...preferences(value,providers),clients};
}
function validate(input){
 const {providers,schedule}=input;
 if(!Array.isArray(providers)||!providers.length||new Set(providers).size!==providers.length||providers.some(n=>!names.includes(n)))throw Error('Choose at least one supported provider.');
 const {timezone,startHour,endHour,weekdayWeights}=schedule;
 if(typeof timezone!=='string'||timezone.length>100)throw Error('Select a time zone.');
 new Intl.DateTimeFormat('en',{timeZone:timezone});
 if(!Number.isInteger(startHour)||!Number.isInteger(endHour)||startHour<0||endHour>24||startHour>=endHour)throw Error('Choose a start time earlier than the end time.');
 if(!Array.isArray(weekdayWeights)||weekdayWeights.length!==7||!weekdayWeights.some(v=>v>0)||Array.from(weekdayWeights).some(v=>!Number.isFinite(v)||v<0||v>2))throw Error('Give at least one day a budget. Each day can use up to twice a normal share.');
 return {completed:true,shortcuts:require('./shortcuts.cjs').validate(input.shortcuts,process.platform==='darwin'),agents:agentSettings(input.agents,providers),providers:[...providers],schedule:{timezone,startHour,endHour,weekdayWeights:[...weekdayWeights]}};
}
function defaults(){
 return {completed:false,shortcuts:{peek:'',toggle:''},agents:agentSettings({},names),providers:[],schedule:require('../ui/pace-guide.cjs').preset('smooth',Intl.DateTimeFormat().resolvedOptions().timeZone)};
}
function load(file){
 try{return validate(JSON.parse(fs.readFileSync(file,'utf8')))}catch{return defaults()}
}
function save(file,settings){
 const result=validate(settings);
 fs.writeFileSync(file+'.tmp',JSON.stringify(result,null,2),{mode:0o600});
 fs.renameSync(file+'.tmp',file);
 return result;
}
function classify(name,raw){
 if(!raw)return 'missing';
 if(raw.paused)return 'paused';
 if(raw.reader?.state==='missing-runtime'||/executable not found/i.test(String(raw.error||'')))return 'unavailable';
 if(raw.actionRequired==='sign-in'||raw.reader?.actionRequired==='sign-in'||raw.access?.actionRequired==='sign-in'||/not logged in|sign.in required|unauthorized|login required/i.test(String(raw.error||'')))return 'signin';
 if(name==='Claude'&&(raw.reader?.actionRequired==='setup'||raw.access?.actionRequired==='setup'))return 'setup';
 try{
  const {model}=new (require('../providers/provider-readings.cjs').Store)().update(name,raw);
  const age=Date.now()-Date.parse(model.collection.sourceObservedAt);
  if(model.collection.state==='connected'&&Number.isFinite(model.weeklyRemaining))return age>=0&&age<=900000?'connected':'stale';
 }catch{}
 return 'waiting';
}
function discovery({installed,read}){
 return async(name,connect,selected)=>{
  if(!names.includes(name)||!installed(name))return 'unavailable';
  if(!connect&&!selected)return 'detected';
  return classify(name,await read(name,connect));
 };
}
module.exports={names,defaults,validate,load,save,classify,discovery};

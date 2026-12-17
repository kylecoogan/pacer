#!/usr/bin/env node
'use strict';
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {plan,names,reasons}=require('./agent-advice.cjs');
const usage=`Pacer · Local budget checks

  pacer status [--json]
  pacer plan --provider Codex --workers 3 [--mode interactive|autonomous] [--json]
  pacer plan --provider Claude --model fable --locked
  pacer plan --available Codex,Claude --mode autonomous --workers 2
  pacer agents status
  pacer agents disconnect

--locked keeps the requested provider. --available restricts the choices further.
Worker counts are recommendations for a new batch. Pacer never spawns agents,
consumes a banked reset, or grants permission to use another account.
No live provider requests. Open Pacer Preview to refresh the local report.
Exit codes 0 result, 2 bad arguments, 3 no usable report. Hooks are advisory.`;
const hostNames={codex:'Codex',claude:'Claude',antigravity:'Gemini'};
function parse(args){
 const options={};const flags=new Set();
 const provider=text=>{
  const result=names.find(n=>n.toLowerCase()===text?.trim().toLowerCase());
  if(!result)throw Error('Choose Codex, Claude or Gemini.');
  return result;
 };
 for(let i=0;i<args.length;i++){
  const arg=args[i];
  if(flags.has(arg))throw Error('An option was supplied more than once.');
  flags.add(arg);
  if(['--json','--locked'].includes(arg)){options[arg.slice(2)]=true;continue}
  const text=args[++i];
  if(arg==='--provider')options.provider=provider(text);
  else if(arg==='--available'&&text)options.available=[...new Set(text.split(',').map(provider))];
  else if(arg==='--mode'&&['autonomous','interactive'].includes(text))options.mode=text;
  else if(arg==='--workers'&&/^(?:0|[1-9][0-9]?)$/.test(text)&&Number(text)<=64)options.workers=Number(text);
  else if(arg==='--model'&&text?.toLowerCase()==='fable')options.model='fable';
  else if(arg==='--host'&&Object.hasOwn(hostNames,text))options.host=text;
  else throw Error('Unsupported argument or missing value. Run pacer --help.');
 }
 if(options.model&&options.provider&&options.provider!=='Claude')throw Error('Fable uses Claude.');
 if(options.locked&&!options.provider&&!options.model)throw Error('Choose a provider with --locked.');
 return options;
}
function read(file){
 try{
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.size>32768)return null;
  const value=JSON.parse(fs.readFileSync(file,'utf8'));
  return value?.preferences?.enabled===true?value:null;
 }catch{return null}
}
const pct=n=>n==null?'unknown':n+'%';
const when=iso=>iso?new Date(iso).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit',timeZoneName:'short'}):'unknown';
function summary(p){
 if(p.state==='unknown')return p.name+' · '+reasons[p.reasons[0]]+(p.asOf?' · last reading '+when(p.asOf):'');
 const fields=[p.name+' · '+p.state,pct(p.todayLeft)+' today'+(p.estimated?' (estimate)':''),pct(p.weekLeft)+' week left', 'resets '+when(p.resetAt)];
 if(p.session)fields.push('5h '+pct(p.session.left)+' left, resets '+when(p.session.resetAt));
 if(p.fable)fields.push('Fable '+pct(p.fable.left)+' left, resets '+when(p.fable.resetAt));
 if(p.banked!=null)fields.push(p.banked+' banked resets');
 if(p.aheadBy!=null)fields.push(Number(Math.abs(p.aheadBy).toFixed(2))+' points '+(p.aheadBy>0?'above':'below')+' plan');
 return fields.join(' · ');
}
function context(report,host,now,options={}){
 if(!report?.preferences?.alerts||!Object.hasOwn(hostNames,host))return null;
 const provider=hostNames[host];
 if(options.model&&provider!=='Claude'||options.provider&&options.provider!==provider)return null;
 const result=plan(report,{...options,provider,mode:'interactive'},now);
 if(result.action!=='ask')return null;
 const row=result.providers.find(p=>p.name===provider);
 const message='Pacer · '+summary(row)+'. For interactive work, '+result.message+
  ' For unattended work, check Pacer with --mode autonomous before the next large step or delegation. Respect user choices and provider restrictions. Do not repeat an acknowledged warning unless the situation changes.';
 return host==='antigravity'?{injectSteps:[{systemMessage:{systemMessage:message}}]}:
  {hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:message}};
}
function main(argv){
 const [cmd='status',...args]=argv;
 if(cmd==='help'||cmd==='--help'||cmd==='-h'){console.log(usage);return 0}
 if(cmd==='agents'&&args.length===1&&['status','disconnect'].includes(args[0])){
  return require('./agent-links.cjs').command(args[0]);
 }
 if(!['plan','status','hook'].includes(cmd))throw Error('Run pacer --help to see commands.');
 const options=parse(args),now=Date.now();
 const file=process.env.PACER_STATUS_FILE||path.join(os.homedir(),'.pacer','agent-status.local.json');
 const report=read(file);
 if(cmd==='hook'){
  // A hook may include the entire user prompt. Drain, never parse or retain it.
  if(!process.stdin.isTTY)process.stdin.resume();
  const msg=context(report,options.host,now,options);
  if(msg)console.log(JSON.stringify(msg));
  return 0;
 }
 const answer=plan(report,options,now);
 if(options.json)console.log(JSON.stringify(answer));
 else{
  for(const p of answer.providers)console.log(summary(p));
  if(cmd==='plan'||!answer.asOf)console.log(answer.action.toUpperCase()+' · '+answer.message+
    (answer.workers?' Up to '+answer.workers+' new worker'+(answer.workers===1?'':'s')+'.':'')+
    (answer.recheckAt?' Recheck at '+when(answer.recheckAt)+'.':''));
 }
 return answer.asOf?0:3;
}
if(require.main===module){
 try{process.exitCode=main(process.argv.slice(2))}
 catch(error){
  if(process.argv[2]!=='hook'){console.error(error.message);process.exitCode=2}
 }
}
module.exports={main,context,summary};

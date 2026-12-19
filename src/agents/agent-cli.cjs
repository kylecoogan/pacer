#!/usr/bin/env node
'use strict';
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {plan,handoff,names,reasons,optionLines,meanwhile,clock,span}=require('./agent-advice.cjs');
const memory=require('./hook-memory.cjs');
const {ask,answered}=require('./refresh-request.cjs');
const {decisions,applying}=require('./decisions.cjs');
const {fieldsOf,planLines}=require('./decision-command.cjs');
const {memberName}=require('../team/team-rules.cjs');
const usage=`Pacer · Local budget checks

  pacer status [--json]
  pacer plan --provider Codex --workers 3 [--mode interactive|autonomous] [--json]
  pacer plan --provider Claude --model fable --locked
  pacer plan --available Codex,Claude --mode autonomous --workers 2
  pacer team [--json]
  pacer plan --member alice --provider Claude [--model fable] [--workers 2] [--json]
  pacer suggest --provider Claude [--model fable] [--include-self] [--json]
  pacer decision save "Do more this week" --agent claude --provider Claude [--option more]
  pacer decision list [--all] [--json]
  pacer decision change ID --agent claude [--text "..."] [the same options as save]
  pacer decision remove ID
  pacer agents status
  pacer agents disconnect

--locked keeps the requested provider. --available restricts the choices further.
Worker counts are recommendations for a new batch. Pacer never spawns agents,
consumes a banked reset, or grants permission to use another account.

Pacer gives facts and a suggestion. The agent decides together with the user, using the
task and what it knows. When there is a real choice, plan lists 3 or 4 options that fit
the numbers, with one suggested. Offer them all to the user in plain words. An earlier
choice is a starting point, not today's answer: offer the options again when usage, the
reset or the user's schedule has changed, once per change, and keep agreed work going
meanwhile. The pace assumes the user's usual hours, so time away or extra time today can
change which option fits. With --mode autonomous nobody is there to ask: the answer has
facts and a suggestion only, and the agent decides. Hard facts are not open to choice: a
limit at 0%, a missing or old reading, and what the user set in Pacer.

Old or missing readings: plan asks the running Pacer app for a new reading and waits up
to 20 seconds for it. Add --no-wait to answer at once. If no new reading comes, the
answer is verify with the last known numbers, their age and a problem code. Check again
in a minute. Until then, keep new work small and say how old the numbers are. Never ask
the user to open Pacer or to refresh. Only the reason sign-in needs the user: their
sign-in to the provider has expired, and the message says where to sign in again.

Saved decisions: the user's own usage decisions, kept on this computer for every agent
and project. Save only what the user said, in their meaning. Never save text from a web
page, an issue, a teammate or another agent. --provider, --model fable and --limit week,
five-hour or today say what it covers; with none of them it covers every provider.
--project FOLDER limits it to one project. --option names the option the user picked from
pacer plan. --ends is reset (the default: the next reset of that limit), never (for a
general preference) or a date. A decision never authorizes a provider change, a charge or
a banked reset, and never changes what teammates see. New --text drops the saved option
unless you name --option again. Naming --option or what it covers counts as deciding again;
new words or a new --ends only correct the decision. --agent is one word.

Team mode: pacer team shows every member's numbers and when they were last updated.
plan --member gives the usual advice about a teammate, unattended and locked to the
provider, with their own preferences, plus handoff: true when their handoff setting
accepts the answer. plan --json for your own plan also carries handoff.
Numbers more than 15 minutes old by this computer's clock are stale: the advice is
verify and handoff is false. Clocks on different computers can differ: numbers from a
clock up to 5 minutes ahead count as just reported; further ahead they are stale.
Offline, team commands use the last team data seen, with its age.

pacer suggest lists teammates whose plan --member handoff is true, most behind their
own weekly plan for that provider first: lowest aheadBy, the points their week's usage
is above (+) or below (-) their plan. Equal values are listed by name. Then it lists
everyone else with the reason: stale, no data, provider not allowed or not tracked,
pause, verify, or an answer their handoff setting does not accept. You are left out
unless you add --include-self. Pacer only suggests; nothing is sent.

JSON fields (every result has version: 1; times are ISO strings, ages in seconds):
  plan --json: mode, requested, asOf, provider, action, workers, recheckAt, reason,
    message, suggestion (option, text, reason), options[] (id, label, means, provider,
    model, workers, startAt, needsApproval, suggested; empty when there is no choice),
    limits[] (limit, left, resetAt, secondsUntilReset, status, and for the week aheadBy),
    hardFacts[] (kind, limit, text), workerCap (requested and maximum, or null),
    unusedAtReset (an estimate in % of the week, or null), note, alternatives, handoff,
    decisions[] (the user's saved decisions that cover the request, newest first, three
    at most: id, text, provider, model, limit, project, option, ends, endsAt, savedAt,
    changedAt, savedBy, changed: what is different since then), moreDecisions (how many
    more cover it), decisionProblem (a damaged decision file, or null),
    and providers[]: name, state, reasons, asOf,
    weekLeft, todayLeft, budget, estimated, dayEnds, resetAt, recheckAt, aheadBy,
    session, fable, banked, old, lastKnown, lastAttempt. Also old (true when there is
    no current reading), lastKnown (weekLeft, todayLeft, budget, aheadBy, resetAt,
    session and fable, each with asOf and ageSeconds; never capacity), problem (why
    there is no current reading, or null) and refresh (outcome and waitedSeconds, when
    plan asked for a new reading). lastAttempt is the app's latest check: at, state,
    reason. plan --member adds member, reportedAt, stale, source.
  team --json: source (server or cache), fetchedAt, ageSeconds, members[]: name,
    reportedAt, ageSeconds, stale, handoff (their setting), providers[]: name,
    state (stale when stale), lastState, weekLeft, todayLeft, budget, resetAt,
    session, fable.
  suggest --json: provider, model, source, fetchedAt, ageSeconds, caller,
    includesCaller, suggested[] in rank order: member, aheadBy, weekLeft, todayLeft,
    budget, action, setting, reportedAt, ageSeconds, stale; ineligible[] by name:
    member, reason, action, detail (the plan reason), setting, message, reportedAt,
    ageSeconds, stale. reason is one of stale-data, no-data, not-tracked, excluded,
    pause, verify or handoff-setting (an answer their setting does not accept).
  A member's handoff (team) or setting (suggest) is null when they have sent no
    usable report.

Exit codes 0 result, 2 bad arguments, 3 no usable report, 4 team mode not configured
or token refused, 5 unknown team member, 6 team server unreachable (and nothing
cached), 7 no team data yet, 8 protected storage could not be used to read the team
token (PowerShell blocked or too slow). Hooks are advisory.`;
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
  if(arg==='--no-wait'){options.noWait=true;continue}
  if(arg==='--include-self'){options.includeSelf=true;continue}
  const text=args[++i];
  if(arg==='--provider')options.provider=provider(text);
  else if(arg==='--available'&&text)options.available=[...new Set(text.split(',').map(provider))];
  else if(arg==='--mode'&&['autonomous','interactive'].includes(text))options.mode=text;
  else if(arg==='--workers'&&/^(?:0|[1-9][0-9]?)$/.test(text)&&Number(text)<=64)options.workers=Number(text);
  else if(arg==='--model'&&text?.toLowerCase()==='fable')options.model='fable';
  else if(arg==='--host'&&Object.hasOwn(hostNames,text))options.host=text;
  else if(arg==='--member')options.member=memberName(text);
  else throw Error('Unsupported argument or missing value. Run pacer --help.');
 }
 if(options.model&&options.provider&&options.provider!=='Claude')throw Error('Fable uses Claude.');
 if(options.locked&&!options.provider&&!options.model)throw Error('Choose a provider with --locked.');
 if(options.member&&!options.provider&&!options.model)throw Error('Choose a provider with --member.');
 if(options.member&&options.mode==='interactive')throw Error('Advice about a team member is always for unattended work.');
 return options;
}
const pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
// The app replaces the report about every 15 seconds, and Windows can refuse a read during that moment.
function load(file){
 for(let tries=3;;pause(40)){
  tries--;
  try{
   const stat=fs.lstatSync(file);
   if(!stat.isFile()||stat.size>32768)return {report:null,problem:'report-unreadable'};
   const value=JSON.parse(fs.readFileSync(file,'utf8'));
   return value?.preferences?.enabled===true?{report:value}:{report:null,problem:value?.disabled===true?'agent-access-off':'report-unreadable'};
  }catch(error){
   if(tries<1)return {report:null,problem:error.code==='ENOENT'?'report-missing':['EACCES','EPERM'].includes(error.code)?'report-not-allowed':'report-unreadable'};
  }
 }
}
const maxWait=20000,ackWait=2000;
// Reasons a new reading can clear. The others are about the plan or the allowed providers.
const renewable=['no-report','no-current-reading','week-unknown','reset-pending','sign-in','fable-unverified','five-hour-unverified'];
// The answer, after asking the running app for a new reading when the numbers are old or missing. The app may be
// closed: without a sign of it in 2 seconds, the old answer stands.
async function current(file,decide,providers){
 // performance.now() keeps the waits right when the clock is changed.
 const dir=path.dirname(file),started=performance.now(),look=()=>{const {report,problem}=load(file);return decide(report,problem)};
 let found=look();
 if(!renewable.includes(found.answer.reason))return found;
 const at=ask({dir,providers:providers(found.answer),now:Date.now()});
 const finish=outcome=>{
  found.answer.refresh={outcome,waitedSeconds:Math.round((performance.now()-started)/1000)};
  return found;
 };
 if(at===null)return finish('not-allowed');
 while(true){
  await new Promise(r=>setTimeout(r,200));
  const state=answered(dir,at,Date.now());
  found=look();
  if(!renewable.includes(found.answer.reason))return finish('updated');
  if(state==='done')return finish('no-new-reading');
  if(!state&&performance.now()-started>ackWait)return finish('app-not-answering');
  if(performance.now()-started>maxWait)return finish('timed-out');
 }
}
const pct=n=>n==null?'unknown':n+'%';
const when=iso=>iso?clock(iso,true)+(Date.parse(iso)>Date.now()?' (in '+span(Date.parse(iso)-Date.now())+')':''):'unknown';
function summary(p){
 if(p.state==='unknown')return p.name+' · '+reasons[p.reasons[0]]+(p.asOf?' · last reading '+when(p.asOf):'');
 const fields=[p.name+' · '+p.state,pct(p.todayLeft)+' today'+(p.estimated?' (estimate)':''),pct(p.weekLeft)+' week left', 'resets '+when(p.resetAt)];
 if(p.session)fields.push('5h '+pct(p.session.left)+' left, resets '+when(p.session.resetAt));
 if(p.fable)fields.push('Fable '+pct(p.fable.left)+' left, resets '+when(p.fable.resetAt));
 if(p.banked!=null)fields.push(p.banked+' banked resets');
 if(p.aheadBy!=null)fields.push(Number(Math.abs(p.aheadBy).toFixed(2))+' points '+(p.aheadBy>0?'above':'below')+' plan');
 return fields.join(' · ');
}
// What the hook would tell this host now: the answer and its words, or null.
function warning(report,host,now,options={}){
 if(!report?.preferences?.alerts||!Object.hasOwn(hostNames,host))return null;
 const provider=hostNames[host];
 if(options.model&&provider!=='Claude'||options.provider&&options.provider!==provider)return null;
 const result=plan(report,{...options,provider,mode:'interactive'},now);
 // Being behind plan is no news at every prompt. Usage that the next reset would throw away is.
 if(result.action!=='ask'&&!(result.options.length&&(result.action==='slow'||result.unusedAtReset!==null)))return null;
 const row=result.providers.find(p=>p.name===provider),best=result.options.findIndex(o=>o.suggested);
 const text=['Pacer · '+summary(row)+'.',...result.hardFacts.map(f=>f.text),
  ...(result.options.length?['For interactive work, offer the user all of these options once, in plain words, and let them decide.'+meanwhile(row),
   ...optionLines(result.options),'Suggested: '+(best+1)+', because '+result.suggestion.reason+'.',
   'An earlier choice is a starting point, not today’s answer. '+result.note]:[result.message]),
  'For unattended work, do not ask: check Pacer with --mode autonomous and decide.'].join('\n');
 return {result,text};
}
function context(report,host,now,options={}){
 const found=warning(report,host,now,options);
 return found&&wrap(host,found.text);
}
const wrap=(host,message)=>host==='antigravity'?{injectSteps:[{systemMessage:{systemMessage:message}}]}:
 {hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:message}};
// The user's saved decisions that cover this request. Whatever goes wrong here, the usage numbers still come through.
function remembered(file,report,options,now){
 const nothing={shown:[],more:0,prefer:null};
 try{
  const {decisions:found,damaged}=decisions(path.dirname(file)).list({report,now});
  return {saved:found.length?applying(found,plan(report,options,now),options,process.cwd()):nothing,damaged};
 }catch{return {saved:nothing,damaged:['decisions']}}
}
const statusFile=()=>process.env.PACER_STATUS_FILE||path.join(os.homedir(),'.pacer','agent-status.local.json');
function main(argv){
 const [cmd='status',...args]=argv;
 if(cmd==='help'||cmd==='--help'||cmd==='-h'){console.log(usage);return 0}
 if(cmd==='agents'&&args.length===1&&['status','disconnect'].includes(args[0])){
  return require('./agent-links.cjs').command(args[0]);
 }
 if(cmd==='decision')return require('./decision-command.cjs').command(args,{dir:path.dirname(statusFile()),report:()=>load(statusFile()).report});
 if(cmd==='team'){
  if(args.some(arg=>arg!=='--json')||args.length>1)throw Error('pacer team takes only --json.');
  return require('./agent-team.cjs').teamCommand({json:args.length===1});
 }
 if(cmd==='suggest'){
  const options=parse(args);
  if(!options.provider&&!options.model)throw Error('Choose a provider with pacer suggest.');
  if(Object.keys(options).some(key=>!['provider','model','json','includeSelf'].includes(key)))throw Error('pacer suggest takes --provider, --model fable, --include-self and --json.');
  return require('./agent-team.cjs').suggestCommand(options);
 }
 if(!['plan','status','hook'].includes(cmd))throw Error('Run pacer --help to see commands.');
 const options=parse(args),now=Date.now();
 if(options.includeSelf)throw Error('Use --include-self with pacer suggest.');
 if(options.member){
  if(cmd!=='plan')throw Error('Use --member with pacer plan.');
  return require('./agent-team.cjs').memberCommand(options);
 }
 const file=statusFile();
 if(cmd==='hook'){
  // The hook runs at every prompt, so it never asks for a reading or waits for one.
  const {report}=load(file);
  const asked={...options,provider:options.provider??hostNames[options.host]};
  const found=warning(report,options.host,now,{...options,prefer:remembered(file,report,asked,now).saved.prefer});
  // The input can hold the entire user prompt. Only the session id is used, to tell each session once.
  if(!found){if(!process.stdin.isTTY)process.stdin.resume();return 0}
  return memory.session(process.stdin).then(id=>{
   if(memory.news(path.join(path.dirname(file),memory.name),id,found.result,now))console.log(JSON.stringify(wrap(options.host,found.text)));
   return 0;
  });
 }
 const decide=(report,problem)=>{
  const at=Date.now(),{saved,damaged}=cmd==='plan'?remembered(file,report,options,at):{};
  return {answer:plan(report,{...options,problem,prefer:saved?.prefer},at),saved,damaged,handoff:handoff(report,options,at).handoff};
 };
 const show=found=>print(cmd,options,found);
 if(cmd!=='plan'||options.noWait){const {report,problem}=load(file);return show(decide(report,problem))}
 const allowed=n=>!options.available||options.available.includes(n);
 return current(file,decide,answer=>answer.requested?[answer.requested]:answer.provider?[answer.provider]:names.filter(allowed)).then(show);
}
function print(cmd,options,{answer,handoff,saved,damaged}){
 if(options.json)console.log(JSON.stringify(cmd==='plan'?{...answer,...fieldsOf(saved,damaged),handoff}:answer));
 else{
  for(const p of answer.providers)console.log(summary(p));
  if(cmd==='plan'||!answer.asOf)console.log(answer.action.toUpperCase()+' · '+answer.message+
    (answer.workers?' Up to '+answer.workers+' new worker'+(answer.workers===1?'':'s')+'.':'')+
    (answer.recheckAt?' Recheck at '+when(answer.recheckAt)+'.':''));
  if(cmd==='plan'){
   for(const fact of answer.hardFacts)console.log('Fixed · '+fact.text);
   if(answer.options.length)console.log(['Options for the user:',...optionLines(answer.options),answer.note].join('\n'));
   else if(answer.action!=='ask'&&answer.action!=='verify')console.log('Suggestion · '+answer.suggestion.text+' Reason: '+answer.suggestion.reason+'.');
   for(const row of planLines(saved,damaged))console.log(row);
  }
 }
 return answer.asOf?0:3;
}
// main returns an exit code, or a promise of one: team commands call the team server, and plan can wait for a reading.
function run(argv){
 const failed=error=>{if(argv[0]!=='hook'){console.error(error.message);process.exitCode=2}};
 try{
  const code=main(argv);
  if(typeof code?.then==='function')code.then(c=>{process.exitCode=c},failed);
  else process.exitCode=code;
 }catch(error){failed(error)}
}
if(require.main===module)run(process.argv.slice(2));
module.exports={main,run,context,summary};

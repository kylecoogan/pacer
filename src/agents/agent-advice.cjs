'use strict';
// Shared by the Settings preview, the CLI and the local hook. All decisions
// are recommendations for new work. Never treat a reset credit as capacity.
const names=['Codex','Claude','Gemini'];
const ageLimit=15*60000;
const valid=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
const within=(x,min,max,fallback)=>Number.isInteger(x)&&valid(x,min,max)?x:fallback;
const choice=(value,allowed)=>allowed.includes(value)?value:allowed[0];
const fresh=(t,now)=>Number.isSafeInteger(t)&&valid(now-t,0,ageLimit);
const future=(t,now)=>Number.isSafeInteger(t)&&t>now&&t<=now+8*86400000;
const round=n=>Number(n.toFixed(4));
const iso=ts=>Number.isSafeInteger(ts)&&ts>0&&ts<=8640000000000000?new Date(ts).toISOString():null;
function preferences(input={},providers=names){
 const p=input||{};
 const allowed=Array.isArray(p.allowed)?p.allowed:Object.hasOwn(p,'allowed')?[]:providers;
 return {
  enabled:p.enabled===true,alerts:p.alerts!==false,
  warnAhead:within(p.warnAhead,1,20,3),reserve:within(p.reserve,0,50,0),
  maxWorkers:within(p.maxWorkers,1,8,Object.hasOwn(p,'maxWorkers')?1:2),
  whenFast:choice(p.whenFast,['slow','pause','continue']),
  whenSpent:choice(p.whenSpent,['pause','solo']),
  allowSwitch:p.allowSwitch===true,
  allowed:names.filter(n=>providers.includes(n)&&allowed.includes(n)),
  handoff:choice(p.handoff,handoffSettings)
 };
}
// The handoff settings: which unattended answers mean a member takes handoffs, how the command words that, and
// the choice Settings shows. The first is the default.
const handoffOptions={
 'proceed-or-slow':{accepts:['proceed','slow'],text:'proceed or slow',choice:'When Pacer says proceed or slow'},
 'proceed':{accepts:['proceed'],text:'proceed only',choice:'Only when Pacer says proceed'},
 'proceed-slow-or-solo':{accepts:['proceed','slow','solo'],text:'proceed, slow or solo',choice:'When Pacer says proceed, slow or solo'}
};
const handoffSettings=Object.keys(handoffOptions);
// Handoff advice is always unattended and locked to one provider, so switch cannot occur.
// No requested provider, pause, verify and a provider outside the allow-list all mean no. It uses decide, not plan:
// nobody is there when a teammate's usage is spent, so a low limit keeps its stricter answer here.
function handoff(report,options={},now=Date.now()){
 const provider=options.model==='fable'?'Claude':names.includes(options.provider)?options.provider:null;
 if(!provider)return {handoff:false,answer:null};
 const answer=explain(decide(report,{...options,provider,mode:'autonomous',locked:true},now),report,options,now,'their');
 const setting=preferences(report?.preferences).handoff;
 return {handoff:handoffOptions[setting].accepts.includes(answer.action),answer};
}
// A limit at 0 stays at 0 until its reset, so its age does not matter. Any other value counts for 15 minutes.
const past=(t,now)=>Number.isSafeInteger(t)&&t<=now;
const empty=(left,observedAt,resetAt,now)=>left===0&&past(observedAt,now)&&future(resetAt,now);
function windowReading(w,now){
 if(!w)return null;
 const ok=valid(w.left,0,100)&&future(w.resetAt,now)&&(fresh(w.observedAt,now)||empty(w.left,w.observedAt,w.resetAt,now));
 return {left:ok?round(w.left):null,resetAt:iso(w.resetAt),asOf:iso(w.observedAt)};
}
const age=(t,now)=>Math.round((now-t)/1000);
// The latest numbers Pacer has for a provider, with their age. Plans never count them as capacity. A window that
// has ended is left out, because its numbers say nothing about the new one.
function lastKnown(row,now){
 const last=row?.last??row;
 const week=valid(last?.weekLeft,0,100)&&past(last.observedAt,now)&&future(last.resetAt,now);
 const day=week&&valid(last.budget,0,100)&&valid(last.todayLeft,-100,last.budget)&&future(last.dayEnds,now);
 const limit=w=>w&&valid(w.left,0,100)&&past(w.observedAt,now)&&future(w.resetAt,now)?
  {left:round(w.left),asOf:iso(w.observedAt),ageSeconds:age(w.observedAt,now),resetAt:iso(w.resetAt)}:null;
 const session=limit(row?.session),fable=row?.name==='Claude'?limit(row.fable):null;
 if(!week&&!session&&!fable)return null;
 return {asOf:week?iso(last.observedAt):null,ageSeconds:week?age(last.observedAt,now):null,
  weekLeft:week?round(last.weekLeft):null,resetAt:week?iso(last.resetAt):null,
  todayLeft:day?round(last.todayLeft):null,budget:day?round(last.budget):null,
  aheadBy:week&&valid(last.delta,-100,100)?round(last.delta):null,session,fable};
}
function evaluate(row,prefs,now,fable){
 const recent=fresh(row.observedAt,now)&&row.state==='ready';
 const week=recent&&valid(row.weekLeft,0,100)&&future(row.resetAt,now);
 const day=week&&valid(row.budget,0,100)&&valid(row.todayLeft,-100,row.budget)&&future(row.dayEnds,now);
 const base={name:row.name,asOf:iso(row.observedAt),weekLeft:week?round(row.weekLeft):null,
  resetAt:iso(row.resetAt),todayLeft:day?round(row.todayLeft):null,budget:day?round(row.budget):null,
  estimated:day&&row.estimated===true,dayEnds:iso(row.dayEnds),
  aheadBy:week&&valid(row.delta,-100,100)?round(row.delta):null,
  session:recent?windowReading(row.session,now):null,
  fable:recent&&row.name==='Claude'?windowReading(row.fable,now):null,
  banked:week&&Number.isSafeInteger(row.banked?.remaining)&&row.banked.remaining>=0&&fresh(row.banked.observedAt,now)&&
   (row.banked.expiresAt==null||row.banked.expiresAt>now)?row.banked.remaining:null};
 const attempt=row.attempt&&typeof row.attempt==='object'?{at:iso(row.attempt.at),state:String(row.attempt.state),
  reason:typeof row.attempt.reason==='string'?row.attempt.reason:null}:null;
 const answer=(state,reasons,recheck=null)=>({...base,state,reasons,recheckAt:iso(recheck),
  old:state==='unknown',lastKnown:state==='unknown'?lastKnown(row,now):null,lastAttempt:attempt});
 const unknown=reason=>answer('unknown',[reason]);
 const last=row.last??row,used=w=>!!w&&empty(w.left,w.observedAt,w.resetAt,now);
 if(row.state==='signin')return unknown('sign-in');
 // Without a current weekly reading, a limit last seen at 0 still blocks until its reset.
 if(!week){
  const caps=[['weekly-limit',empty(last.weekLeft,last.observedAt,last.resetAt,now),last.resetAt],
   ['five-hour-limit',used(row.session),row.session?.resetAt],['fable-limit',fable&&used(row.fable),row.fable?.resetAt]].filter(c=>c[1]);
  if(caps.length)return {...answer('limited',caps.map(c=>c[0]),Math.max(...caps.map(c=>c[2]))),old:true,lastKnown:lastKnown(row,now)};
 }
 if(!week)return unknown(Number.isSafeInteger(row.resetAt)&&row.resetAt<=now?'reset-pending':!recent?'no-current-reading':'week-unknown');
 const caps=[],until=[];
 if(row.weekLeft===0){caps.push('weekly-limit');until.push(row.resetAt)}
 if(base.session?.left===0){caps.push('five-hour-limit');until.push(row.session.resetAt)}
 if(fable&&base.fable?.left===0){caps.push('fable-limit');until.push(row.fable.resetAt)}
 if(caps.length)return answer('limited',caps,Math.max(...until));
 if(fable&&base.fable?.left==null)return unknown('fable-unverified');
 if(row.session&&base.session?.left==null)return unknown('five-hour-unverified');
 if(row.weekLeft<=prefs.reserve)return answer('reserved',['weekly-reserve'],row.resetAt);
 if(!day)return unknown('budget-unknown');
 if(row.budget===0&&row.todayLeft===0)return answer('unscheduled',['no-budget'],Math.min(row.dayEnds,row.resetAt));
 if(row.todayLeft<=0)return answer('spent',['daily-budget'],Math.min(row.dayEnds,row.resetAt));
 if(base.aheadBy==null)return unknown('pace-unknown');
 const reasons=[];
 if(row.delta>=prefs.warnAhead)reasons.push('ahead-of-plan');
 if(row.todayLeft<=row.budget*.1)reasons.push('low-today');
 if(base.session&&base.session.left<=10)reasons.push('low-five-hour');
 if(fable&&base.fable.left<=10)reasons.push('low-fable');
 return answer(reasons.length?'fast':'ready',reasons);
}
const reasons={
 'ahead-of-plan':'usage is ahead of plan','low-today':'10% or less of today’s budget remains',
 'low-five-hour':'the five-hour budget is low','low-fable':'the Fable budget is low',
 'weekly-limit':'the weekly limit is reached','five-hour-limit':'the five-hour limit is reached',
 'fable-limit':'the Fable limit is reached','weekly-reserve':'the protected weekly reserve is reached',
 'no-budget':'no budget is scheduled for these hours','daily-budget':'today’s budget is spent','reset-pending':'waiting for the next reset reading',
 'no-current-reading':'no current reading','week-unknown':'weekly balance unconfirmed',
 'sign-in':'sign-in required','fable-unverified':'no current Fable reading',
 'five-hour-unverified':'no current five-hour reading','budget-unknown':'today’s starting balance is unknown',
 'pace-unknown':'the weekly pace is unconfirmed','excluded':'this provider is outside your allowed list',
 'not-tracked':'this provider is not being tracked','no-report':'no current usage report'
};
// What agents read when there is no current reading. It never sends them to the user, except for an expired sign-in.
const signIn={Codex:'sign in to Codex again by running codex login',Claude:'sign in to Claude Code again by running /login in it',
 Gemini:'sign in to Antigravity again by running agy login'};
const howOld=seconds=>seconds<60?'under 1 min':seconds<7200?Math.floor(seconds/60)+' min':Math.floor(seconds/3600)+' h';
function oldNumbers(known){
 if(!known)return 'Pacer has no earlier numbers. ';
 const parts=[known.weekLeft===null?null:known.weekLeft+'% of the week left ('+howOld(known.ageSeconds)+' old)',
  known.todayLeft===null?null:known.todayLeft+'% left of today’s budget',
  known.session&&'five-hour limit '+known.session.left+'% left ('+howOld(known.session.ageSeconds)+' old)',
  known.fable&&'Fable limit '+known.fable.left+'% left ('+howOld(known.fable.ageSeconds)+' old)'].filter(Boolean);
 const zero=known.weekLeft===0||known.session?.left===0||known.fable?.left===0;
 return 'Last known numbers, not current: '+parts.join(', ')+'. '+(zero?'A limit at 0% stays used up until it resets. ':'');
}
const carryOn='Check again in a minute. Until then, keep new work small and say how old the numbers are. Do not ask the user to update Pacer.';
// The action, worker count and message for a request.
function decide(report,options={},now=Date.now()){
 const scope=options.model==='fable',mode=options.mode==='autonomous'?'autonomous':'interactive';
 const requested=scope?'Claude':names.includes(options.provider)?options.provider:null;
 const lock=scope||options.locked===true;
 const available=Array.isArray(options.available)?options.available:names;
 const readable=report?.version===1&&Array.isArray(report.accounts)&&
  report.accounts.length>0&&report.accounts.length<=names.length&&report.accounts.every(a=>names.includes(a?.name))&&
  new Set(report.accounts.map(a=>a.name)).size===report.accounts.length;
 const usable=readable&&fresh(report.updatedAt,now);
 const rows=usable?report.accounts:[];
 const prefs=preferences(report?.preferences,readable?report.accounts.map(a=>a.name):[]);
 const workers=Math.min(within(options.workers,0,64,1),prefs.maxWorkers);
 const providers=rows.map(row=>evaluate(row,prefs,now,scope&&row.name==='Claude'));
 const eligible=n=>prefs.allowed.includes(n)&&available.includes(n)&&(!lock||n===requested);
 const candidates=providers.filter(p=>eligible(p.name)&&p.state==='ready')
  .sort((a,b)=>Math.min(b.weekLeft,b.session?.left??100)-Math.min(a.weekLeft,a.session?.left??100));
 const chosen=requested?providers.find(a=>a.name===requested):candidates[0]??providers.find(a=>eligible(a.name));
 const alternatives=candidates.filter(a=>a!==chosen).map(a=>a.name);
 const result={version:1,mode,requested,asOf:usable?iso(report.updatedAt):null,providers,
  alternatives,provider:chosen?.name??requested,action:'verify',workers:0,recheckAt:chosen?.recheckAt??null,
  reason:'no-report',message:'',old:true,lastKnown:null,
  problem:typeof options.problem==='string'?options.problem:readable?'report-old':report?'report-unreadable':'report-missing'};
 const finish=(action,message,count=0,reason=chosen?.reasons[0]??null)=>({...result,action,message,workers:count,reason,
  old:chosen?.old??false,lastKnown:chosen?.lastKnown??null,
  problem:chosen?.reasons?.[0]==='sign-in'?'sign-in':chosen?.old?chosen.lastAttempt?.reason??(chosen.state==='unknown'?chosen.reasons[0]:'reading-old'):null});
 if(!usable){
  // Show old numbers only for a provider this task may use.
  const row=readable&&report.accounts.find(a=>requested?a.name===requested&&eligible(a.name):eligible(a.name));
  const known=row?lastKnown(row,now):null;
  return {...result,lastKnown:known,message:(row?row.name+' — ':'')+'no current usage report. '+oldNumbers(known)+carryOn};
 }
 if(!chosen)return finish('verify','Pacer does not track this provider. Decide without its numbers and keep new work small.',0,'not-tracked');
 if(!eligible(chosen.name))return finish('verify','Use only providers allowed for this task and in Pacer.',0,'excluded');
 const outside=chosen.reasons[0]==='daily-budget'&&chosen.budget===0&&chosen.todayLeft<0;
 const why=chosen.name+' — '+(outside?Math.abs(chosen.todayLeft)+'% of the week used outside the daily plan':reasons[chosen.reasons[0]]||'within plan')+'. ';
 if(chosen.state==='ready')return finish('proceed',why+'Recheck before the next batch.',workers);
 if(chosen.reasons[0]==='sign-in')return finish('verify',chosen.name+' — the sign-in has expired. Ask the user to '+signIn[chosen.name]+
  '. Pacer then reads usage again by itself. '+oldNumbers(chosen.lastKnown)+'Until then, keep new work small and say how old the numbers are.');
 if(chosen.state==='unknown')return finish('verify',why+oldNumbers(chosen.lastKnown)+carryOn);
 if(mode==='interactive'){
  const alt=alternatives.length?' or use '+alternatives.join(' or '):'';
  return finish('ask',why+'Ask whether to '+(chosen.state==='fast'?'slow down':'defer heavy work')+alt+'. Let the user decide.');
 }
 if(!lock&&prefs.allowSwitch&&alternatives.length){
  return {...finish('switch',why+'Use '+alternatives[0]+' only if the task and user allow it.',workers),provider:alternatives[0],recheckAt:null};
 }
 if(chosen.state==='fast'&&prefs.whenFast==='continue')return finish('proceed',why+'Continue within the user’s worker cap.',workers);
 if(chosen.state==='fast'&&prefs.whenFast==='slow')return finish('slow',why+'Use one worker at a time and recheck after this step.',Math.min(1,workers));
 if(['spent','unscheduled'].includes(chosen.state)&&prefs.whenSpent==='solo')return finish('solo',why+'Work alone. Do not start another agent.');
 return finish('pause',why+'Keep progress and pause new heavy work. Recheck before resuming.');
}

// --- Facts, suggestion and options (#16) ---
// Pacer gives facts and a suggestion. The agent decides with the user, or alone when it works unattended.
const hour=3600000,week=7*24*hour;
const clock=(t,zone=false)=>new Date(t).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit',...(zone?{timeZoneName:'short'}:{})});
function span(ms){
 const minutes=Math.max(0,Math.round(ms/60000));
 if(minutes<90)return minutes+' min';
 return ms<48*hour?Math.round(ms/hour)+' h':Math.round(ms/(24*hour))+' days';
}
const at=(t,now)=>clock(t)+' (in '+span(t-now)+')';
const agents=n=>n+' agent'+(n===1?'':'s');
const points=n=>Number(Math.abs(n).toFixed(1));
const percent=n=>Number(n.toFixed(1))+'%';
const note='The pace assumes the user’s usual hours. Time away or extra time today can make another option fit better.';
const limitNames={week:'week',today:'budget for today','five-hour':'five-hour limit',fable:'Fable limit'};
// The limits that matter to this request, whether their numbers are current or not.
function limitsOf(p,fable,reserve,now){
 const row=(limit,left,resetAt,total=100)=>({limit,left,resetAt:resetAt??null,
  secondsUntilReset:resetAt&&Date.parse(resetAt)>now?Math.round((Date.parse(resetAt)-now)/1000):null,
  status:left==null?'unverified':left<=0?'used-up':limit==='week'?(left<=reserve?'reserved':'ok'):left<=total*.1?'low':'ok'});
 const old=p.old?p.lastKnown:null,zero=w=>w?.left===0?0:null;
 return [{...row('week',p.weekLeft??zero({left:old?.weekLeft}),p.resetAt),aheadBy:p.aheadBy},
  {...row('today',p.todayLeft,p.dayEnds,p.budget??100),budget:p.budget,estimated:p.estimated},
  ...(p.session||old?.session||p.reasons.includes('five-hour-unverified')?[row('five-hour',p.session?.left??zero(old?.session),p.session?.resetAt??old?.session?.resetAt)]:[]),
  ...(fable?[row('fable',p.fable?.left??zero(old?.fable),p.fable?.resetAt??old?.fable?.resetAt)]:[])];
}
// What nobody can argue with: a limit at 0, numbers nobody has, and what the user set in Pacer.
function hardFactsOf(result,p,limits,prefs,cap,whose,now){
 const facts=[];
 for(const l of limits)if(l.status==='used-up'&&l.limit!=='today')facts.push({kind:'used-up',limit:l.limit,
  text:p.name+': the '+limitNames[l.limit]+' is used up until '+(l.resetAt?at(Date.parse(l.resetAt),now):'its reset')+'.'});
 if(result.action==='verify'&&result.reason!=='excluded')facts.push({kind:'unverified',limit:null,
  text:(result.provider??'Usage')+': '+(reasons[result.reason]??'no current reading')+'. Do not treat it as available.'});
 if(result.reason==='excluded')facts.push({kind:'user-setting',limit:null,text:result.provider+' is outside the providers allowed for this task and in Pacer.'});
 if(result.reason==='weekly-reserve')facts.push({kind:'user-setting',limit:'week',text:'The user keeps '+prefs.reserve+'% of the week in reserve, and '+percent(p.weekLeft)+' is left.'});
 if(cap)facts.push({kind:'user-setting',limit:null,text:agents(cap.maximum)+', not '+cap.requested+': '+whose+' maximum is '+cap.maximum+'.'});
 return facts;
}
// How the week ends at its average pace so far. Less than a day of data supports no estimate. A refill starts the count again.
function forecast(p,row,reserve,now){
 const reset=Date.parse(p.resetAt),refilled=past(row?.refill?.at,now)&&valid(row.refill.left,0,100)&&row.refill.at>reset-week?row.refill:null;
 const ran=now-(refilled?.at??reset-week),used=(refilled?.left??100)-p.weekLeft,left=reset-now;
 const known=ran>=24*hour&&used>0,spare=known?p.weekLeft-used/ran*left:null;
 return {left,spare,near:left<=48*hour,runsOut:known&&spare<0?now+p.weekLeft/(used/ran):null,
  // Usage the reset would throw away, beyond the reserve.
  unused:known&&left<=48*hour&&spare-reserve>=5?spare-reserve:null};
}
const lighter={Claude:'a lighter Claude model, such as Sonnet or Haiku',Codex:'a smaller Codex model',Gemini:'a lighter Gemini model'};
// 3 or 4 choices for the user that fit the numbers, one of them suggested. No real choice gives an empty list.
// Each: id, label, means, provider, model, workers (new agents at once), startAt, needsApproval, suggested.
// Never here: a provider outside the allowed lists, a limit at 0, usage below the reserve, purchases or banked resets.
function optionsFor(result,p,row,prefs,workers,fable,now){
 if(result.mode!=='interactive'||result.action==='verify')return null;
 const name=p.name,f=forecast(p,row,prefs.reserve,now),max=prefs.maxWorkers,low=p.reasons.filter(r=>r.startsWith('low-')&&r!=='low-today');
 const reset=Date.parse(p.resetAt),session=p.session,sessionReset=session&&Date.parse(session.resetAt);
 const own=!p.old&&p.weekLeft>prefs.reserve&&(!row.session||session?.left>0);
 const behind=p.aheadBy!=null&&p.aheadBy<=-prefs.warnAhead,over=p.aheadBy>=prefs.warnAhead;
 const fableLow=fable&&!(p.fable?.left>10),fableGone=fable&&p.fable?.left===0,sessionLow=session&&session.left<=10;
 // More work needs to know what it takes from: today's budget and the pace, not only the week.
 const planned=p.todayLeft!=null&&p.aheadBy!=null,
  // A five-hour reset less than an hour before the week's own comes too late to use what is left.
  late=sessionLow&&reset-sessionReset<hour,room=own&&planned&&!late&&p.weekLeft-prefs.reserve>=5,model=fable?fableLow?'Opus':'Fable':null;
 const option=(id,label,means,extra={})=>({id,label,means,provider:name,model,workers,startAt:null,needsApproval:false,suggested:false,...extra});
 const estimate=f.spare===null?'':Math.round(f.spare)===0?' At this week’s average pace, the week just about lasts until the reset (estimate).':f.runsOut?' At this week’s average pace, the week runs out around '+clock(f.runsOut)+', '+span(reset-f.runsOut)+' before the reset (estimate).':
  ' At this week’s average pace, about '+Math.round(f.spare)+'% is left unused at the reset (estimate).';
 const size=max===1?'Keep one agent busy with bigger steps':'Run up to '+agents(max)+' at once (your maximum)';
 const lastDay=f.left<24*hour,cost=f.unused!==null?' This uses what the reset would otherwise throw away.':behind?' You are '+points(p.aheadBy)+' points behind plan, so there is room.':
  // In the last day there are no later days to take from.
  p.state==='spent'||p.state==='unscheduled'?' Today’s budget is used, so '+(lastDay?'the week can run out before the reset.':'it comes out of later days.'):
  over?' You are already '+points(p.aheadBy)+' points ahead of plan, so '+(lastDay?'the week can run out before the reset.':'later days get less.'):
  lastDay?' The week can run out before the reset.':' It can use up part of what is planned for later days.';
 const onOpus=model==='Opus'?' with Opus':'';
 const make={
  more:()=>room&&(sessionLow?option('more','Do more after '+clock(sessionReset)+onOpus,'The five-hour limit resets then. '+size+' from that point.'+cost,{workers:max,startAt:session.resetAt,needsApproval:!!onOpus}):
   option('more','Do more now'+onOpus,size+'.'+(onOpus?' Opus does not use the Fable limit.':'')+cost,{workers:max,needsApproval:!!onOpus})),
  keep:()=>own&&!fableGone&&(low.length?option('keep','Keep going until the limit runs out',(fableLow?'Fable stops until '+at(Date.parse(p.fable.resetAt),now)+' once it runs out. Opus can take over then, if you agree.':
    'Work on '+name+' then stops until '+at(sessionReset,now)+'. A large step may be cut off.'),{model:fable?'Fable':null}):
   option('keep','Keep the pace',(workers>1?'Carry on with up to '+agents(workers)+' at once.':'Carry on as now.')+(estimate||(over?' You stay ahead of plan, so the week can run out early.':behind?' You stay behind plan, so some of the week can be left unused.':' The week stays close to plan.')),{model:fable?'Fable':null})),
  slow:()=>own&&option('slow','Slow down','One agent at a time, in smaller steps. The work takes longer and more is left for the rest of the week.',{model:fable?'Fable':null,workers:Math.min(1,workers||1)}),
  essential:()=>own&&!fableGone&&(fableLow?option('essential','Use Fable only for the hardest parts','Small steps on Fable, the rest on Opus. What is left of Fable lasts longer.',{model:'Fable',workers:1,needsApproval:true}):
   option('essential','Do only the most important work','One agent on the part that matters most today. The rest waits.',{workers:1})),
  lighter:()=>own&&(fable?option('lighter','Use Opus instead of Fable','Opus still uses the week, but not the Fable limit. The hardest steps may come out weaker.',{model:'Opus',needsApproval:true}):
   option('lighter','Use '+lighter[name],'It usually uses less for each step. Hard work may come out weaker.',{model:'lighter',needsApproval:true})),
  other:()=>{const alt=result.alternatives[0],left=result.providers.find(x=>x.name===alt);return alt&&option('other','Use '+alt+' for this work',
   alt+' is in your allowed list and has '+percent(left.weekLeft)+' of its week left. It starts only with your yes.',{provider:alt,model:null,needsApproval:true})},
  wait:()=>{
   const until=fableGone&&own?Date.parse(p.fable.resetAt):p.state==='spent'||p.state==='unscheduled'?Math.min(Date.parse(p.dayEnds),reset):
    p.recheckAt?Date.parse(p.recheckAt):low.includes('low-five-hour')?sessionReset:low.includes('low-fable')?Date.parse(p.fable.resetAt):reset;
   return option('wait','Wait until '+clock(until),'New work starts in '+span(until-now)+', '+(p.state==='spent'||p.state==='unscheduled'?until===reset?'with the new week.':'with the next day’s budget.':'when the limit resets.')+' Finished work is kept.',{workers:0,startAt:iso(until),provider:null,model:null});
  },
  prepare:()=>option('prepare','Do the parts that need no '+(fableGone&&own?'Fable':name),'Reviews by you, builds, tests and decisions can go on. New '+(fableGone&&own?'Fable':name)+' work waits for the reset.',{workers:0,provider:null,model:null}),
  save:()=>own&&option('save','Take it easy','One agent at a time. This frees nothing for next week: whatever is unused at the reset is lost.',{workers:1})
 };
 const switching=result.alternatives.length?'other':'lighter';
 let order,suggested,reason;
 const ahead=over?'usage is '+points(p.aheadBy)+' points ahead of plan':null,away='the reset is '+span(f.left)+' away';
 if(p.state==='limited'||p.state==='reserved'){
  order=fableGone&&own?['more','lighter','wait','prepare']:['other','wait','prepare'];
  suggested=fableGone&&own?'lighter':'other';
  reason=fableGone&&own?'Fable is used up and Opus '+(planned?'still has room':'does not use its limit'):(p.reasons[0]==='fable-limit'?'Fable':name)+(p.state==='reserved'?' has reached your reserve':' is used up')+' and '+result.alternatives[0]+' is within plan';
 }else if(p.state==='spent'||p.state==='unscheduled'){
  order=['more','essential',switching,'wait'];suggested='essential';
  reason=(p.state==='spent'?'today’s budget is used up':'no budget is planned for these hours')+' and '+away;
 }else if(low.length&&p.state==='fast'&&!over&&!p.reasons.includes('low-today')){
  order=['more',fable&&fableLow?'essential':'keep',fable&&fableLow?'lighter':'essential',fable&&fableLow?'wait':switching,'wait'];
  if(late){order=['keep','essential',fable?'lighter':switching];suggested=fableLow?'essential':'keep';
   reason=sessionReset<reset?'little time is left in the week after the five-hour reset':'the week resets before more five-hour usage can help'}
  else if(sessionLow&&sessionReset-now<=hour){suggested=room?'more':'wait';reason='the five-hour limit resets in '+span(sessionReset-now)}
  else{suggested='essential';reason=fable&&fableLow?'Fable has '+percent(p.fable.left)+' left and Opus can do the rest':'the five-hour limit has '+percent(session.left)+' left until '+clock(sessionReset)}
 }else if(p.state==='fast'){
  order=['more','keep','slow',switching,'essential'];suggested='slow';
  reason=(ahead??(low.length?'a limit is low':'little of today’s budget is left'))+' and '+away;
  if(fableLow){order=['more','essential','slow','lighter'];suggested='essential'}
  else if(f.near&&f.spare>=0&&!low.length){suggested='keep';reason='the week should last until the reset in '+span(f.left)+' (estimate)'}
 }else if(behind||f.unused!==null){
  order=['more','keep','save'];suggested='more';
  reason='usage is '+points(p.aheadBy)+' points behind plan';
 }else return null;
 const options=[];
 for(const id of new Set(order)){const o=make[id]?.();if(o)options.push(o)}
 options.splice(4);
 if(options.length<3)return null;
 const find=id=>options.find(o=>o.id===id);
 if(f.unused!==null&&find('more')&&!fableGone){suggested='more';reason='about '+Math.round(f.unused)+'% of the week would be left unused at the reset in '+span(f.left)+' at this week’s average pace (estimate)'}
 const best=find(suggested)??options[0];
 best.suggested=true;
 return {options,suggestion:{option:best.id,text:best.label+'.',reason}};
}
const unattended={proceed:'Go ahead with the next batch.',slow:'Run one agent at a time and check again after this step.',solo:'Work alone, without new agents.',
 pause:'Keep progress and start no heavy new work.',switch:'Move this work to the provider named here, if the task and the user allow it.',verify:'Keep new work small until there is a current reading.',
 ask:'Wait for the reset.'};
// unusedAtReset is for the user's own plan: a teammate's report does not say when a week was refilled.
// Adds the facts, the suggestion and the options to an answer from decide.
function explain(result,report,options,now,whose='your'){
 const prefs=preferences(report?.preferences,result.providers.map(p=>p.name)),fable=options.model==='fable';
 const p=result.providers.find(x=>x.name===(result.action==='switch'?result.requested??report.accounts[0].name:result.provider));
 const asked=within(options.workers,0,64,1),cap=result.providers.length&&asked>prefs.maxWorkers?{requested:asked,maximum:prefs.maxWorkers}:null;
 const limits=p?limitsOf(p,fable,prefs.reserve,now):[];
 const choices=p?optionsFor(result,p,report.accounts.find(a=>a.name===p.name),prefs,Math.min(asked,prefs.maxWorkers),fable,now):null;
 const row=p&&report.accounts.find(a=>a.name===p.name),unused=p&&result.action!=='verify'&&whose==='your'&&!p.old&&p.weekLeft!==null?forecast(p,row,prefs.reserve,now).unused:null;
 const why=p?.reasons[0]==='ahead-of-plan'?'usage is '+points(p.aheadBy)+' points ahead of plan':reasons[result.reason]??'usage is within plan';
 return {...result,limits,hardFacts:hardFactsOf(result,p,limits,prefs,cap,whose,now),workerCap:cap,unusedAtReset:unused===null?null:Math.round(unused),
  suggestion:choices?.suggestion??{option:null,text:unattended[result.action],reason:why},options:choices?.options??[],note};
}
// Agreed work on a provider goes on while the user chooses, but not past a limit or into the reserve.
const meanwhile=p=>['limited','reserved'].includes(p.state)?'':' Keep agreed work going meanwhile.';
const lowOnly=p=>p?.state==='fast'&&p.reasons.every(r=>r==='low-five-hour'||r==='low-fable');
function plan(report,options={},now=Date.now()){
 let result=decide(report,options,now);
 const p=result.providers.find(x=>x.name===result.provider);
 // A low Fable or five-hour limit is a note, unless the provider is refused anyway. Only handoff still treats it as a stop.
 if(lowOnly(p)&&!['switch','verify'].includes(result.action)){
  const left=[p.reasons.includes('low-fable')&&['Fable limit',p.fable,'If it runs out, use Opus.'],
   p.reasons.includes('low-five-hour')&&['five-hour limit',p.session,'If it runs out, work on '+p.name+' stops until the reset.']].filter(Boolean);
  const message=p.name+' — '+left
   .map(([name,w,then],i)=>(i?name[0].toUpperCase()+name.slice(1):name)+' '+percent(w.left)+' left, resets '+at(Date.parse(w.resetAt),now)+'. Fine for small work. '+then).join(' ');
  result=result.action==='proceed'?{...result,message}:{...result,action:'slow',workers:Math.min(1,within(options.workers,0,64,1)),message};
 }
 const answer=explain(result,report,options,now);
 // The user's own earlier choice (decisions.cjs) is the suggestion when it is still one of the options. Nothing else changes.
 const before=options.prefer&&answer.options.find(o=>o.id===options.prefer.option);
 if(before){
  for(const o of answer.options)o.suggested=o===before;
  answer.suggestion={option:before.id,text:before.label+'.',reason:'the user decided on '+clock(options.prefer.at)+': “'+options.prefer.text+'”'};
 }
 if(answer.action==='ask'){
  const first=answer.message.slice(0,answer.message.indexOf(' Ask whether to'));
  answer.message=first+(answer.options.length?' Offer the user the options and let them decide.'+meanwhile(p)+' Suggested: '+answer.suggestion.text+' Reason: '+answer.suggestion.reason+'.':
   ' There is nothing to choose: new work waits for the reset.');
 }else if(answer.options.length&&answer.action==='proceed'&&!lowOnly(p))
  answer.message+=' There is room for more: offer the user the options. Suggested: '+answer.suggestion.text+' Reason: '+answer.suggestion.reason+'.';
 return answer;
}
// The options as numbered lines, for text output and the prompt hook.
const optionLines=options=>options.map((o,i)=>(i+1)+'. '+o.label+(o.suggested?' (suggested)':'')+' — '+o.means);
module.exports={plan,handoff,optionLines,meanwhile,clock,span,handoffOptions,handoffSettings,preferences,names,ageLimit,reasons};

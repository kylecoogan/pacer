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
// No requested provider, pause, verify and a provider outside the allow-list all mean no.
function handoff(report,options={},now=Date.now()){
 const provider=options.model==='fable'?'Claude':names.includes(options.provider)?options.provider:null;
 if(!provider)return {handoff:false,answer:null};
 const answer=plan(report,{...options,provider,mode:'autonomous',locked:true},now);
 const setting=preferences(report?.preferences).handoff;
 return {handoff:handoffOptions[setting].accepts.includes(answer.action),answer};
}
function windowReading(w,now){
 if(!w)return null;
 const ok=valid(w.left,0,100)&&fresh(w.observedAt,now)&&future(w.resetAt,now);
 return {left:ok?round(w.left):null,resetAt:iso(w.resetAt),asOf:iso(w.observedAt)};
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
 const answer=(state,reasons,recheck=null)=>({...base,state,reasons,recheckAt:iso(recheck)});
 const unknown=reason=>answer('unknown',[reason]);
 if(row.state==='signin')return unknown('sign-in');
 if(!week)return unknown(Number.isSafeInteger(row.resetAt)&&row.resetAt<=now?'reset-pending':row.state==='signin'?'sign-in':!recent?'no-current-reading':'week-unknown');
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
 'not-tracked':'this provider is not being tracked','no-report':'open Pacer to update usage'
};
function plan(report,options={},now=Date.now()){
 const scope=options.model==='fable',mode=options.mode==='autonomous'?'autonomous':'interactive';
 const requested=scope?'Claude':names.includes(options.provider)?options.provider:null;
 const lock=scope||options.locked===true;
 const available=Array.isArray(options.available)?options.available:names;
 const usable=report?.version===1&&fresh(report.updatedAt,now)&&Array.isArray(report.accounts)&&
  report.accounts.length>0&&report.accounts.length<=names.length&&report.accounts.every(a=>names.includes(a?.name))&&
  new Set(report.accounts.map(a=>a.name)).size===report.accounts.length;
 const rows=usable?report.accounts:[];
 const prefs=preferences(report?.preferences,rows.map(a=>a.name));
 const workers=Math.min(within(options.workers,0,64,1),prefs.maxWorkers);
 const providers=rows.map(row=>evaluate(row,prefs,now,scope&&row.name==='Claude'));
 const eligible=n=>prefs.allowed.includes(n)&&available.includes(n)&&(!lock||n===requested);
 const candidates=providers.filter(p=>eligible(p.name)&&p.state==='ready')
  .sort((a,b)=>Math.min(b.weekLeft,b.session?.left??100)-Math.min(a.weekLeft,a.session?.left??100));
 const chosen=requested?providers.find(a=>a.name===requested):candidates[0]??providers.find(a=>eligible(a.name));
 const alternatives=candidates.filter(a=>a!==chosen).map(a=>a.name);
 const result={version:1,mode,requested,asOf:usable?iso(report.updatedAt):null,providers,
  alternatives,provider:chosen?.name??requested,action:'verify',workers:0,recheckAt:chosen?.recheckAt??null,
  reason:'no-report',message:'Open Pacer for a current reading before planning a batch.'};
 const finish=(action,message,count=0,reason=chosen?.reasons[0]??null)=>({...result,action,message,workers:count,reason});
 if(!usable)return result;
 if(!chosen)return finish('verify','Check the enabled providers in Pacer before delegating.',0,'not-tracked');
 if(!eligible(chosen.name))return finish('verify','Use only providers allowed for this task and in Pacer.',0,'excluded');
 const outside=chosen.reasons[0]==='daily-budget'&&chosen.budget===0&&chosen.todayLeft<0;
 const why=chosen.name+' — '+(outside?Math.abs(chosen.todayLeft)+'% of the week used outside the daily plan':reasons[chosen.reasons[0]]||'within plan')+'. ';
 if(chosen.state==='ready')return finish('proceed',why+'Recheck before the next batch.',workers);
 if(chosen.state==='unknown')return finish('verify',why+'Check Pacer before adding work.');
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
module.exports={plan,handoff,handoffOptions,handoffSettings,preferences,names,ageLimit,reasons};

(function(root,factory){if(typeof module==='object')module.exports=factory(require('./dashboard-state.js'),require('../strip/popup-insights.js'),require('./format.cjs'),require('../pace/wake-days.js'),require('./manual-resets.js'),require('./reading-history.js'));else root.fullscreenModel=factory(root.dashboardState,root.pacerInsights,root.stripFormat,root.wakeDays,root.manualResets,root.readingHistory);})(typeof window==='object'?window:globalThis,function(State,Insights,F,Wake,Manual,History){
 'use strict';
 const finite=n=>typeof n==='number'&&Number.isFinite(n),n=(v,d=1)=>!finite(v)?'—':v>0&&Number(v.toFixed(d))===0?'<'+(10**(-d)):Number(v.toFixed(d)).toString();
 function weekly(p){return p.windows.find(w=>p.name!=='Codex'?w.slot==='seven_day':w.limitId==='codex'&&Date.parse(w.resetAt)-Date.parse(w.startAt)>=6*86400000)||null;}
 function constraint(p,slot,label,now){const w=p.windows.find(w=>w.slot===slot),age=now-Date.parse(w?.observedAt),valid=w?.numeric&&finite(w.remaining)&&age>=0&&age<=15*60000&&now<Date.parse(w.resetAt),wake=valid&&slot==='seven_day_fable'?Wake.remaining(w.resetAt,w.fixed?.preferences,now):null;return {label,slot,available:!!valid,remaining:valid?w.remaining:null,amount:valid?n(w.remaining):null,reset:valid?F.countdown(w.resetAt,now):null,exactReset:valid?Wake.resetLabel(w.resetAt,w.fixed?.preferences):null,wakeDays:wake?.days??null,wakeAmount:wake?Wake.format(wake.days):null,exhausted:!!valid&&w.remaining<=0};}
 function pace(i){
  if(!i.available)return null;
  const result={title:'Recent rate unconfirmed',detail:'More usable observations are needed.',target:i.plan?{amount:i.nearReset?n(i.plan.perHour):n(i.plan.perDay),unit:i.nearReset?'pp / waking hour':'pp / '+(i.plan.weighted?'normal ':'')+n(i.plan.dayHours,0)+' waking hours'}:null};
  if(i.tone==='exhausted'){result.title='Weekly budget exhausted';result.detail='Wait for a confirmed new quota window.';result.target=null;return result;}
  if(i.measured?.rate===0){result.title='No change reported';result.detail='Rounded readings can hide small usage.';return result;}
  if(i.forecast){const f=i.forecast,u=i.uncertainty,t=i.plan?.averagePerHour??i.plan?.perHour,r=i.measured?.rate,straddles=finite(u)&&finite(r)&&finite(t)&&r-u<=t&&r+u>=t;
   if(straddles){result.title='Recent pace uncertain';result.detail='Rounded readings blur the reset average.';}
   else if(f.state==='early'){result.title='Recent pace is fast';result.detail=f.leadHours<1?'If continued: could reach zero close to reset.':'If continued: could run out '+n(f.leadHours)+' waking hours early.';}
   else if(f.state==='leftover'){result.title='Recent pace is slow';result.detail='If continued: about '+n(f.left,0)+'% unused at reset.';}
   else{result.title='Recent pace near target';result.detail='If continued: near zero at reset.';}
  }else if(!i.plan){result.title='No waking hours before reset';result.detail='Quiet-hour usage still counts.';}
  return result;
 }
 function view(input,now=Date.now()){
  const p=State.current(input,now),w=weekly(p),i=Insights.summarize(p,w,now),constraints=p.name==='Gemini'?(p.windows.some(w=>w.slot==='five_hour')?[constraint(p,'five_hour','5-hour limit',now)]:[]):p.name==='Claude'?[constraint(p,'five_hour','5-hour limit',now),constraint(p,'seven_day_fable','Fable limit',now)]:[];
  const unavailable={stale:'Reading out of date',paused:'Collection paused',reset:'Waiting for reset reading',offline:'Local pacer unavailable',error:'Collector needs attention',cached:'Cached reading only',unavailable:'Reading unconfirmed',unknown:'Reading unconfirmed'};
  const r={name:p.name,available:i.available,status:i.status,tone:'unknown',headline:unavailable[i.status]||'Waiting for a weekly reading',hero:{label:'Today’s saved plan',amount:null,unit:'',value:null},usedToday:null,allocation:null,dailyRate:null,baseline:null,week:null,pace:null,constraints,freshness:i.freshness,reason:i.message};
  r.manualResets=Manual.current(p.manualResets,now);
  const collection=History.label(p,now);if(collection)r.freshness=collection.text;
  const needsSignIn=p.name!=='Codex'&&p.collection?.actionRequired==='sign-in',signInReason=p.name==='Gemini'?'Open Settings and sign in with Google.':'Open Claude Code and run /login with your Claude subscription. Pacer retries automatically every five minutes.';
  if(needsSignIn){r.headline=p.name+' sign-in required';r.reason=signInReason;}
  if(!i.available){
   const saved=w?.lastKnown;if(!saved)return r;
   r.historical=true;r.headline=needsSignIn?p.name+' sign-in required':'Last successful reading';r.reason=needsSignIn?signInReason:i.message;
   const b=saved.budget,wake=now<Date.parse(saved.resetAt)?Wake.remaining(saved.resetAt,saved.fixed?.preferences,now):null;
   if(b?.status==='budget'&&finite(b.today)){r.hero={label:'Saved daily balance',amount:F.amount(b.today),unit:'pp',value:b.today};if(finite(b.usedToday)&&finite(b.allocation)){r.usedToday={amount:F.used(b.usedToday),value:b.usedToday};r.allocation={amount:F.amount(b.allocation),value:b.allocation};}}
   r.week={remaining:saved.remaining,amount:n(saved.remaining),label:'Last week remaining',wakeDays:wake?.days??null,wakeAmount:wake?Wake.format(wake.days):null,dayHours:wake?.dayHours??null,reset:Wake.resetLabel(saved.resetAt,saved.fixed?.preferences)};
   r.baseline=needsSignIn?signInReason:'Saved values; current guidance unavailable.';
   r.constraints=r.constraints.map(c=>{const old=p.windows.find(w=>w.slot===c.slot)?.lastKnown;return !c.available&&old&&finite(old.remaining)?{...c,historical:true,remaining:old.remaining,amount:n(old.remaining)}:c;});
   return r;
  }
  const wake=Wake.remaining(w.resetAt,w.fixed?.preferences,now);
  r.week={remaining:w.remaining,amount:n(w.remaining),label:'Week remaining',wakeDays:wake?.days??null,wakeAmount:wake?Wake.format(wake.days):null,dayHours:wake?.dayHours??null,reset:Wake.resetLabel(w.resetAt,w.fixed?.preferences)};r.pace=pace(i);r.tone='ready';r.reason="Today's plan is a guide; provider limits still apply.";
  const d=i.daily,b=w.budget;
  if(d?.state!=='unknown'&&d){r.hero={label:'Left in today’s plan',amount:F.amount(b.today),unit:'pp',value:b.today};r.usedToday={amount:F.used(b.usedToday),value:b.usedToday};r.allocation={amount:F.amount(b.allocation),value:b.allocation};r.headline=d.state==='over'?'Today’s saved plan exceeded':d.state==='spent'?'Today’s saved plan used up':'Room in today’s saved plan';r.tone=d.state==='over'?'over':d.state==='spent'?'spent':'ready';
   if(d.state==='over'||d.state==='spent')r.reason='Extra use draws from weekly budget.';
   if(d.state==='within'&&finite(d.catchup)&&finite(d.hours)&&d.hours>0)r.dailyRate={amount:n(d.catchup),unit:'pp / waking hour'};
   if(/first|reconstruct|estimat|infer/i.test(d.basis||''))r.baseline='Estimated daily baseline';
  }else{r.headline='Today’s plan unconfirmed';r.reason='A saved daily baseline is missing. Consumption is unknown.';}
  if(b.weekdayPlanning){r.baseline=(r.baseline?r.baseline+' · ':'')+(['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(b.weekdayPlanning.day+'T12:00:00Z').getUTCDay()])+' '+Math.round(b.weekdayPlanning.dayWeight*100)+'% plan';}
  if(w.remaining<=0){r.headline='Weekly budget exhausted';r.tone='blocked';r.hero={label:'Week remaining',amount:n(w.remaining),unit:'%',value:w.remaining};r.dailyRate=null;r.reason='A daily plan cannot create provider budget.';}
  if(constraints.some(c=>c.exhausted)){r.tone='limited';r.dailyRate=null;if(w.remaining>0)r.headline=constraints.every(c=>c.exhausted)?'Session and Fable limits reached':constraints.find(c=>c.exhausted).slot==='five_hour'?'5-hour limit reported exhausted':'Fable limit reported exhausted';r.reason=p.sourceDetails?.extraUsageEnabled===true?'Extra usage reported on · check the existing pacer.':'A separate provider limit still applies.';}
  else if(constraints.some(c=>!c.available)&&w.remaining>0){r.dailyRate=null;if(d?.state==='within'){r.headline='Plan room; limits unconfirmed';r.tone='caution';}r.reason='Separate limits unconfirmed · check the existing pacer.';}
  return r;
 }
 return {view,weekly,pace};
});

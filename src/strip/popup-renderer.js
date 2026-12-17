'use strict';
window.fullPacerDashboard=(()=>{
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),n=(v,d=1)=>Number.isFinite(v)?v.toFixed(d):'Not available';
 function date(value,timeOnly=false){
  if(value==null||!Number.isFinite(new Date(value).getTime()))return timeOnly?'unconfirmed':'Not reported';
  const options={timeZone:last?.schedule?.timezone||'America/Los_Angeles',hour:'numeric',minute:'2-digit',timeZoneName:'short'};
  if(!timeOnly)Object.assign(options,{month:'short',day:'numeric'});
  try{return new Date(value).toLocaleString('en-US',options);}
  catch{return new Date(value).toUTCString();}
 }
 const clock=v=>date(v,true);
 const resetTime=w=>window.wakeDays.resetLabel(w.resetAt,last?.schedule?.timezone?last.schedule:w.fixed?.preferences);
 const details=(id,title,body,kind='')=>'<details class="explain-detail '+kind+'" data-detail="'+esc(id)+'"><summary data-focus-key="'+esc(id)+'-summary">'+esc(title)+'</summary><div class="explain-detail-body">'+body+'</div></details>';
 const value=(key,raw,visible)=>'<span data-metric="'+key+'" data-source-value="'+esc(raw??'')+'">'+esc(visible)+'</span>';
 const facts=rows=>'<dl class="explain-facts">'+rows.map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+v+'</dd></div>').join('')+'</dl>';
 const selected={},plans={},signatures={};
 const markup=new Map();
 let last=null,displayed=null,pending=null,activeProvider=null,editing=false,drawing=false;
 function transition(p){
  return JSON.stringify([window.manualResets.current(p.manualResets).status,
   p.windows.map(w=>[w.key,w.numeric,w.status,w.resetAt,Date.now()>=Date.parse(w.resetAt),
    w.budget.status,w.budget.day,w.budget.allocationAt,w.budget.periodEnd])]);
 }
 function label(p,w){if(p.name!=='Codex')return ({seven_day:'Weekly account plan',five_hour:'Five-hour session context',seven_day_fable:'Fable model context'}[w.slot]||w.label);const duration=Date.parse(w.resetAt)-Date.parse(w.startAt);return duration>=6*86400000?'Weekly plan'+(w.limitId!=='codex'?' · '+w.label:''):w.label+' · '+Math.round(duration/3600000)+'-hour window';}
 const hour=h=>h===0||h===24?'midnight':h===12?'noon':(h>12?h-12:h)+(h>=12?' p.m.':' a.m.'),zone=z=>({'America/Los_Angeles':'Pacific time','America/New_York':'New York time','Etc/UTC':'UTC','UTC':'UTC'}[z]||z);
 const planKey=(p,w)=>p.name+'|'+w.key+'|'+w.resetAt;
 function scenarioText(s){if(!s)return 'A confirmed balance and waking-hour schedule are needed.';if(s.state==='no-planned-use')return 'With no planned use, this window’s balance would be unused at reset.';if(s.state==='early')return s.leadHours<1?'This plan would use the balance about '+Math.round(s.leadHours*60)+' waking minutes before reset.':'This plan would use the balance about '+n(s.leadHours)+' waking hours before reset.';if(s.state==='at-reset'||s.left<.5)return 'This plan would use approximately the whole balance by reset.';return 'This plan would leave about '+Math.round(s.left)+'% of this window unused at reset.';}
 function exploration(p,w,i){if(!i.plan)return '';const state=plans[planKey(p,w)],rate=state?.value??i.plan.averagePerDay*(state?.factor??1),key=planKey(p,w),s=window.pacerInsights.scenario(w,rate),inputHours=i.plan.hours<i.plan.dayHours?1:i.plan.dayHours,inputRate=rate*inputHours/i.plan.dayHours;return details(key+'-try','Try a different planned pace','<p>Change a future plan to see the arithmetic. This does not change your account, morning allocation, or collection settings.</p><div class="plan-presets" role="group" aria-label="Planned pace presets">'+[[.5,'Half the target'],[1,'To reach zero'],[2,'Twice the target']].map(([f,t])=>'<button class="dash-button secondary" data-plan-preset="'+f+'" data-provider-name="'+p.name+'" data-focus-key="'+esc(key)+'-preset-'+f+'">'+t+'</button>').join('')+'</div><label class="plan-input">Planned budget points per '+(inputHours===1?'waking hour':n(inputHours,0)+' waking hours')+'<input type="number" min="0" step="0.1" inputmode="decimal" value="'+(Number.isFinite(inputRate)?n(inputRate):'')+'" data-input-hours="'+inputHours+'" data-plan-provider="'+p.name+'" data-focus-key="'+esc(key)+'-rate"></label><p class="plan-result" aria-live="polite" data-plan-result="'+p.name+'">'+esc(Number.isFinite(rate)&&rate>=0?scenarioText(s):'Enter a nonnegative planned rate.')+'</p><p class="explain-note">A constant-rate scenario, not a prediction. Bursts and rounded readings can change the outcome.</p>','plan-explore');}
 function compare(i){
  const hourly=i.plan.hours<i.plan.dayHours,target=hourly?i.plan.averagePerHour:i.plan.averagePerDay,observed=hourly?i.measured?.rate:i.measured?.perDay,max=Math.max(target,observed||0,1),rows=[...(i.measured?[{label:'Observed interval',v:observed}]:[]),{label:'To reach zero at reset',v:target}];
  const period=hourly?'per waking hour':'per '+n(i.plan.dayHours,0)+' waking hours',time=hourly?(i.plan.hours<1?Math.round(i.plan.hours*60)+' waking minutes':n(i.plan.hours)+' waking hours'):n(i.plan.wakingDays)+' waking days';
  return '<div class="rate-comparison">'+rows.map(r=>'<div class="rate-row"><div><span>'+r.label+'</span><strong>'+((r.label==='Observed interval'&&r.v===0)?'<span class="flat-reading">No reported change</span>':n(r.v)+' <small>points</small>')+'</strong></div><progress max="'+max+'" value="'+Math.min(max,r.v)+'" aria-label="'+r.label+' in budget points '+period+'"></progress></div>').join('')+'</div><p class="explain-note">'+(i.measured?'Both rates are ':'The target is shown ')+period+'. This is the constant-rate average from now to reset.</p>';
 }
 function rateSection(p,w,i){
  if(!i.plan)return '<section class="insight-section"><h3>From now to reset</h3><p>'+esc(i.message)+'</p></section>';
  const schedule=i.plan.preferences,m=i.measured;
  let evidence=(i.plan.weighted?'<p>Weekday plan: Your chosen weekday shares are normalized over the remaining reset horizon. Normal-day target: '+n(i.plan.perDay)+' points per '+n(i.plan.dayHours,0)+' waking hours. The rate comparison and exploration below describe a constant-rate scenario.</p>':'')+'<p>The target divides the window balance by the scheduled waking hours left. It adapts from now until reset; the morning allocation stays fixed.</p>'+facts([['Remaining-window target',value('target-rate',i.plan.averagePerHour,n(i.plan.averagePerHour,3)+' budget points / waking hour')],['Observed interval rate',m?value('measured-rate',m.rate,n(m.rate,3)+' points / waking hour'):'Not yet usable'],['Source multiplier',value('pace',w.adaptive?.label,w.adaptive?.label||w.adaptive?.status||'unknown')],['Measured change / duration',m?esc(n(m.change,0)+' reported points over '+n(m.hours)+' waking hours · '+m.samples+' readings'):'Not available'],['Interval',m?esc(date(m.from)+' to '+date(m.to)):'Not available']]);
  if(m)evidence+='<p>'+esc(m.note||'Uses the source’s measured interval.')+'</p><p>The interval may begin before the daily allocation. Its change can differ from Used today, which starts at that saved baseline.</p>';else evidence+='<p>'+esc(w.adaptive?.reason||'The source has no usable burn interval yet.')+'</p>';
  evidence+='<p>'+esc(m?.uncertaintyNote||'Sparse observations can miss short bursts and quiet periods.')+'</p>'+(i.uncertainty!==null?'<p>The source’s one-point granularity assumption corresponds to about '+n(i.uncertainty,3)+' points per waking hour of rate uncertainty. This is not a confidence interval.</p>':'');
  return '<section class="insight-section"><div class="section-label">FROM NOW TO RESET</div><h3>Plan the remaining budget</h3>'+compare(i)+''+(i.nearReset?'<div class="precision-note"><b>Reset is close.</b> Rounded readings make exact depletion timing especially sensitive. Treat this as a planning guide.</div>':'')+'<p class="explain-note">The plan counts '+esc(hour(schedule.startHour))+'–'+esc(hour(schedule.endHour))+' '+esc(zone(schedule.timezone))+'. Actual overnight use still counts.</p>'+details(planKey(p,w)+'-rate','Why these rates differ & how sure they are',evidence)+exploration(p,w,i)+'</section>';
 }
 function dailySection(p,w,i){
  const d=i.daily;if(!d)return '';const b=w.budget;let body='<p>'+esc(d.explanation)+'</p>';
  if(d.state!=='unknown'){
   if(b.weekdayPlanning)body+='<p class="explain-note">Your chosen weekday shares are normalized within this weekly reset horizon. This plan uses the same saved morning baseline; observed usage is deducted once.</p>';
   body+='<p class="morning-allocation">'+value('allocation',d.allocation,'About '+n(d.allocation)+' budget points')+(b.weekdayPlanning?' calculated from the ':' set at ')+esc(clock(d.at))+(b.weekdayPlanning?' morning baseline.':'.')+'</p>';
   if(b.basis?.includes('estimate'))body+='<p class="explain-note"><b>First-reading estimate.</b> The source saved this plan from its first available reading. Use before that baseline may be unobserved.</p>';else if(b.basis?.includes('reconstructed'))body+='<p class="explain-note">The source reconstructed the morning baseline from surrounding readings.</p>';
   if(d.catchup!==null&&d.hours>0)body+='<p>To use today’s remaining budget, plan for roughly <b>'+value('catchup',d.catchup,n(d.catchup)+' points per waking hour')+'</b> over the remaining '+n(d.hours)+' waking hours.</p>';
   body+='<p class="explain-note">This is today’s fixed plan. The target above answers a different question: spreading the balance from now until reset.</p>';
  }
  const evidence=facts([...(b.weekdayPlanning?[["Original source allocation",n(b.weekdayPlanning.sourceAllocation)+" points"],["Weekday-weighted allocation",n(b.allocation)+" points"]]:[]),['Budget day',esc(b.day||'Unconfirmed')],['Baseline time',esc(date(b.allocationAt))],['Budget day ends',esc(date(b.periodEnd))],['Baseline method',esc(b.basis||'No saved baseline')],['Baseline quota used',Number.isFinite(b.baselineUsed)?n(b.baselineUsed,0)+'%':'Not available']])+'<p>'+esc(b.basis?.includes('reconstructed')?'The morning baseline was reconstructed from surrounding readings, not observed at the exact starting instant.':b.basis?.includes('estimate')?'The source estimated a baseline from the first available reading. Unobserved use can limit its accuracy.':'The saved baseline determines the fixed allocation.')+'</p><ul>'+b.baselineSources.map(r=>'<li>'+esc(date(r.at))+' · '+n(r.used,0)+'% reported used</li>').join('')+'</ul>';
  return '<section class="insight-section daily-explanation '+d.state+'"><div class="section-label">FIXED PLAN FOR TODAY</div><h3>'+esc(d.title)+'</h3>'+body+details(planKey(p,w)+'-morning','How today’s plan was set',evidence)+'</section>';
 }
 function historyGuideDescription(w){const v=window.PacerUsageGuide.history(w),hit=window.PacerUsageGuide.intersection(v);return hit?window.PacerUsageGuide.labels(v,hit).full:'No confirmed current report is available for the guide.';}
 function historyGuide(w,max,width=520){const v=window.PacerUsageGuide.history(w),left=25,right=490,top=30,bottom=150;return window.PacerUsageGuide.annotation(v,{left,right,top,bottom,font:12*Math.max(1,520/width),markerRadius:4*Math.max(1,520/width),x:at=>left+(at-v.start)/(v.end-v.start)*(right-left),y:used=>bottom-120*used/max,actualX:v.latest?left+(right-left)*v.latest.axisX:null,idealX:(at,used)=>left+(right-left)*used/100});}
 function refreshHistoryGuides(){for(const svg of document.querySelectorAll('[data-history-guide-key]')){if(svg.clientWidth<=0)continue;const p=(displayed||last)?.dashboard?.find(p=>p.name===svg.closest('[data-provider]')?.dataset.provider),current=p&&window.dashboardState.current(p),w=current?.windows.find(w=>w.key===svg.dataset.historyGuideKey);if(!w)continue;svg.querySelector('.usage-guide')?.remove();svg.insertAdjacentHTML('beforeend',historyGuide(w,Math.max(100,...w.chart.map(r=>r.used)),svg.clientWidth));}}
 function history(p,w,i){let body='<p>'+esc(i.comparison?.sentence||'An evenly spread window comparison is unavailable.')+'</p><p>This describes total use since the window began. It is separate from the recent interval used in the summary.'+(!w.numeric?' These saved observations are historical; current guidance is unavailable.':'')+'</p>';
  if(w.chart.length){const weighted=w.chartAxis==='weighted waking time',max=Math.max(100,...w.chart.map(r=>r.used)),y=v=>(150-120*v/max).toFixed(1),points=w.chart.map(r=>(25+465*r.x).toFixed(1)+','+y(r.used)).join(' ');body+='<figure class="history-chart"><svg viewBox="0 0 520 185" data-history-guide-key="'+esc(w.key)+'" role="img" aria-label="Saved cumulative usage compared with its waking-hour planning allocation. '+esc(historyGuideDescription(w))+'"><path d="M25 25V150H490" stroke="#9aa8ba" fill="none"/><path class="history-ideal" d="M25 150L490 '+y(100)+'" stroke="#64748b" stroke-dasharray="7 5" stroke-width="2" fill="none"/><polyline class="history-actual" points="'+points+'" stroke="#172133" stroke-width="3" fill="none"/><text x="25" y="175">Window start</text><text x="450" y="175">Reset</text><text x="30" y="20">'+n(max,0)+'% used</text>'+historyGuide(w,max)+'</svg><figcaption>Solid: reported use. Dashed: '+(weighted?'weekday-weighted plan (horizontal progress is weighted waking time). ':'even use across waking hours. ')+w.historyCount+' saved observations'+(!w.numeric?'; historical only.':'.')+'</figcaption></figure>';}
  if(p.name==='Codex')body+='<table><thead><tr><th>Captured</th><th>Used</th><th>Window reset</th></tr></thead><tbody>'+w.history.map(r=>'<tr><td>'+esc(date(r.at))+'</td><td>'+n(r.used,0)+'%</td><td>'+esc(date(r.reset))+'</td></tr>').join('')+'</tbody></table>';
  const f=w.fixed;if(f)body+=details(planKey(p,w)+'-alternate','Inspect the source’s alternate estimate',facts([['Rate basis',esc(f.rateBasis)],['Original projection',Number.isFinite(f.projection)?esc(date(f.projection)):'No finite estimate'],[f.weekdayPlanning?'Calendar / weighted plan elapsed':'Calendar / waking time elapsed',n(f.calendarElapsedPercent)+'% / '+n(f.elapsedPercent)+'%']])+'<p>This estimate can use a different part of the history and may disagree with the recent interval. A date after reset is only a mathematical extension; the old quota cannot continue through its reset.</p>');
  return details(planKey(p,w)+'-history','How this window got here'+(p.name==='Codex'?' · history & chart':''),body,'history-detail');
 }
 const geminiSettings='<button class="dash-button" data-open-source="gemini" data-focus-key="gemini-source-button">Connection settings</button>';
 function source(p,w){
  if(p.name==='Gemini'){
   const action=p.collection?.actionRequired==='sign-in'?'':geminiSettings;
   return details('Gemini-source','Reading reliability & source controls','Google Antigravity CLI reports account usage. '+action,'source-detail');
  }
  const s=p.sourceDetails,c=p.settings||{},bool=v=>v===true?'On':v===false?'Off':'Not reported';let body=facts([['Local collection mode',esc(p.mode||'No local source')],['Last successful reading',esc(date(w?.observedAt||p.observedAt))],['Existing reader checks',esc('Every '+p.refreshMinutes+' minutes')],['Provider fetch time',esc(date(s?.providerFetchedAt))]])+'<p>'+esc(p.name==='Claude'?'The official screen reports whole percentage points. The provider’s fetch time and the delay before updates appear in the desktop app are unavailable.':'The source reads the official Codex quota interface. Rounded percentages and sampled intervals cannot reveal every usage burst.')+'</p>';
  if(w)body+=facts([['Window start',esc(date(w.startAt))],['Start basis',w.startInferred?'Inferred by the source; elapsed-window comparisons inherit this assumption.':'Reported by the source']]);
  if(s)body+=facts([['Reader status',esc(s.readerState+' '+s.readerReason)],['Desktop propagation',s.desktopVerified?'Verified by source':'Not verified'],['Extra usage',esc(bool(s.extraUsageEnabled))]]);
  if(p.name==='Claude'){const f=p.windows.find(v=>v.slot==='seven_day_fable'),fresh=f?.numeric&&Date.now()>=Date.parse(f.observedAt)&&Date.now()-Date.parse(f.observedAt)<=15*60000&&Date.now()<Date.parse(f.resetAt);body+=facts([['Separate Fable model balance',fresh?'<span data-constraint="seven_day_fable" data-source-value="'+esc(f.remaining)+'">'+n(f.remaining,0)+'% remaining in its own window</span>':'No current confirmed model balance']])+'<p>Each model or session limit has its own balance. A positive weekly balance cannot cancel a separate exhausted limit.</p>';}
  if(p.reason)body+='<p class="source-problem">'+esc(p.reason)+'</p>';if(w?.reason)body+='<p>'+esc(w.reason)+'</p>';
  if(p.name==='Codex')body+=details('codex-notifications','Existing notification preferences',facts([['Notifications',esc(bool(c.enabled))],['Ahead / exhaustion / reset',esc([c.ahead,c.nearExhaustion,c.reset].map(bool).join(' / '))],['Threshold / cooldown',esc(c.nearPercent+'% / '+c.cooldownMinutes+' minutes')]]));if(w?.notes?.length)body+='<ul>'+w.notes.map(t=>'<li>'+esc(t)+'</li>').join('')+'</ul>';if(p.notices.length)body+='<ul>'+p.notices.slice(-3).map(t=>'<li><b>'+esc(t.title)+'</b> '+esc(t.text)+'</li>').join('')+'</ul>';
  return details(p.name+'-source','Reading reliability & source controls',body+'<button class="dash-button secondary" data-open-source="'+p.name.toLowerCase()+'" data-focus-key="'+p.name+'-source-button">Open '+p.name+' source controls</button>','source-detail');
 }

 function amount(v,digits=2){
  if(!Number.isFinite(v))return 'Unconfirmed';
  const unit=10**(-digits);
  if(v!==0&&Math.abs(v)<unit/2)return (v<0?'−':'')+'<'+unit;
  return v.toFixed(digits);
 }
 function balance(v){
  if(!Number.isFinite(v))return 'Unconfirmed';
  if(v>0&&v<.005)return '<0.01%';
  if(v<100&&v>=99.995)return '>99.99%';
  return Number(v.toFixed(2))+'%';
 }
 function dailySummary(w){
  const b=w.budget;
  const available=b.status==='budget'&&Number.isFinite(b.today);
  const field=(key,label,raw)=>{
   const confirmed=Number.isFinite(raw);
   return '<div><p>'+label+'</p><strong class="'+(!confirmed?'unknown':raw<0?'over':'')+'">'+
    value(key,raw,confirmed?amount(Math.abs(raw)):'Unconfirmed')+(confirmed?' <small>pts</small>':'')+'</strong></div>';
  };
  return '<section class="allowance-summary" aria-label="Today’s budget">'+
   field('today',available&&b.today<0?'Over today':'Left today',available?b.today:null)+
   field('used-today','Used today',available?b.usedToday:null)+'</section>';
 }
 function weeklySummary(p,w){
  const wake=window.wakeDays.remaining(w.resetAt,w.fixed?.preferences);
  const definition=wake?'1 wake-day = '+wake.dayHours+' scheduled hours, '+hour(wake.preferences.startHour)+'–'+hour(wake.preferences.endHour)+' '+zone(wake.preferences.timezone)+'.':'The waking schedule is unconfirmed.';
  return '<section class="wake-summary" aria-label="Weekly budget and reset">'+
   '<div class="wake-balance"><p>Week left</p><b>'+value('window-left',w.remaining,balance(w.remaining))+'</b></div>'+
   '<div><p>Wake-days left</p><strong class="wake-count" data-wake-provider="'+p.name+'" data-wake-key="'+esc(w.key)+'" data-metric="wake-days" data-source-value="'+esc(wake?.days??'')+'">'+esc(wake?window.wakeDays.format(wake.days):'Unconfirmed')+'</strong></div>'+
   '<p class="wake-reset">Resets '+esc(resetTime(w))+'</p>'+
   '<p class="wake-definition">'+esc(definition)+'</p></section>';
 }
 function limits(p){
  const rows=[];
  for(const w of p.windows){
   const session=w.slot==='five_hour',fable=w.slot==='seven_day_fable';
   const short=p.name==='Codex'&&Date.parse(w.resetAt)-Date.parse(w.startAt)<6*86400000;
   if(!session&&!fable&&!short)continue;
   const name=fable?'Fable weekly':session||Date.parse(w.resetAt)-Date.parse(w.startAt)===5*3600000?'5-hour limit':label(p,w);
   const current=w.numeric&&Number.isFinite(w.remaining);
   const when=current?resetTime(w):'';
   rows.push('<div><dt>'+esc(name)+'</dt><dd><strong>'+
    (current?esc(balance(w.remaining))+' left':w.status==='reset'?'Window ended':'Unconfirmed')+'</strong>'+
    (when?'<small>Resets '+esc(when)+'</small>':'')+'</dd></div>');
  }
  return rows.length?'<dl class="limit-list">'+rows.join('')+'</dl>':'';
 }
 function savedSummary(saved){
  const b=saved.budget;
  const rows=[['Saved window balance',value('last-week',saved.remaining,balance(saved.remaining))]];
  if(b?.status==='budget'&&Number.isFinite(b.today)){
   rows.push(['Saved daily balance',value('last-today',b.today,amount(b.today)+' pts')]);
   if(Number.isFinite(b.usedToday))rows.push(['Saved used today',value('last-used',b.usedToday,amount(b.usedToday)+' pts')]);
  }
  const ended=Date.now()>=Date.parse(saved.resetAt);
  return '<section class="last-reading" data-historical="true"><h3>Last successful reading</h3><p>'+
   (ended?'Previous window ended. ':'')+'Captured '+esc(date(saved.observedAt))+'. Current guidance is unavailable.</p>'+
   facts(rows)+'<p>Saved reset time · '+esc(resetTime(saved))+'</p></section>';
 }
 function manualSummary(p){
  const r=window.manualResets.current(p.manualResets);
  const credits=r.credits.map(credit=>{
   const expiry=Number.isSafeInteger(credit.expiresAt)?'Expires '+date(credit.expiresAt*1000):'';
   return [credit.title,credit.description,expiry].filter(Boolean).map(esc).join(' · ');
  }).filter(Boolean);
  return '<details class="manual-reset-section explain-detail" data-detail="'+p.name+'-banked"><summary data-focus-key="'+p.name+'-banked-summary">Banked resets <strong data-manual-reset-provider="'+p.name+'" data-manual-status="'+esc(r.status)+'" data-manual-count="'+esc(r.remaining??'')+'" aria-label="'+esc(r.aria)+'">'+esc(r.text)+'</strong></summary>'+
   '<p class="manual-reset-note">'+esc(r.reason)+'</p>'+(credits.length?'<ul>'+credits.map(c=>'<li>'+c+'</li>').join('')+'</ul>':'')+'</details>';
 }
 function provider(p){
  const w=p.windows.find(w=>w.key===selected[p.name])||p.windows.find(w=>p.name!=='Codex'?w.slot==='seven_day':w.limitId==='codex'&&Date.parse(w.resetAt)-Date.parse(w.startAt)>=6*86400000)||p.windows[0];
  if(w)selected[p.name]=w.key;
  const i=window.pacerInsights.summarize(p,w),collection=window.readingHistory.label(p);
  const weekly=w&&Date.parse(w.resetAt)-Date.parse(w.startAt)>=6*86400000;
  let html='<article class="provider-panel" id="explain-'+p.name+'" data-provider="'+p.name+'" data-active="'+(activeProvider===p.name)+'" data-window-key="'+esc(w?.key)+'"><header class="provider-heading"><div><h2><svg class="provider-mark" aria-hidden="true"><use href="#mark-'+p.name.toLowerCase()+'"></use></svg>'+p.name+'</h2><span class="provider-scope">'+esc(w?label(p,w):'Account context')+'</span></div><span data-reading-provider="'+p.name+'" data-observed-at="'+esc(w?.observedAt||p.observedAt||'')+'" class="reading-state '+(i.available?'':'unconfirmed')+'">'+esc(collection?.text||i.freshness)+'</span>'+window.PacerChecks.html(p.name,last?.checks)+'</header><div class="provider-body">';
  const signIn=p.collection?.actionRequired==='sign-in';
  if(signIn){
   const guidance=p.name==='Gemini'?'Sign in with Google in Settings, then check Gemini again.':
    p.name==='Claude'?'Open Claude Code, run /login, then check Claude again.':'Sign in to your account, then check again.';
   html+='<aside class="model-warning"><strong>Sign in to '+esc(p.name)+'</strong><p>'+guidance+'</p>'+
    (p.name==='Gemini'?geminiSettings:'')+'</aside>';
  }
  if(i.warning){
   const explanation=i.warning.kind==='session'?'The five-hour limit applies even when weekly budget remains.':i.warning.text;
   html+='<aside class="model-warning"><strong>'+esc(i.warning.title)+'</strong><p>'+esc(explanation)+'</p></aside>';
  }
  if(i.available&&weekly){
   if(w.slot!=='seven_day_fable')html+=dailySummary(w);
   html+=weeklySummary(p,w);
  }else if(!i.available&&w?.lastKnown)html+=savedSummary(w.lastKnown);
  html+=limits(p)+manualSummary(p);
  if(!signIn)html+='<section class="insight-hero '+i.tone+'"><h3>'+esc(i.headline)+'</h3><p>'+esc(i.message)+'</p>'+(i.available&&i.comparison?'<p class="window-context">'+esc(i.comparison.sentence)+(i.measured?.rate===0&&i.comparison.gap>1?' Recent flat readings do not undo that earlier use.':'')+'</p>':'')+'</section>';
  if(w&&i.available)html+=rateSection(p,w,i)+dailySection(p,w,i)+history(p,w,i);if(w&&!i.available&&w.history.length)html+=history(p,w,i);
  if(p.windows.length>1)html+=details(p.name+'-windows','Other quota windows','<p>The main view explains the weekly account plan. Other windows have their own constraints.</p><label class="window-choice">Explain this window<select data-window-provider="'+p.name+'" data-focus-key="'+p.name+'-window">'+p.windows.map(v=>'<option value="'+esc(v.key)+'"'+(v.key===w?.key?' selected':'')+'>'+esc(label(p,v))+'</option>').join('')+'</select></label>');
  return html+source(p,w)+'<p class="provider-footnote">'+(i.available?'Future use can differ from the average shown here.':w?.lastKnown?'Saved readings are historical.':'Waiting for the first confirmed reading.')+'</p></div></article>';
 }

 const root=document.getElementById('full-dashboard');
 const area=document.getElementById('dashboard-providers');
 const tablist=root.querySelector('.provider-switch');
 const tabs=[...tablist.querySelectorAll('[data-provider-tab]')];
 const isOpen=state=>state?.expanded&&state.detailsOpen!==false;
 const editingInput=()=>document.activeElement?.matches('input,select,textarea')&&area.contains(document.activeElement);

 function updateEditing(){
  if(drawing)return;
  const value=!!(isOpen(last)&&editingInput());
  if(editing===value)return;
  editing=value;
  window.pacerStrip.action(editing?'editing-start':'editing-end');
 }
 function syncTabs(){
  const tabbed=!!tablist.offsetWidth;
  const moveFocus=!tabbed&&tablist.contains(document.activeElement);
  for(const tab of tabs){
   const active=tab.dataset.providerTab===activeProvider;
   tab.setAttribute('aria-selected',String(active));
   tab.tabIndex=active&&!tab.hidden?0:-1;
   const panel=document.getElementById(tab.getAttribute('aria-controls'));
   if(!panel)continue;
   panel.dataset.active=String(active);
   if(tabbed){
    panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-labelledby',tab.id);
   }else{
    panel.removeAttribute('role');
    panel.removeAttribute('aria-labelledby');
   }
  }
  if(moveFocus){
   const panel=document.getElementById('explain-'+activeProvider);
   (panel?.querySelector('summary')||document.getElementById('dash-back')).focus();
  }
 }
 function selectTab(tab){
  if(!tab||tab.hidden)return;
  activeProvider=tab.dataset.providerTab;
  syncTabs();
  area.scrollTop=0;
  tab.focus({preventScroll:true});
  refreshHistoryGuides();
 }
 tablist.addEventListener('click',event=>selectTab(event.target.closest('[data-provider-tab]')));
 tablist.addEventListener('keydown',event=>{
  const enabled=tabs.filter(tab=>!tab.hidden),at=enabled.indexOf(event.target);
  if(at<0)return;
  const next={ArrowLeft:(at+enabled.length-1)%enabled.length,ArrowRight:(at+1)%enabled.length,Home:0,End:enabled.length-1}[event.key];
  if(next===undefined)return;
  event.preventDefault();
  if(!last.dashboardManual&&!event.repeat)window.pacerStrip.action('dashboard-keyboard');
  selectTab(enabled[next]);
 });
 window.addEventListener('resize',()=>{
  if(!isOpen(last))return;
  syncTabs();
  refreshHistoryGuides();
 });

 // Replacing a pressed control before pointerup cancels its click. Keep only
 // that provider's current panel through release or the end of an edit.
 const updateRefresh=window.PacerChecks.bind(document.getElementById('dash-refresh'),()=>window.pacerStrip.action('check-all'));
 function render(next,force=false){
  last=next;
  if(!isOpen(next)){
   pending=null;
   if(next.expanded)release({type:'blur'});
   if(editingInput())document.activeElement.blur();
   updateEditing();
   return;
  }
  updateRefresh(next);
  const providers=next.dashboard||[],names=providers.map(p=>p.name);
  const focused=document.activeElement,focusKey=focused?.dataset.focusKey;
  const focusedProvider=focused?.closest('.provider-panel')?.dataset.provider||focused?.dataset.providerTab;
  const editingName=!force&&editingInput()?focusedProvider:null;
  const providerRemoved=focusedProvider&&!names.includes(focusedProvider);
  const oldActive=activeProvider;
  if(!names.includes(activeProvider))activeProvider=names[0];
  const scroll=oldActive===activeProvider?area.scrollTop:0;
  root.dataset.providers=String(names.length);
  for(const tab of tabs)tab.hidden=!names.includes(tab.dataset.providerTab);
  document.getElementById('dash-keep').setAttribute('aria-pressed',String(!!next.dashboardManual));
  document.getElementById('dash-pin').setAttribute('aria-pressed',String(!!next.alwaysOnTop));
  document.getElementById('dash-behavior').textContent=next.dashboardManual?'Kept open · Esc closes details':'Move away to close details';
  drawing=true;
  pending=null;
  const shown=[];
  try{
   for(const panel of area.querySelectorAll('.provider-panel')){
    const name=panel.dataset.provider;
    if(!names.includes(name)){
     panel.remove();markup.delete(name);delete selected[name];delete signatures[name];
    }
   }
   for(const [index,source] of providers.entries()){
    const name=source.name;
    const current=window.dashboardState.current(source);
    const previous=displayed?.dashboard?.find(p=>p.name===name);
    let panel=document.getElementById('explain-'+name);
    const pressed=!force&&[...pointers.values()].includes(name)&&next.checks?.[name]?.state!=='checking';
    if((name===editingName||pressed)&&panel&&previous&&signatures[name]===transition(current)&&
       signatures[name]===transition(window.dashboardState.current(previous))){
     shown.push(previous);
     pending=next;
     continue;
    }
    shown.push(source);
    const html=provider(current);
    if(!panel||markup.get(name)!==html){
     const opened=new Set([...(panel?.querySelectorAll('details[open]')||[])].map(e=>e.dataset.detail));
     const template=document.createElement('template');
     template.innerHTML=html;
     const replacement=template.content.firstElementChild;
     for(const section of replacement.querySelectorAll('details'))section.open=opened.has(section.dataset.detail);
     if(panel)panel.replaceWith(replacement);
     panel=replacement;
     markup.set(name,html);
    }
    if(area.children[index]!==panel)area.insertBefore(panel,area.children[index]||null);
    signatures[name]=transition(current);
   }
   displayed={...next,dashboard:shown};
   syncTabs();
   area.scrollTop=scroll;
   if(!focused.isConnected||providerRemoved){
    const replacement=focusKey&&[...area.querySelectorAll('[data-focus-key]')].find(e=>e.dataset.focusKey===focusKey);
    const tab=tabs.find(t=>t.dataset.providerTab===activeProvider);
    const target=replacement&&!replacement.disabled&&replacement.getClientRects().length?replacement:
     tablist.offsetWidth&&tab?tab:document.getElementById('dash-back');
    target.focus({preventScroll:true});
   }
  }finally{
   drawing=false;
   updateEditing();
  }
  refreshHistoryGuides();
  refreshReadingLabels();
 }
 function refreshReadingLabels(){
  for(const node of area.querySelectorAll('[data-reading-provider]')){
   const name=node.dataset.readingProvider,shown=displayed?.dashboard.find(p=>p.name===name);
   const latest=last?.dashboard?.find(p=>p.name===name);
   if(!shown||!latest?.collection)continue;
   const changed=latest.observedAt!==shown.observedAt&&pending;
   const collection={...latest.collection,sourceObservedAt:node.dataset.observedAt||latest.collection.sourceObservedAt,
    state:changed?'update-ready':latest.collection.state};
   const label=window.readingHistory.label({...shown,collection});
   if(!label)continue;
   if(node.textContent!==label.text)node.textContent=label.text;
   node.setAttribute('aria-label',[label.text,label.reason].filter(Boolean).join('. '));
  }
 }
 root.addEventListener('toggle',refreshHistoryGuides,true);
 root.addEventListener('change',event=>{
  const name=event.target.dataset.windowProvider;
  if(!name)return;
  selected[name]=event.target.value;
  render(last,true);
 });
 function context(name){
  const source=displayed?.dashboard.find(p=>p.name===name);
  if(!source)return {};
  const p=window.dashboardState.current(source),w=p.windows.find(w=>w.key===selected[name]);
  return {p,w,i:window.pacerInsights.summarize(p,w)};
 }
 root.addEventListener('input',event=>{
  const input=event.target;
  if(!input.dataset.planProvider)return;
  const {p,w,i}=context(input.dataset.planProvider);
  if(!i?.plan){render(last,true);return;}
  const value=input.value.trim()===''?NaN:Number(input.value);
  const perDay=value*i.plan.dayHours/Number(input.dataset.inputHours);
  plans[planKey(p,w)]={value:perDay};
  root.querySelector('[data-plan-result="'+p.name+'"]').textContent=Number.isFinite(value)&&value>=0?
   scenarioText(window.pacerInsights.scenario(w,perDay)):'Enter a nonnegative planned rate.';
 });
 root.addEventListener('click',event=>{
  const source=event.target.closest('[data-open-source]')?.dataset.openSource;
  if(source)window.pacerStrip.action(source==='gemini'?'settings':'open-'+source);
  const preset=event.target.closest('[data-plan-preset]');
  if(preset){
   const {p,w,i}=context(preset.dataset.providerName);
   if(i?.plan)plans[planKey(p,w)]={factor:Number(preset.dataset.planPreset)};
   render(last,true);
  }
 });
 root.addEventListener('focusin',event=>{
  const provider=event.target.closest('.provider-panel')?.dataset.provider;
  if(provider&&!tablist.offsetWidth&&activeProvider!==provider){
   // Mark the focused card before the next resize can hide inactive cards.
   activeProvider=provider;
   syncTabs();
  }
  updateEditing();
 });
 root.addEventListener('focusout',event=>{
  if(!event.target.matches('select,input,textarea')||drawing)return;
  setTimeout(()=>{
   updateEditing();
   applyPending();
  },0);
 });
 for(const [id,action] of [['dash-fullscreen','fullscreen'],['dash-back','collapse-dashboard'],['dash-keep','keep-dashboard-open'],
  ['dash-pin','pin'],['dash-options','menu']]){
  document.getElementById(id).addEventListener('click',()=>window.pacerStrip.action(action));
 }
 document.addEventListener('keydown',e=>{
  if(e.defaultPrevented||!last)return;
  if(e.target.id==='dash-keep'&&(e.key==='Enter'||e.key===' '))return;
  const open=last.detailsOpen??last.expanded;
  let action=null;
  if(e.key==='F11')action='fullscreen';
  else if(e.key==='Escape'&&open)action='collapse-dashboard';
  else if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='d')action=open?'collapse-dashboard':'expand-dashboard';
  if(action){
   e.preventDefault();
   if(!e.repeat)window.pacerStrip.action(action);
  }else if(last.expanded&&!last.dashboardManual&&!e.repeat&&['Tab','ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Enter',' '].includes(e.key)){
   window.pacerStrip.action('dashboard-keyboard');
  }
 });
 const pointers=new Map();
 function applyPending(){
  if(pending&&!editingInput()&&!pointers.size)render(pending);
 }
 function release(e){
  if(!pointers.size)return;
  if(e.type==='blur')pointers.clear();
  else pointers.delete(e.pointerId);
  if(!pointers.size){
   window.pacerStrip.action('gesture-end');
   if(pending)setTimeout(applyPending,0);
  }
 }
 document.body.addEventListener('pointerenter',()=>window.pacerStrip.action('hover-enter'));
 document.body.addEventListener('pointerleave',e=>{
  window.pacerStrip.action('hover-leave');
  if(!e.buttons)release(e);
  else if(pointers.has(e.pointerId)){
   try{document.body.setPointerCapture(e.pointerId);}catch{release(e);}
  }
 });
 document.body.addEventListener('pointerdown',e=>{
  if(!pointers.size)window.pacerStrip.action('gesture-start');
  pointers.set(e.pointerId,e.target.closest('.provider-panel')?.dataset.provider);
 });
 for(const type of ['pointerup','pointercancel','lostpointercapture'])document.addEventListener(type,release);
 window.addEventListener('blur',release);

 setInterval(()=>{
  if(!isOpen(last))return;
  const visible=(displayed?.dashboard||[]).map(p=>window.dashboardState.current(p));
  if((pending&&!editingInput()&&!pointers.size)||visible.some(p=>signatures[p.name]!==transition(p))){
   render(last);
   return;
  }
  for(const node of area.querySelectorAll('.wake-count')){
   const p=visible.find(p=>p.name===node.dataset.wakeProvider);
   const w=p?.windows.find(w=>w.key===node.dataset.wakeKey);
   const wake=w?.numeric?window.wakeDays.remaining(w.resetAt,w.fixed?.preferences):null;
   const time=wake?window.wakeDays.format(wake.days):'Unconfirmed';
   if(node.textContent!==time)node.textContent=time;
   node.dataset.sourceValue=String(wake?.days??'');
  }
  refreshReadingLabels();
 },1000);
 return {render};
})();

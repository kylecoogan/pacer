'use strict';
const $=id=>document.getElementById(id),STORE='codex-pace-observations-v1';
let readings=[],example=false,manualAllowances=[],manualAllowanceError=null;
try{manualAllowances=JSON.parse(localStorage.getItem('codex-pace-daily-allowances-v1')||'[]').map(BudgetDisplay.validateRecord);}catch{manualAllowanceError='Saved daily allocation is invalid; it will not be renewed automatically.';}
let automatic=false,clientId=crypto.randomUUID(),heartbeatTimer=null,serverHistory=[],collectorState=null;
const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const localInput=date=>{const d=new Date(date);return new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
const isoFromInput=id=>{const d=new Date($(id).value);if(!Number.isFinite(d.getTime())) throw new Error('Enter valid capture and reset times.');return d.toISOString();};
const fmt=(value,digits=1)=>value===null||!Number.isFinite(value)?'—':value.toFixed(digits);
const date=value=>value===null?'No estimate':new Date(value).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Los_Angeles',timeZoneName:'short'});
try{readings=JSON.parse(localStorage.getItem(STORE)||'[]').map(Pacing.validate);}catch{$('error').textContent='Saved data could not be loaded. Import a valid backup or add a new reading.';}
$('observed').value=localInput(Date.now());
$('timezone').textContent='Times use '+Intl.DateTimeFormat().resolvedOptions().timeZone+'; exported timestamps include UTC offsets. Verify repeated times during daylight-saving changes.';
function persist(){localStorage.setItem(STORE,JSON.stringify(readings));}
function render(){
 if(automatic)readings=serverHistory;
 const selection=$('window').value;
 const groups=[...new Set(readings.map(o=>JSON.stringify([o.limitId,o.slot])))];
 $('window').innerHTML=groups.length?groups.map(g=>{const [id,slot]=JSON.parse(g);return '<option value="'+esc(g)+'">'+esc(id+' · '+slot)+'</option>';}).join(''):'<option>No readings yet</option>';
 if(groups.includes(selection)) $('window').value=selection;
 if(!groups.length){$('freshness').textContent='Waiting for a reading';$('dashboard').innerHTML='<div class="empty"><span>◷</span><h2>Your next reset, in perspective.</h2><p>Add a Codex reading below to compare allowance used with time elapsed.<br>Track each actual quota window separately.</p></div>';return;}
 const [id,slot]=JSON.parse($('window').value),selected=readings.filter(o=>o.limitId===id&&o.slot===slot),a=Pacing.analyze(selected,Date.now(),collectorState?.settings||{});
 const names={'on-pace':'Fixed plan: near target','too-fast':'Fixed plan: ahead','too-slow':'Fixed plan: behind',exhausted:'Allowance exhausted',reset:'Fresh reading needed',future:'Check reading time','no-active-time':'No waking hours in window'};
 const display=PaceDisplay.display(a,{history:selected,paused:collectorState?.paused,error:collectorState?.error,baselines:collectorState?.dailyBaselines||[]});
 if(!automatic&&!manualAllowanceError){manualAllowances=BudgetDisplay.recordAllocations(readings,collectorState?.settings||{},manualAllowances);localStorage.setItem('codex-pace-daily-allowances-v1',JSON.stringify(manualAllowances));}
 const budget=BudgetDisplay.display(a,{paused:collectorState?.paused,error:collectorState?.error||collectorState?.allowanceError||manualAllowanceError,history:selected,allocations:automatic?collectorState?.dailyAllowances||[]:manualAllowances}),availableBudget=budget.status==='budget';
 const notes=a.notes.filter(n=>!/forecast uses|Recent trend|Sparse observations: forecast/.test(n)).concat(budget.reason||collectorState?.allowanceError||manualAllowanceError||[]).map(n=>'<li>'+esc(n)+'</li>').join('');
 $('freshness').innerHTML=(example?'<span class="example">EXAMPLE · </span>':'')+'Captured '+esc(date(a.latest.observedAt))+(a.stale?' · stale':'');
 const ended=['reset','future'].includes(a.state);
 $('dashboard').innerHTML='<div class="topline"><div><span class="eyebrow">DAILY ALLOWANCE LEFT</span><div class="remaining">'+(availableBudget?fmt(budget.today,2):'-')+' pp<small>percentage points of total allowance</small></div><p>'+esc(a.latest.label||id)+' - Reset '+esc(date(a.latest.resetAt))+'. '+(availableBudget?'Allocation '+esc(budget.day)+' at '+esc(date(budget.allocationAt))+': '+esc(budget.basis)+'.':esc('Budget '+budget.status+'.'))+'</p></div><span class="status">'+esc(availableBudget?'Set for the allowance day':budget.status)+'</span></div>'+
 '<div class="meter"><div class="meter-row"><span>Used at reading</span><div class="track"><div class="fill" style="width:'+Math.min(100,a.used)+'%"></div></div><strong>'+fmt(a.used)+'%</strong></div><div class="meter-row"><span>Waking time</span><div class="track"><div class="fill time" style="width:'+(100*a.elapsed)+'%"></div></div><strong>'+fmt(100*a.elapsed)+'%</strong></div><p style="font-size:12px">Usage is '+fmt(Math.abs(a.gap))+' points '+(a.gap>=0?'ahead of':'behind')+' the fixed waking-hour target at capture. '+a.activePreferences.startHour+':00–'+a.activePreferences.endHour+':00 '+esc(a.activePreferences.timezone)+', every day. Overnight use still counts.</p></div>'+
 '<div class="stats"><div class="stat"><span>Suggested catch-up per waking hour</span><strong>'+(availableBudget&&budget.hourly!==null?fmt(budget.hourly,3)+' pp':'-')+'</strong><p>Daily allowance left / '+fmt(budget.todayHours,2)+' waking hours remaining in this allowance day. The allocation itself stays fixed.</p></div><div class="stat"><span>Allowance set for this day</span><strong>'+(availableBudget?fmt(budget.allocation,2)+' pp':'-')+'</strong><p>'+(availableBudget?fmt(budget.usedToday,2)+' points used since the allocation baseline. '+(budget.overspent>0?'Over allowance by '+fmt(budget.overspent,2)+' points.':'Unused budget remains available tonight.'):'A saved, valid morning or explicitly estimated baseline is required.')+'</p></div><div class="stat"><span>Last observed quota remaining</span><strong>'+fmt(a.remaining)+'%</strong><p>'+esc(availableBudget?budget.basis:'Budget '+budget.status)+'. Overnight consumption reduces quota and is included in the next morning allocation.</p></div>'+dailyForecast(display)+'</div>'+
 adaptivePace(display)+trajectory(a,selected)+'<div class="notes"><strong>Observation limits</strong><ul>'+notes+'</ul></div><details class="history"><summary>Reading history ('+selected.length+')</summary><table><thead><tr><th>Captured</th><th>Used</th><th>Reset</th></tr></thead><tbody>'+selected.slice().sort((x,y)=>Pacing.timestamp(y.observedAt)-Pacing.timestamp(x.observedAt)).slice(0,30).map(o=>'<tr><td>'+esc(date(o.observedAt))+'</td><td>'+fmt(o.usedPercent)+'%</td><td>'+esc(date(o.resetAt))+'</td></tr>').join('')+'</tbody></table></details>';
}
function run(action){try{$('error').textContent='';action();}catch(e){$('error').textContent=e.message;}}
function adaptivePace(d){
 const available=d.status==='pace',m=d.measurement;
 const evidence=available?'<p>'+fmt(m.rate,3)+' today-based pp/waking hour / '+fmt(d.target,3)+' required pp/waking hour. '+fmt(m.change)+' allowance points over '+fmt(m.hours,2)+' waking hours, '+m.samples+' readings. Interval: '+esc(date(m.from))+' to '+esc(date(m.to))+'. '+esc(m.note)+' This is an interval average, not instantaneous burn. Approximate ratio uncertainty +/-'+fmt(d.ratioUncertainty,2)+'x under a 1-point rounding assumption.</p>':'<p>'+esc(d.reason||'No multiplier is shown for paused, stale, error, or ended windows.')+'</p>';
 return '<div class="notes"><strong>Today’s pace (secondary): '+esc(available?d.label+' - '+d.basis:d.status==='unknown'?'Rate unknown':d.status)+'</strong><p>'+esc(PaceDisplay.definition)+' 1x matches the adaptive target; 2x is twice it. The fixed-cycle chart is separate.</p>'+evidence+'</div>';
}
function dailyForecast(d){
 const f=d.forecast,available=d.status==='pace'&&f;
 const title=!available?'Daily forecast unavailable':f.state==='before-reset'?'0% at '+date(f.at):f.state==='zero-observed'?'No observed burn today':'Won’t run out before reset';
 const evidence=available?d.basis+'; same burn rate as today’s multiplier. '+(f.note||''):(d.reason||'A fresh, valid today-based reading is required.');
 return '<div class="stat"><span>At today’s pace</span><strong>'+esc(title)+'</strong><p>'+esc(evidence)+'</p></div><div class="stat"><span>Estimated allowance left at reset</span><strong>'+(available?fmt(f.remainingAtReset)+'%':'-')+'</strong><p>'+(available?'Daily pace scenario; sleep is excluded. No forecast extends the old quota past reset.':'Unavailable without a valid daily burn estimate.')+'</p></div>';
}
function trajectory(a,selected){
 const rows=selected.filter(o=>Pacing.key(o)===Pacing.key(a.latest)).sort((x,y)=>Date.parse(x.observedAt)-Date.parse(y.observedAt));
 const points=rows.map(o=>{const hours=ActiveTime.duration(Date.parse(o.startAt),Date.parse(o.observedAt),a.activePreferences)/ActiveTime.HOUR;return (20+460*(a.totalActiveHours?hours/a.totalActiveHours:0)).toFixed(1)+','+(130-Math.min(100,o.usedPercent)*1.1).toFixed(1);}).join(' ');
 return '<div class="trajectory"><p>Consumed allowance · fixed waking-hour plan</p><svg viewBox="0 0 500 160" role="img" aria-label="Fixed plan rises evenly across waking hours; actual usage is compared without rebasing"><path d="M20 20V130H480" fill="none" stroke="#d8e0d5"/><path d="M20 130L480 20" stroke="#83ad91" stroke-width="2" stroke-dasharray="5 4"/><polyline points="'+points+'" fill="none" stroke="#dc933c" stroke-width="3"/><circle cx="'+(20+460*a.elapsed).toFixed(1)+'" cy="'+(130-Math.min(100,a.used)*1.1).toFixed(1)+'" r="4" fill="#dc933c"/><text x="20" y="150" font-size="10" fill="#738174">Window start</text><text x="440" y="150" font-size="10" fill="#738174">Reset</text><text x="28" y="25" font-size="10" fill="#738174">100% used</text></svg><p>Dashed green: even hourly target · Orange: actual readings</p></div>';
}
$('reading').addEventListener('submit',e=>{e.preventDefault();run(()=>{
 const shown=Number($('percent').value);if($('percentKind').value==='remaining'&&shown>100) throw new Error('Remaining percent must be between 0 and 100. For over-limit readings choose Used %.');
 const resetAt=isoFromInput('reset'),hours=Number($('duration').value)*Number($('unit').value);
 const o=Pacing.validate({limitId:$('bucket').value,slot:$('slot').value,usedPercent:$('percentKind').value==='remaining'?100-shown:shown,observedAt:isoFromInput('observed'),startAt:new Date(Date.parse(resetAt)-hours*3600000).toISOString(),resetAt,source:'manual'});
 if(example){readings=[];example=false;}
 readings.push(o);persist();$('observed').value=localInput(Date.now());render();
 });});
$('window').addEventListener('change',render);
$('demo').addEventListener('click',()=>run(()=>{
 if(readings.length&&!example){$('error').textContent='Export or clear your readings before trying the example.';return;}
 example=true;const now=Date.now(),start=now-3*Pacing.DAY,reset=now+4*Pacing.DAY;
 readings=[0,1,2].map(i=>({limitId:'example',slot:'7-day window',usedPercent:18+i*12,observedAt:new Date(now-(2-i)*Pacing.DAY).toISOString(),startAt:new Date(start).toISOString(),resetAt:new Date(reset).toISOString(),source:'example'}));render();
}));
$('import').addEventListener('change',async e=>{
 try{const file=e.target.files[0];if(!file)return;if(file.size>1000000)throw new Error('Use a JSON file under 1 MB.');const incoming=Pacing.parseImport(JSON.parse(await file.text()),isoFromInput('observed'));if(example){readings=[];example=false;}readings.push(...incoming);persist();$('error').textContent='';render();}catch(err){$('error').textContent=err.message;}finally{e.target.value='';}
});
$('export').addEventListener('click',()=>run(()=>{const blob=new Blob([JSON.stringify({version:1,example,observations:readings},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='codex-pace-readings.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}));
$('clear').addEventListener('click',()=>run(()=>{if(confirm('Clear these local readings? Export first if you want a backup.')){localStorage.removeItem(STORE);readings=[];example=false;render();}}));
render();setInterval(render,60000);
function applyServerState(s){
 collectorState=s;automatic=s.automatic;serverHistory=s.observations||[];
 $('mode').textContent=automatic?(s.paused?'Automatic · paused':s.error?'Automatic · refresh error':'Automatic · every 5 minutes'):'Manual / import mode';
 $('refresh').hidden=!automatic;$('demo').hidden=automatic;$('manualEntry').hidden=automatic;$('notificationPanel').hidden=!automatic;
 $('activePanel').hidden=!automatic;
 if(document.activeElement.closest?.('#activePreferences')===null){$('wakeHour').value=s.settings.startHour;$('sleepHour').value=s.settings.endHour;}
 $('accessTitle').textContent=automatic?(s.paused?'Collection paused':s.error?'Refresh needs attention':s.lastSuccess?'Official quota connected':'Reading official quota…'):'Manual server mode';
 $('accessText').textContent=automatic?(s.error?s.error+' Last successful reading: '+(s.lastSuccess?date(s.lastSuccess):'none')+'.':(s.lastSuccess?'Last successful check: '+date(s.lastSuccess)+'. ':'')+(s.resident?'Runs while the tray app is launched, even with this window closed. Use the tray menu to pause or quit.':'Refreshes while this status page is open.')+' Uses your existing Codex sign-in.'):'This server was launched without automatic collection. Restart using the automatic command in README.md.';
 if(document.activeElement.closest?.('#notifications')===null){const c=s.settings||{};for(const [id,key]of [['notifyEnabled','enabled'],['notifyAhead','ahead'],['notifyNear','nearExhaustion'],['notifyReset','reset'],['notifyThreshold','nearPercent'],['notifyCooldown','cooldownMinutes']])$(id).value=String(c[key]);}
 render();
}
async function ping(endpoint='/api/heartbeat'){
 if(location.protocol==='file:')return;
 try{const response=await fetch(endpoint+'?client='+clientId,{method:'POST',headers:{'X-Codex-Pace':'local'},cache:'no-store'});const s=await response.json();if(!response.ok&&response.status!==429)throw new Error('Local collector request failed.');applyServerState(s);}
 catch(e){$('accessTitle').textContent='Local collector unavailable';$('accessText').textContent='The local server is not responding. Last readings remain visible; reopen the automatic tray app to reconnect.';$('mode').textContent='Disconnected · stale data';}
}
$('refresh').addEventListener('click',async()=>{$('refresh').disabled=true;$('refresh').textContent='Checking…';await ping('/api/refresh');$('refresh').disabled=false;$('refresh').textContent='Refresh now';});
$('notifications').addEventListener('submit',async e=>{e.preventDefault();try{const settings={...collectorState.settings,enabled:$('notifyEnabled').value==='true',ahead:$('notifyAhead').value==='true',nearExhaustion:$('notifyNear').value==='true',reset:$('notifyReset').value==='true',nearPercent:Number($('notifyThreshold').value),cooldownMinutes:Number($('notifyCooldown').value)};const r=await fetch('/api/settings?client='+clientId,{method:'POST',headers:{'X-Codex-Pace':'local','Content-Type':'application/json'},body:JSON.stringify(settings)});const s=await r.json();if(!r.ok)throw new Error(s.error);applyServerState(s);$('notifySaved').textContent='Preferences saved locally.';}catch(err){$('notifySaved').textContent=err.message;}});
$('activePreferences').addEventListener('submit',async e=>{e.preventDefault();try{const s={...collectorState.settings,startHour:Number($('wakeHour').value),endHour:Number($('sleepHour').value)};const r=await fetch('/api/settings?client='+clientId,{method:'POST',headers:{'X-Codex-Pace':'local','Content-Type':'application/json'},body:JSON.stringify(s)});const next=await r.json();if(!r.ok)throw new Error(next.error);applyServerState(next);$('activeSaved').textContent='Waking-hour target saved. Every day uses the same hourly allocation.';}catch(err){$('activeSaved').textContent=err.message;}});
if(location.protocol==='file:'){$('mode').textContent='Manual / import mode';$('accessTitle').textContent='Automatic mode needs the local server';$('accessText').textContent='Launch the tray app and open http://127.0.0.1:4317. Opening this file directly supports manual readings only.';}
else{ping();heartbeatTimer=setInterval(()=>ping(),15000);}
window.addEventListener('pagehide',()=>{clearInterval(heartbeatTimer);if(location.protocol!=='file:')fetch('/api/close?client='+clientId,{method:'POST',headers:{'X-Codex-Pace':'local'},keepalive:true}).catch(()=>{});});

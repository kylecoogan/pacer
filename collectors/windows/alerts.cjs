const P=require('./pacing.js'),Active=require('./active-time.js');
const defaults={enabled:true,ahead:true,nearExhaustion:true,reset:true,cooldownMinutes:360,nearPercent:10,timezone:'America/Los_Angeles',startHour:8,endHour:24};
function validateSettings(s){const o={...defaults,...s};for(const k of ['enabled','ahead','nearExhaustion','reset'])if(typeof o[k]!=='boolean')throw new Error('Invalid notification setting.');if(!Number.isFinite(o.cooldownMinutes)||o.cooldownMinutes<15||o.cooldownMinutes>10080||!Number.isFinite(o.nearPercent)||o.nearPercent<1||o.nearPercent>50)throw new Error('Notification thresholds are outside allowed ranges.');Active.prefs(o);return o;}
function decideAlerts(history,rows,settings,memory={},now=Date.now()){
 const notices=[];if(!settings.enabled)return {notices,memory};
 for(const row of rows){
  const id=JSON.stringify([row.limitId,row.slot]),previous=history.filter(o=>o.limitId===row.limitId&&o.slot===row.slot).sort((a,b)=>P.timestamp(a.observedAt)-P.timestamp(b.observedAt)).at(-1);
  const a=P.analyze([...history.filter(o=>o.limitId===row.limitId&&o.slot===row.slot),row],now,settings);if(a.stale||['reset','future','no-active-time'].includes(a.state)||Active.quiet(now,settings))continue;
  // A start ahead of this computer's clock is moved, so compare the windows that the provider reported.
  const window=P.reportedKey(row),old=memory[id]||{},last=old.last||{},seen=old.seen||{};
  const emit=(kind,title,text)=>{const stamp=kind+':'+window;if(seen[stamp]&&now-(last[kind]||0)<settings.cooldownMinutes*60000)return;last[kind]=now;seen[stamp]=true;notices.push({id:stamp+':'+now,kind,title,text});};
  const name=row.limitId+' '+row.slot;
  if(settings.reset&&previous&&P.reportedKey(previous)!==window&&!P.leftUnused(history,previous,row))emit('reset','Codex allowance window changed',name+': '+a.remaining.toFixed(0)+'% remaining. New reset '+new Date(row.resetAt).toLocaleString()+'.');
  if(settings.nearExhaustion&&a.remaining<=settings.nearPercent)emit('near','Codex allowance running low',name+': '+a.remaining.toFixed(0)+'% remaining. Refresh your pace before starting a long task.');
  else if(settings.ahead&&a.state==='too-fast')emit('ahead','Codex usage is ahead of waking-hour pace',name+': '+a.used.toFixed(0)+'% used, '+(a.elapsed*100).toFixed(0)+'% of waking hours elapsed. Catch-up budget: '+(a.sustainablePerActiveHour??0).toFixed(2)+' allowance points/waking hour.');
  memory[id]={last,seen};
 }
 return {notices,memory};
}
module.exports={defaults,validateSettings,decideAlerts};

'use strict';
const ResetPanel=(()=>{
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function balance(m){
  const count=m.manualResets;
  return count.status==='available'?count.remaining+' available':count.text;
 }
 function button(m){
  if(!['Claude','Codex'].includes(m.name))return '';
  const rule=m.name==='Claude'?'Weekly date stays fixed':'Date can move';
  return `<button class="reset-link" data-reset-info="${m.name}" data-focus-key="resets-${m.name}" aria-haspopup="dialog"><b>Banked resets</b><span>${escape(balance(m))}</span><span class="rule">${rule}</span><span aria-hidden="true">›</span></button>`;
 }
 function details(p,m,timezone){
  const e=escape,bank=m.manualResets;
  const row=(type,value,copy)=>`<section><h3>${e(type)}</h3><strong>${e(value)}</strong><p>${e(copy)}</p></section>`;
  if(m.name==='Claude'){
   const fable=m.constraints.find(c=>c.slot==='seven_day_fable'&&c.available);
   const session=m.constraints.find(c=>c.slot==='five_hour'&&c.available);
   let html='<p>Claude keeps your weekly reset day and time. These are the reset types Claude describes. Your usage report does not say which ones you have banked.</p>';
   html+=row('Standard weekly reset','Count not reported','Restores the weekly budget to full. The next weekly reset stays on schedule.');
   if(fable)html+=row('Fable reset','Count not reported','Restores only the weekly usage spent on Fable. Other weekly usage stays used. It also refills the entire five-hour limit if you have one. Your Fable budget has '+fable.amount+'% left and resets '+fable.exactReset+'.');
   if(session)html+=row('Five-hour reset','Count not reported','Refills the current five-hour budget. The weekly reset date stays the same. Claude does not specify whether the five-hour clock moves.');
   return html+'<p class="source-note">Check Claude → Settings → Usage → Limit resets for your available offers and expirations.</p>';
  }
  const format=t=>new Date(t*1000).toLocaleString(undefined,{timeZone:timezone,month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
  let html='<p>OpenAI can move the next reset date for each budget it restores. A budget already at 100% keeps its schedule. Receiving a reset alone changes nothing.</p>';
  html+=row('Banked resets',balance(m),bank.status==='available'?'Saved for you to use before they expire. Check the covered limits in Codex before using one.':bank.status==='stale'?'Refresh to confirm your current balance.':'Codex did not report a count. This does not mean zero.');
  for(const credit of bank.credits){
   const title=credit.title||(credit.resetType==='codexRateLimits'?'Codex usage reset':'Reset type not reported');
   const expiration=credit.expiresAt===null?'No expiration':Number.isSafeInteger(credit.expiresAt)?'Expires '+format(credit.expiresAt):'Expiration not reported';
   html+=row(title,expiration,credit.description||'Coverage not reported.');
  }
  if(bank.remaining>bank.credits.length)html+='<p>OpenAI supplied details for '+bank.credits.length+' of '+bank.remaining+' banked resets.</p>';
  return html+'<p class="source-note">Promotional resets applied automatically and instant resets bought for immediate use are separate from the banked count. Check Codex → Settings → Usage &amp; billing.</p>';
 }
 return {balance,button,details};
})();
if(typeof module==='object')module.exports=ResetPanel;
else{
 let selected;
 const dialog=document.getElementById('reset-panel');
 function refresh(){
  if(!dialog.open)return;
  const p=fullscreenState?.dashboard?.find(p=>p.name===selected);
  if(!p)return dialog.close();
  const body=document.getElementById('reset-body'),text=ResetPanel.details(p,window.fullscreenModel.view(p),fullscreenState.schedule?.timezone);
  if(body.innerHTML!==text)body.innerHTML=text;
 }
 window.refreshResetPanel=refresh;
 document.getElementById('fullscreen-cards').addEventListener('click',event=>{
  const button=event.target.closest('[data-reset-info]');if(!button)return;
  selected=button.dataset.resetInfo;
  document.getElementById('reset-title').textContent=selected+' resets';
  dialog.showModal();refresh();
 });
}

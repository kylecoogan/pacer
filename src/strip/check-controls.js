'use strict';
(function(root){
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function html(name,states){
  const state=states?.[name]||{},busy=state.state==='checking';
  return '<div class="provider-check" data-check-state="'+esc(state.state||'idle')+'" aria-busy="'+busy+'"><span class="check-result" role="status" aria-live="polite">'+esc(state.message||'')+'</span></div>';
 }
 function bind(button,refresh){
  let current='',pressed=null;
  button.addEventListener('pointerdown',()=>{pressed=current});
  button.addEventListener('pointercancel',()=>{pressed=null});
  button.addEventListener('click',e=>{
   const changed=e.detail>0&&pressed!==null&&current!==pressed;
   pressed=null;
   if(!button.disabled&&!changed&&e.detail<=1)refresh();
  });
  return next=>{
   const names=next.dashboard?.map(p=>p.name)??[];
   current=names.join();
   const busy=!!next.refresh?.busy||names.some(name=>next.checks?.[name]?.state==='checking');
   const failed=names.filter(name=>next.checks?.[name]?.state==='error');
   button.disabled=busy||!names.length;
   button.setAttribute('aria-busy',String(busy));
   button.dataset.failed=String(!!failed.length&&!busy);
   button.title=busy?'Refreshing usage…':failed.length?'Refresh failed for '+failed.join(', ')+'. Try all again.':'Refresh all selected providers';
  };
 }
 const api={html,bind};if(typeof module==='object'&&module.exports)module.exports=api;else root.PacerChecks=api;
})(typeof window==='object'?window:globalThis);

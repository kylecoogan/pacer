// Used by the phone page only. Credentials remain in the originating browser.
// Reopening a tab and reconnecting to a sleeping computer are separate actions.
export function access(key){
 try{return window[key]}catch{return null}
}
export function openClient(update){
 const device=access('localStorage'),tab=access('sessionStorage');
 const tablet=/iPad/.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1;
 const session=window.PacerMobileSession||window.PacerPhoneSession;
 const settings={fragment:location.hash,storage:device,cacheStorage:tab,
  visible:!document.hidden,label:tablet?'iPad':innerWidth<700?'Phone':'Browser',
  onChange:update,onPaired:removeFragment,onStored:removeFragment};
 function removeFragment(){
  if(location.hash)history.replaceState(null,'',location.pathname);
 }
 const client=session.create(window.PacerMobileSession?settings:{...settings,storage:tab});
 let clock;
 function refresh(){
  if(document.hidden)return;
  client.tick();update(client.view());
 }
 function resume(){
  if(document.hidden)return;
  client.resume();clearInterval(clock);clock=setInterval(refresh,3000);
 }
 function pause(){clearInterval(clock);client.pause()}
 const events=[[document,'visibilitychange',()=>document.hidden?pause():resume()],
  [document,'freeze',pause],[document,'resume',resume],[window,'pagehide',pause],[window,'pageshow',resume],
  [window,'focus',resume],[window,'online',resume],[window,'offline',()=>{if(!document.hidden)client.connect(true)}],
  [window,'hashchange',()=>{if(/^#[A-Za-z0-9_-]{22}$/.test(location.hash))location.reload()}]];
 for(const [target,name,handler]of events)target.addEventListener(name,handler);
 if(!document.hidden){client.connect();clock=setInterval(refresh,3000)}
 return {client,dispose(){
  clearInterval(clock);client.dispose();
  for(const [target,name,handler]of events)target.removeEventListener(name,handler);
 }};
}

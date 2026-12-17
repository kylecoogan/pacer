'use strict';
const Placement=require('./fullscreen-placement.cjs'),{pathToFileURL}=require('node:url');
module.exports=function createFullscreen({BrowserWindow,Menu,screen,root,path,fs,data,prefs,iconPath,identity,compact,collapse,persist,send,poll,retrieveCompact,quitting}){
 let window=null,peeking=false,loading=null,active=false,moving=false,target=null,notice=null,queue=Promise.resolve(),lastState=null,generation=0;
 const stored=prefs.fullscreen&&typeof prefs.fullscreen==='object'?prefs.fullscreen:{};prefs.fullscreen={...stored,active:stored.active===true,theme:stored.theme==='dark'?'dark':'light'};
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 function displays(){return Placement.items(screen.getAllDisplays(),screen.getPrimaryDisplay().id);}
 function state(){const all=displays(),d=target&&all.find(d=>d.id===target.id);return {active,peeking,display:d?{id:d.id,label:target.label||'Monitor',index:all.indexOf(d)+1,count:all.length,bounds:d.bounds,scaleFactor:d.scaleFactor}:null,notice,theme:prefs.fullscreen.theme};}
 function setTheme(theme){if(theme!=='light'&&theme!=='dark')return false;if(prefs.fullscreen.theme!==theme){prefs.fullscreen.theme=theme;persist();send();}return true;}
 function toggleTheme(){setTheme(prefs.fullscreen.theme==='dark'?'light':'dark');return prefs.fullscreen.theme;}
 function broadcast(value=lastState){lastState=value;if(window&&!window.isDestroyed()&&value)window.webContents.send('strip-state',{...value,expanded:false,fullscreen:state()});}
 function configure(){
  if(window&&!window.isDestroyed())return loading;
  window=new BrowserWindow({width:1280,height:720,show:false,title:'Pacer Preview · Fullscreen',icon:iconPath,frame:false,thickFrame:true,resizable:true,fullscreenable:true,maximizable:true,minimizable:true,skipTaskbar:false,backgroundColor:'#111b2b',webPreferences:{preload:path.join(root,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,partition:'pacer-fullscreen-memory'}});
  if(process.platform==='win32')window.setAppDetails(identity.details(process.execPath,iconPath));window.removeMenu?.();window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',(e,url)=>{if(url!==pathToFileURL(path.join(root,'fullscreen.html')).href)e.preventDefault();});window.webContents.session.setPermissionRequestHandler((_w,_p,c)=>c(false));window.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,c)=>c({cancel:true}));
  window.on('close',e=>{if(!quitting()){e.preventDefault();exit();}});window.on('leave-full-screen',()=>{setTimeout(()=>{if(active&&!moving&&!window.isFullScreen())exit();},0);});window.on('enter-full-screen',send);window.webContents.on('did-finish-load',send);
  loading=window.loadFile(path.join(root,'fullscreen.html')).finally(()=>{loading=null});
  return loading;
 }
 async function nativeFullscreen(flag,ticket=generation){if(ticket!==generation)return false;window.setFullScreen(flag);const until=Date.now()+1600;while(ticket===generation&&window.isFullScreen()!==flag&&Date.now()<until)await pause(20);if(ticket!==generation)return false;if(window.isFullScreen()!==flag)throw Error('Windows did not complete the fullscreen transition.');return true;}
 function schedule(action){queue=queue.catch(()=>{}).then(action).catch(error=>{fs.writeFileSync(path.join(data,'fullscreen-error.txt'),String(error.stack||error));exit();throw error;});return queue;}
 function unpeek(){
  if(!peeking)return;
  peeking=false;generation++;
  if(window&&!window.isDestroyed()&&!active){
   window.hide();
   window.setIgnoreMouseEvents(false);
   window.setFocusable(true);
   window.setAlwaysOnTop(false);
   if(process.platform==='darwin')window.setVisibleOnAllWorkspaces(false,{skipTransformProcessType:true});
  }
  send();
 }
 async function peek(){
  if(active||moving||peeking||quitting())return false;
  const ticket=++generation;
  peeking=true;
  try{
   const result=Placement.choose(screen.getAllDisplays(),screen.getPrimaryDisplay().id,prefs.fullscreen);
   const ready=configure();
   if(ready)await ready;
   if(ticket!==generation||!peeking||active||quitting())return false;
   target=result.display;notice=result.notice;
   // A borderless overlay avoids the native fullscreen animation and does
   // not take keyboard focus, hide the strip, or persist a new display mode.
   window.setFocusable(false);
   window.setIgnoreMouseEvents(true);
   window.setAlwaysOnTop(true,'screen-saver');
   if(process.platform==='darwin')window.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true,skipTransformProcessType:true});
   window.setBounds({...target.bounds});
   send();window.showInactive();
   return true;
  }catch(e){if(ticket===generation)unpeek();throw e}
 }
 function enter(displayId){unpeek();if(displayId!=null&&!screen.getAllDisplays().some(d=>String(d.id)===String(displayId)))return Promise.resolve(false);const ticket=++generation;return schedule(async()=>{
  if(ticket!==generation)return false;
  const all=screen.getAllDisplays();
  const selected=Placement.choose(all,screen.getPrimaryDisplay().id,displayId==null?prefs.fullscreen:{displayId});target=selected.display;notice=selected.notice;
  collapse(true);persist();active=true;moving=true;compact().hide();
  try{const loading=configure();if(loading)await loading;if(ticket!==generation)return false;if(window.isFullScreen()&&!await nativeFullscreen(false,ticket))return false;window.setBounds({...target.bounds});window.show();if(!await nativeFullscreen(true,ticket))return false;if(!window.isVisible())window.show();window.focus();prefs.fullscreen={...prefs.fullscreen,active:true,displayId:target.id,lastBounds:{...target.bounds}};persist();send();Promise.resolve(poll()).catch(()=>{});return true;}finally{moving=false;}
 });}
 function exit(show=true){if(peeking){unpeek();return true}generation++;active=false;moving=true;if(window&&!window.isDestroyed()){window.setFullScreen(false);window.hide();}prefs.fullscreen={...prefs.fullscreen,active:false};persist();moving=false;if(show)retrieveCompact();send();return true;}
 function retrieve(){if(!active)return false;if(window&&!window.isDestroyed()){window.show();window.moveTop();window.focus();send();}return true;}
 function reconcile(){if(!active){send();return Promise.resolve(false);}const ticket=generation;return schedule(async()=>{
  if(!active||ticket!==generation)return false;
  const selected=Placement.choose(screen.getAllDisplays(),screen.getPrimaryDisplay().id,prefs.fullscreen);notice=selected.notice;
  const changed=!target||target.id!==selected.display.id||target.scaleFactor!==selected.display.scaleFactor||JSON.stringify(target.bounds)!==JSON.stringify(selected.display.bounds);target=selected.display;
  if(changed){moving=true;try{if(!await nativeFullscreen(false,ticket))return false;window.setBounds({...target.bounds});if(!await nativeFullscreen(true,ticket))return false;window.show();prefs.fullscreen={...prefs.fullscreen,displayId:target.id,lastBounds:{...target.bounds}};persist();}finally{moving=false;}}
  send();return changed;
 });}
 function displayMenu(owner=window){const menu=Menu.buildFromTemplate(displays().map(d=>({label:d.label,type:'radio',checked:active&&d.id===target?.id,click:()=>{enter(d.id).catch(()=>{});}})));menu.popup({window:owner});return menu;}
 function isTrusted(e){return !!window&&!window.isDestroyed()&&e.sender===window.webContents&&e.senderFrame===window.webContents.mainFrame&&e.senderFrame?.url===pathToFileURL(path.join(root,'fullscreen.html')).href;}
 function release(){unpeek();generation++;active=false;moving=false;if(window&&!window.isDestroyed())window.destroy();window=null;lastState=null;}
 return {enter,exit,peek,unpeek,retrieve,reconcile,release,displayMenu,broadcast,state,isTrusted,displays,setTheme,toggleTheme,get active(){return active;},get window(){return window;}};
};

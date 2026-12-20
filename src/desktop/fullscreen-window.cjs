'use strict';
const Placement=require('./fullscreen-placement.cjs'),NativeBounds=require('./native-bounds.cjs'),{pathToFileURL}=require('node:url');
// One dashboard page with two views: 'fullscreen' covers a display and 'window' is an ordinary window.
// A frame cannot change after a window is created, so each view has its own BrowserWindow. Switching closes the other one.
module.exports=function createFullscreen({BrowserWindow,Menu,nativeTheme,screen,root,path,fs,data,prefs,iconPath,identity,compact,collapse,persist,send,poll,retrieveCompact,quitting}){
 const panes={},loads={};let peeking=false,active=false,moving=false,target=null,notice=null,queue=Promise.resolve(),lastState=null,generation=0;
 const stored=prefs.fullscreen&&typeof prefs.fullscreen==='object'?prefs.fullscreen:{};prefs.fullscreen={...stored,active:stored.active===true,theme:stored.theme==='dark'?'dark':'light'};
 let mode=stored.mode==='window'?'window':'fullscreen',saveTimer=null;
 const live=name=>panes[name]&&!panes[name].isDestroyed()?panes[name]:null,showing=name=>active&&mode===name;
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 function displays(){return Placement.items(screen.getAllDisplays(),screen.getPrimaryDisplay().id);}
 // The display that the dashboard is on now, or null before it has opened.
 function current(name=mode){const pane=name==='window'&&live(name);return pane?Placement.nearest(screen.getAllDisplays(),pane.getNormalBounds()):target;}
 function state(name=mode){const all=displays(),on=current(name),d=on&&all.find(d=>d.id===on.id),full=name==='fullscreen';return {active:showing(name),mode:name,peeking:full&&peeking,display:d?{id:d.id,label:on.label||'Monitor',index:all.indexOf(d)+1,count:all.length,bounds:d.bounds,scaleFactor:d.scaleFactor}:null,notice:full?notice:null,theme:prefs.fullscreen.theme};}
 // The native title bar follows Pacer's theme in window mode. Other views keep the system setting.
 function paint(){if(nativeTheme)nativeTheme.themeSource=showing('window')?prefs.fullscreen.theme:'system';}
 function setTheme(theme){if(theme!=='light'&&theme!=='dark')return false;if(prefs.fullscreen.theme!==theme){prefs.fullscreen.theme=theme;paint();persist();send();}return true;}
 function toggleTheme(){setTheme(prefs.fullscreen.theme==='dark'?'light':'dark');return prefs.fullscreen.theme;}
 function broadcast(value=lastState){lastState=value;if(value)for(const name of Object.keys(panes))live(name)?.webContents.send('strip-state',{...value,expanded:false,fullscreen:state(name)});}
 function configure(name){
  if(live(name))return loads[name];
  const windowed=name==='window';
  const look=windowed?{title:'Pacer Preview',minWidth:Placement.MINIMUM.width,minHeight:Placement.MINIMUM.height,autoHideMenuBar:true,fullscreenable:false,backgroundColor:prefs.fullscreen.theme==='dark'?'#10151d':'#f5f6f9'}:{title:'Pacer Preview · Fullscreen',frame:false,thickFrame:true,fullscreenable:true,backgroundColor:'#111b2b'};
  const window=panes[name]=new BrowserWindow({width:1280,height:720,show:false,icon:iconPath,resizable:true,maximizable:true,minimizable:true,skipTaskbar:false,...look,webPreferences:{preload:path.join(root,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,partition:'pacer-fullscreen-memory'}});
  if(process.platform==='win32')window.setAppDetails(identity.details(process.execPath,iconPath));window.removeMenu?.();window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  window.webContents.on('will-navigate',(e,url)=>{if(url!==pathToFileURL(path.join(root,'fullscreen.html')).href)e.preventDefault();});window.webContents.session.setPermissionRequestHandler((_w,_p,c)=>c(false));window.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,c)=>c({cancel:true}));
  window.on('close',e=>{if(!quitting()){e.preventDefault();exit();}else if(windowed)remember();});
  if(windowed)for(const event of ['move','resize','maximize','unmaximize'])window.on(event,()=>{clearTimeout(saveTimer);saveTimer=setTimeout(remember,300);});
  else{window.on('leave-full-screen',()=>{setTimeout(()=>{if(showing(name)&&!moving&&!window.isDestroyed()&&!window.isFullScreen())exit();},0);});window.on('enter-full-screen',send);}
  window.webContents.on('did-finish-load',send);
  loads[name]=window.loadFile(path.join(root,'fullscreen.html')).finally(()=>{loads[name]=null});
  return loads[name];
 }
 function remember(){
  clearTimeout(saveTimer);
  const pane=live('window'),old=prefs.fullscreen.window;
  if(!pane||!showing('window')||moving||pane.isMinimized())return;
  const maximized=pane.isMaximized(),bounds=NativeBounds.restore(maximized?pane.getNormalBounds():pane.getBounds(),old?.bounds);
  if(old?.maximized===maximized&&JSON.stringify(old.bounds)===JSON.stringify(bounds))return;
  prefs.fullscreen={...prefs.fullscreen,window:{bounds,maximized}};persist();
 }
 function moveTo(pane,bounds){
  pane.setBounds(bounds);
  // Crossing to a display with another scale can resize the window once.
  if(!NativeBounds.near(pane.getBounds(),bounds))pane.setBounds(bounds);
 }
 function retire(name){const pane=live(name);panes[name]=null;pane?.destroy();}
 async function nativeFullscreen(flag,ticket=generation){const window=live('fullscreen');if(ticket!==generation)return false;window.setFullScreen(flag);const until=Date.now()+1600;while(ticket===generation&&window.isFullScreen()!==flag&&Date.now()<until)await pause(20);if(ticket!==generation)return false;if(window.isFullScreen()!==flag)throw Error('Windows did not complete the fullscreen transition.');return true;}
 function schedule(action){queue=queue.catch(()=>{}).then(action).catch(error=>{fs.writeFileSync(path.join(data,'fullscreen-error.txt'),String(error.stack||error));exit();throw error;});return queue;}
 function unpeek(){
  if(!peeking)return;
  peeking=false;generation++;
  const window=live('fullscreen');
  if(window&&!showing('fullscreen')){
   window.hide();
   window.setIgnoreMouseEvents(false);
   window.setFocusable(true);
   window.setAlwaysOnTop(false);
   if(process.platform==='darwin')window.setVisibleOnAllWorkspaces(false,{skipTransformProcessType:true});
  }
  send();
 }
 async function peek(){
  if(showing('fullscreen')||moving||peeking||quitting())return false;
  const ticket=++generation;
  peeking=true;
  try{
   const result=Placement.choose(screen.getAllDisplays(),screen.getPrimaryDisplay().id,prefs.fullscreen);
   const ready=configure('fullscreen');
   if(ready)await ready;
   if(ticket!==generation||!peeking||showing('fullscreen')||quitting())return false;
   const window=live('fullscreen');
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
 // Without a view, open the one used last.
 function enter(displayId,view=mode){unpeek();if(displayId!=null&&!screen.getAllDisplays().some(d=>String(d.id)===String(displayId)))return Promise.resolve(false);const ticket=++generation;return schedule(async()=>{
  if(ticket!==generation)return false;
  if(view==='window')return openWindow(displayId,ticket);
  remember();
  const all=screen.getAllDisplays(),from=displayId??(showing('window')?current().id:null);
  const selected=Placement.choose(all,screen.getPrimaryDisplay().id,from==null?prefs.fullscreen:{displayId:from});target=selected.display;notice=selected.notice;
  collapse(true);persist();active=true;mode='fullscreen';moving=true;compact().hide();paint();
  try{const loading=configure(mode);if(loading)await loading;if(ticket!==generation)return false;const window=live('fullscreen');if(window.isFullScreen()&&!await nativeFullscreen(false,ticket))return false;window.setBounds({...target.bounds});window.show();if(!await nativeFullscreen(true,ticket))return false;if(!window.isVisible())window.show();window.focus();retire('window');prefs.fullscreen={...prefs.fullscreen,active:true,displayId:target.id,lastBounds:{...target.bounds}};if(prefs.fullscreen.mode)prefs.fullscreen.mode=mode;persist();send();Promise.resolve(poll()).catch(()=>{});return true;}finally{moving=false;}
 });}
 async function openWindow(displayId,ticket){
  const all=screen.getAllDisplays(),primaryId=screen.getPrimaryDisplay().id;
  remember();collapse(true);persist();
  const saved=prefs.fullscreen.window,maximized=saved?.maximized===true,on=displayId??(saved?.bounds?null:current()?.id??prefs.fullscreen.displayId);
  const bounds=Placement.windowBounds(all,primaryId,saved?.bounds,on);
  active=true;mode='window';moving=true;compact().hide();paint();
  try{
   const fresh=!live('window'),loading=configure('window');if(loading)await loading;if(ticket!==generation)return false;
   if(live('fullscreen')?.isFullScreen()&&!await nativeFullscreen(false,ticket))return false;
   const pane=live('window');
   if(pane.isMinimized())pane.restore();
   if(fresh||!NativeBounds.near(bounds,saved?.bounds)){
    if(pane.isMaximized())pane.unmaximize();
    moveTo(pane,bounds);
    if(maximized)pane.maximize();
   }
   pane.show();pane.focus();retire('fullscreen');
   prefs.fullscreen={...prefs.fullscreen,active:true,mode,window:{bounds,maximized}};persist();send();Promise.resolve(poll()).catch(()=>{});return true;
  }finally{moving=false;}
 }
 function exit(show=true){if(peeking){unpeek();if(!active)return true}remember();generation++;active=false;moving=true;const full=live('fullscreen');if(full){full.setFullScreen(false);full.hide();}live('window')?.hide();paint();prefs.fullscreen={...prefs.fullscreen,active:false};persist();moving=false;if(show)retrieveCompact();send();return true;}
 // The shortcut closes the dashboard. A window that is minimized or behind another app comes forward first.
 function toggle(){
  if(!active)return enter().catch(()=>false);
  const pane=mode==='window'&&live(mode);
  return pane&&(pane.isMinimized()||!pane.isFocused())?retrieve():exit();
 }
 function retrieve(){if(!active)return false;const window=live(mode);if(window){if(window.isMinimized())window.restore();window.show();window.moveTop();window.focus();send();}return true;}
 function reconcile(){if(!active){send();return Promise.resolve(false);}const ticket=generation;return schedule(async()=>{
  if(!active||ticket!==generation)return false;
  if(mode==='window'){
   const pane=live(mode),all=screen.getAllDisplays();send();
   if(!pane||pane.isMinimized()||pane.isMaximized()||Placement.reachable(all,pane.getBounds()))return false;
   moveTo(pane,Placement.windowBounds(all,screen.getPrimaryDisplay().id,pane.getBounds()));remember();return true;
  }
  const selected=Placement.choose(screen.getAllDisplays(),screen.getPrimaryDisplay().id,prefs.fullscreen);notice=selected.notice;
  const changed=!target||target.id!==selected.display.id||target.scaleFactor!==selected.display.scaleFactor||JSON.stringify(target.bounds)!==JSON.stringify(selected.display.bounds);target=selected.display;
  if(changed){moving=true;try{const window=live('fullscreen');if(!await nativeFullscreen(false,ticket))return false;window.setBounds({...target.bounds});if(!await nativeFullscreen(true,ticket))return false;window.show();prefs.fullscreen={...prefs.fullscreen,displayId:target.id,lastBounds:{...target.bounds}};persist();}finally{moving=false;}}
  send();return changed;
 });}
 function displayMenu(owner=live(mode)){const on=current()?.id,menu=Menu.buildFromTemplate(displays().map(d=>({label:d.label,type:'radio',checked:active&&d.id===on,click:()=>{enter(d.id).catch(()=>{});}})));menu.popup({window:owner});return menu;}
 function isTrusted(e){const wc=Object.keys(panes).map(name=>live(name)?.webContents).find(wc=>wc&&wc===e.sender);return !!wc&&e.senderFrame===wc.mainFrame&&e.senderFrame?.url===pathToFileURL(path.join(root,'fullscreen.html')).href;}
 function release(){unpeek();generation++;active=false;moving=false;clearTimeout(saveTimer);paint();retire('fullscreen');retire('window');lastState=null;}
 return {enter,exit,toggle,peek,unpeek,retrieve,reconcile,release,displayMenu,broadcast,state,isTrusted,displays,setTheme,toggleTheme,get active(){return active;},get window(){return live(mode);}};
};

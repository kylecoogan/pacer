const NativeBounds=require('./desktop/native-bounds.cjs');
const{app,BrowserWindow,Tray,Menu,nativeImage,ipcMain,screen,globalShortcut,shell}=require('electron'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{execFile}=require('node:child_process'),{pathToFileURL}=require('node:url');
const M=require('./usage/models.cjs'),P=require('./desktop/placement.cjs'),I=require('./desktop/preview.cjs').identity,L=require('./providers/local-status.cjs'),Sources=require('./providers/sources.cjs'),O=require('./desktop/orientation.cjs'),E=require('./desktop/expansion.cjs'),Dashboard=require('./usage/dashboard-model.cjs'),Fullscreen=require('./desktop/fullscreen-window.cjs');
const root=__dirname;
const installation=app.isPackaged?path.dirname(process.execPath):path.dirname(root);
const data=app.isPackaged&&process.platform==='darwin'
 ?path.join(app.getPath('appData'),'Pacer Preview')
 :path.join(process.env.PACER_PROOF===root&&!app.isPackaged?root:installation,'preview-data');
const iconPath=path.join(root,process.platform==='darwin'?'pacer-strip.png':'pacer-strip.ico');
app.setName(I.APP_NAME);if(process.platform==='win32')app.setAppUserModelId(I.APP_ID);
fs.mkdirSync(data,{recursive:true});app.setPath('userData',data);app.setPath('sessionData',path.join(data,'session'));
const prefPath=path.join(data,'placement.json'),verify=process.argv.includes('--verify');let actionTrace=[],win,tray,quitting=false,saveTimer,pollTimer,requestTimer,probeTimer,bars=[],geometryError=null,last=[M.off('Codex','connecting','Reading the existing local Pacer.'),M.off('Claude','connecting','Reading the existing local Pacer.')];
let userBoundsGesture=false;let identityTimer=null;let desktopOpening=null,modeQueue=Promise.resolve();function serialMode(action){const next=modeQueue.then(action);modeQueue=next.catch(()=>{});return next;}let localReadAt=null,fullScreen,detailWin,nativeWatcher,nativeHoverInside=false,readingStore;let expanded=false,compactBounds=null,expandedChosen=null,hoverInterval,resizeRelease,moveRelease;const hover=new E.Hover({enterDelay:400,leaveDelay:0,reopenDelay:0});let dashboardData=[Dashboard.build('Codex',null),Dashboard.build('Claude',null)];
let checks,refreshes,recovery;
const refreshAll=require('./providers/provider-refresh.cjs').batch({
 selected:()=>settings.providers,
 async check(name){
  const bridge=checks;
  await Promise.all([checkSource(name),name==='Claude'?duetReader.poll(true):null]);
  return checks===bridge&&checks.states[name]?.state==='success';
 },
 changed:()=>{if(!quitting)send()}
});
function visibleAccounts(){
 const duet=duetReader.view();
 return dashboardData.filter(enabled).map(row=>row.name==='Claude'&&duet&&duet.status!=='expired'?{...row,duet}:row);
}
let phoneWindow;
const mobilePairings=new(require('./mobile/mobile-pairings.cjs').Pairings)({file:path.join(data,'mobile-pairings.local.json')});
const phoneShare=require('./mobile/mobile-controller.cjs').controller({
 dashboard:visibleAccounts,getReadAt:()=>localReadAt,pairings:mobilePairings,
 controls:require('./mobile/mobile-controls.cjs').create({
  settings:()=>settings,agentInfo:()=>agentBridge.info(settings,dashboardData),
  apply:applySettings,editing:()=>quitting||!setupWindow||setupWindow.editing,
  check:setupCheck,refresh:async()=>{await refreshAll.run();return refreshAll.state},
  windowControl:require('./mobile/mobile-window-control.cjs').create({
   fullscreen:()=>fullScreen,preferences:()=>prefs,displays:()=>screen.getAllDisplays(),current:display,
   ready:()=>!!fullScreen&&!!win&&!win.isDestroyed()&&!quitting,setOrientation,setHeight,place,pin:top
  })
 }),
 onChange:()=>phoneWindow?.send(),
 save:mobile=>{
  const old=prefs.mobile;
  try{prefs.mobile=mobile;persist()}catch(e){prefs.mobile=old;throw e}
 }
});
function openPhone(){phoneShare.refreshNetworks();return phoneWindow.open().catch(()=>{})}
async function pairTailscale(){
 const current=phoneShare.state();
 if(!current.active)await enterMobile('tailscale');
 else if(current.transport==='tailscale'&&!current.qr)phoneShare.newPairing();
 await openPhone();
}
let readyForInstance=false;const pendingInstances=[];
const Setup=require('./settings/setup.cjs'),settingsFile=path.join(data,'setup.json'),isMac=process.platform==='darwin';
let settings=Setup.load(settingsFile),setupWindow;
const duetReader=require('./providers/duet-reader.cjs').create({
 file:path.join(data,'claude-duet.local.json'),
 enabled:()=>process.platform==='win32'&&settings.providers.includes('Claude'),
 changed:()=>{if(!quitting){send();phoneShare.notify()}}
});
const agentCommand={node:isMac?process.execPath:path.join(installation,'collectors','runtime','node.exe'),cli:path.join(root,'agents','agent-cli.cjs')};
const agentBridge=require('./agents/agent-bridge.cjs').create({...agentCommand,limitFile:path.join(data,'limit-memory.local.json')});
// Team mode: off by default. When on, the snapshot goes to the team server after readings, at most once a minute.
const teamShare=require('./team/team-share.cjs').sharer({log:message=>console.warn('Pacer team mode: '+message)});
// Agents can ask for a new reading when theirs is too old (see refresh-request.cjs).
const agentRequests=require('./agents/refresh-request.cjs').listener({
 dir:path.join(require('node:os').homedir(),'.pacer'),enabled:()=>!quitting&&settings.agents.enabled,renew:renewForAgent
});
const attemptLog=require('./providers/attempt-log.cjs').create({file:path.join(data,'reading-attempts.local.json')});
let agentReportError=false,keyNotice=null,keyConflict='';
const hotkeys=require('./settings/shortcuts.cjs').controller({
 os:globalShortcut,watch:require('./settings/shortcut-native.cjs').watch,mac:isMac,
 show:()=>{if(win&&!win.isDestroyed())fullScreen?.peek().catch(()=>{keyNotice='Could not preview the dashboard. Open Settings to check the shortcuts.';send()})},
 hide:()=>fullScreen?.unpeek(),
 toggle:()=>{if(!fullScreen||quitting)return;if(fullScreen.active)fullScreen.exit();else fullScreen.enter().catch(()=>{})},
 onError:message=>{keyNotice=message;send()},
 onConflict:message=>{keyConflict=message;send()}
});
last.push(M.off('Gemini','connecting','Waiting for Google usage.'));dashboardData.push(Dashboard.build('Gemini',null));
const Gemini=require('./providers/gemini.cjs'),gemini=Gemini.create();
const mac=isMac?require('./mac/mac-collector.cjs').create({data}):null;
const enabled=item=>settings.providers.includes(item.name);
const sourceStartAt=Date.now();let sourceConfig={};try{sourceConfig=JSON.parse(fs.readFileSync(path.join(data,'source-launchers.json'),'utf8'));}catch{}
if(!isMac)for(const {name,exe} of Sources.SOURCES){
 const bundled=path.join(installation,'collectors',name,exe);
 if(!sourceConfig[name]&&fs.existsSync(bundled))sourceConfig[name]=bundled;
}
const WeeklyHistory=require('./usage/weekly-history-store.cjs');function createReadings(){return new(require('./providers/provider-readings.cjs').Store)({weekdayWeights:true,schedule:settings.completed?settings.schedule:undefined,history:new WeeklyHistory.History({file:path.join(data,'weekly-samples.local.json'),allowanceFile:path.join(data,'daily-allowances.local.json'),claudeFile:WeeklyHistory.claudeQuotaFile(sourceConfig)})});}
readingStore=createReadings();
checks=createManualChecks(readingStore);
refreshes=createRefreshes();
recovery=createRecovery(readingStore);
const sourceManager=Sources.create({config:sourceConfig,quitting:()=>quitting,reachable:async port=>!!(await L.read(port)),exists:fs.existsSync,running:file=>new Promise(resolve=>execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command','$pacerFile=$env:PACER_LAUNCHER_PATH; $pacerName=[IO.Path]::GetFileNameWithoutExtension($pacerFile); $pacerFound=@(Get-Process -Name $pacerName -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $pacerFile }); if($pacerFound.Count -gt 0){"running"}else{"stopped"}'],{windowsHide:true,timeout:10000,env:{...process.env,PACER_LAUNCHER_PATH:file}},(err,out)=>resolve(Sources.processState(err,out)))),launch:file=>new Promise((resolve,reject)=>{const child=require('node:child_process').spawn(file,[],{cwd:path.dirname(file),windowsHide:true,detached:true,stdio:'ignore'});child.once('error',reject);child.once('spawn',()=>{child.unref();resolve();});})});
function saveSourceState(){fs.writeFileSync(path.join(data,'SOURCE-LAUNCH-STATUS.json'),JSON.stringify({checkedAt:new Date().toISOString(),state:[...sourceManager.states.values()],recovery:sourceManager.recoveryState(),launchAttempts:[...sourceManager.attempts.keys()],windowsAutostart:false},null,2));}
const detectCli=Setup.discovery({
 installed:name=>name==='Gemini'?!!Gemini.binary():isMac&&require('./mac/mac-collector.cjs').installed(name),
 read:(name,force)=>name==='Gemini'?gemini.read(force):mac.read(name,force)
});
async function setupCheck(name,connect){
 if(name==='Gemini'||isMac)return detectCli(name,connect,settings.providers.includes(name));
 const source=Sources.SOURCES.find(s=>s.name===name);
 const read=()=>L.read(source.port,{timeout:2500});
 let raw=await read();
 if(connect&&!raw){
  if(!sourceConfig[name])return 'unavailable';
  const startedAt=Date.now();
  const entries=await sourceManager.retry(name);
  const state=entries.find(row=>row.name===name)?.state;
  if(state==='unconfirmed')return 'waiting';
  if(state==='offline')return 'unavailable';
  for(let i=0;i<9&&!raw&&Date.now()-startedAt<12500;i++){
   await new Promise(r=>setTimeout(r,500));raw=await read();
   if(!raw&&name==='Codex'){
    const log=path.join(path.dirname(sourceConfig[name]),'tray-error.local.txt');
    try{
     if(fs.statSync(log).mtimeMs>=startedAt-25&&/Codex executable not found/i.test(fs.readFileSync(log,'utf8')))return 'unavailable';
    }catch{}
   }
  }
 }
 return Setup.classify(name,raw);
}
async function applySettings(value,options){
 let saved,undo;
 try{undo=hotkeys.set(value.shortcuts)}catch(error){error.code??='shortcut';throw error}
 try{saved=agentBridge.apply(settings,value,s=>Setup.save(settingsFile,s),options)}
 catch(error){undo();throw error}
 keyNotice=null;
 if(!saved.agents.enabled)agentReportError=false;
 refreshAll.stop();refreshes.stop();
 settings=saved;
 duetReader.poll(true);
 readingStore=createReadings();
 checks=createManualChecks(readingStore);
 refreshes=createRefreshes();
 recovery=createRecovery(readingStore);
 last=Setup.names.map(n=>M.off(n,'connecting','Waiting for usage.'));
 dashboardData=Setup.names.map(n=>Dashboard.build(n,null));
 send();
 if(win||phoneShare.active){phoneShare.notify();ensureSources();}
}
async function ensureSources(){
 const selected=settings.providers;
 if(isMac)return poll(selected);
 const ready=sourceManager.ensure(selected);
 poll(selected);
 await ready;
 if(selected!==settings.providers||quitting)return;
 try{saveSourceState()}catch{}
 await poll(selected.filter(n=>n!=='Gemini'));
}
function recoverSources(names){if(isMac)return;sourceManager.recover(names).then(states=>{if(states.length)saveSourceState();}).catch(()=>{});}
let prefs={...require('./desktop/preview.cjs').defaults,alwaysOnTop:true,heightOverride:null,bounds:null,anchor:'over',orientation:'horizontal',placements:{},userSized:{horizontal:false,vertical:false}};try{const s=JSON.parse(fs.readFileSync(prefPath));prefs={...prefs,...s,alwaysOnTop:s.alwaysOnTop!==false,heightOverride:s.heightOverride==null?null:P.height(s.heightOverride)};}catch{}
prefs.orientation=O.normalize(prefs.orientation);if(!prefs.placements||typeof prefs.placements!=='object')prefs.placements={};
prefs.userSized={horizontal:prefs.userSized?.horizontal===true,vertical:prefs.userSized?.vertical===true};
function restorableBounds(){const actual=win.getBounds(),saved=prefs.placements?.[prefs.orientation]?.bounds||prefs.bounds;return userBoundsGesture?actual:NativeBounds.restore(actual,saved);}
function capturePlacement(force=userBoundsGesture){if(!win||win.isDestroyed())return;const actual=win.getBounds(),saved=prefs.placements?.[prefs.orientation]?.bounds||prefs.bounds;if(!force&&NativeBounds.near(actual,saved))return;prefs.bounds=actual;prefs.placements[prefs.orientation]={bounds:{...prefs.bounds},anchor:prefs.anchor,overlayBounds:prefs.overlayBounds||null,overlayAnchor:prefs.overlayAnchor||null};}
function persist(force=userBoundsGesture){capturePlacement(force);fs.writeFileSync(prefPath,JSON.stringify(prefs,null,2));}
function configureDetails(){
 if(detailWin&&!detailWin.isDestroyed())return;
 detailWin=new BrowserWindow({width:1000,height:800,title:'Pacer details',icon:iconPath,frame:false,thickFrame:true,show:false,resizable:true,maximizable:false,minimizable:false,fullscreenable:false,skipTaskbar:true,backgroundColor:'#14202e',hasShadow:true,webPreferences:{preload:path.join(root,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,partition:'pacer-details-memory'}});detailWin.setMinimumSize(280,240);detailWin.on('always-on-top-changed',()=>{if(!detailWin.isDestroyed()&&detailWin.isAlwaysOnTop()!==prefs.alwaysOnTop)syncPin();});detailWin.removeMenu?.();detailWin.setAlwaysOnTop(prefs.alwaysOnTop,prefs.alwaysOnTop?'pop-up-menu':'normal');detailWin.webContents.setWindowOpenHandler(()=>({action:'deny'}));detailWin.webContents.on('will-navigate',(e,url)=>{if(url!==pathToFileURL(path.join(root,'index.html')).href)e.preventDefault();});detailWin.webContents.session.setPermissionRequestHandler((_w,_p,c)=>c(false));detailWin.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,c)=>c({cancel:true}));detailWin.on('close',e=>{if(!quitting){e.preventDefault();collapseDashboard(true);}});detailWin.on('will-resize',()=>{hover.hold('sizing',true,Date.now());clearTimeout(resizeRelease);resizeRelease=setTimeout(()=>hover.hold('sizing',false,Date.now()),1100);});detailWin.on('resized',()=>{hover.hold('sizing',false,Date.now());expandedChosen={width:detailWin.getBounds().width,height:detailWin.getBounds().height};detailWin.setBounds(E.clamp(detailWin.getBounds(),screen.getDisplayMatching(detailWin.getBounds()),prefs.alwaysOnTop));});detailWin.on('will-move',()=>{hover.hold('moving',true,Date.now());clearTimeout(moveRelease);moveRelease=setTimeout(()=>{hover.hold('moving',false,Date.now());userBoundsGesture=false;},900);});detailWin.webContents.once('did-finish-load',send);detailWin.loadFile('index.html');
}
function expandDashboard(manual=false){
 if(!win||win.isDestroyed()||fullScreen?.active)return;if(expanded){if(manual){hover.manual=true;detailWin.show();detailWin.focus();}send();return;}
 configureDetails();compactBounds={...win.getBounds()};expanded=true;hover.open(manual);const d=P.chooseDisplay(win.getBounds(),screen.getAllDisplays());detailWin.setBounds(E.detailBounds(win.getBounds(),d,prefs.alwaysOnTop,prefs.orientation,expandedChosen));if(manual){detailWin.show();detailWin.focus();}else detailWin.showInactive();send();poll();
}
function collapseDashboard(force=false){
 if(!expanded||(hover.holds.size&&!force))return;expandedChosen={width:detailWin.getBounds().width,height:detailWin.getBounds().height};expanded=false;hover.close(Date.now());hover.holds.delete('editing');hover.holds.delete('gesture');detailWin.hide();compactBounds=null;send();
}
function tickHover(){
 if(!expanded||!win||win.isDestroyed()||!win.isVisible()||fullScreen?.active)return;const now=Date.now(),point=screen.getCursorScreenPoint(),over=E.inside(point,win.getBounds())||(expanded&&detailWin?.isVisible()&&E.inside(point,detailWin.getBounds()));hover.pointer(nativeHoverInside&&over,now);const due=hover.due(now);if(due==='collapse')collapseDashboard();
}
async function withVerification(action){collapseDashboard(true);hover.hold('verification',true,Date.now());try{return await action();}finally{hover.hold('verification',false,Date.now());hover.close(Date.now());}}
function installShortcut(){
 const shortcutPath=path.join(app.getPath('appData'),'Microsoft','Windows','Start Menu','Programs','Pacer Preview.lnk'),options=I.shortcut(process.execPath,iconPath);
 if(fs.existsSync(shortcutPath)&&shell.readShortcutLink(shortcutPath).target.toLowerCase()!==process.execPath.toLowerCase())throw new Error('An unrelated Pacer Strip shortcut already exists; it was not overwritten.');
 if(!shell.writeShortcutLink(shortcutPath,'create',options))throw new Error('The requested Start Menu shortcut could not be created.');
 const read=shell.readShortcutLink(shortcutPath);fs.writeFileSync(path.join(data,'START-MENU-SHORTCUT.json'),JSON.stringify({shortcutPath,...read},null,2));
}
async function verifyIdentity(){if(isMac)return;
 if(!win||win.isDestroyed())return;const owner=win;
 const handle=owner.getNativeWindowHandle().readBigUInt64LE().toString();
 const native=await new Promise(resolve=>execFile(path.join(root,'IdentityProbe.exe'),[handle],{windowsHide:true,timeout:10000,maxBuffer:100000},(error,out)=>{try{resolve(error?{error:error.message}:JSON.parse(out));}catch{resolve({error:'Identity verification could not be parsed.'});}}));
 if(owner.isDestroyed()||owner!==win)return;
 const executableIcon=await app.getFileIcon(process.execPath,{size:'normal'});fs.writeFileSync(path.join(data,'executable-icon.png'),executableIcon.toPNG());
 if(owner.isDestroyed()||owner!==win)return;fs.writeFileSync(path.join(data,'WINDOW-IDENTITY.json'),JSON.stringify({verifiedAt:new Date().toISOString(),pid:process.pid,executable:process.execPath,appId:I.APP_ID,details:I.details(process.execPath,iconPath),iconPath,visible:owner.isVisible(),bounds:owner.getBounds(),orientation:prefs.orientation,alwaysOnTop:owner.isAlwaysOnTop(),native},null,2));
}
function probe(handle){return new Promise(resolve=>{execFile(path.join(root,'TaskbarProbe.exe'),handle?['--inspect',handle]:[],{windowsHide:true,timeout:3000,maxBuffer:100000},(err,out)=>{if(err){geometryError='Taskbar detection unavailable; adjustable height is available.';return resolve(null);}try{const result=JSON.parse(out);geometryError=null;resolve(result);}catch{geometryError='Taskbar geometry could not be parsed.';resolve(null);}});});}
async function detect(){if(isMac)return;const result=await probe();if(result)bars=result.bars.map(b=>({...b,dipRect:screen.screenToDipRect(null,b.rect)}));}
function display(){return win?screen.getDisplayMatching(win.getBounds()):screen.getPrimaryDisplay();}
function barFor(d){return bars.reduce((best,b)=>P.intersection(b.dipRect,d.bounds)>P.intersection(best?.dipRect||{x:0,y:0,width:0,height:0},d.bounds)?b:best,null);}
function desiredHeight(d){const stored=prefs.placements[prefs.orientation]?.bounds;if(prefs.orientation==='vertical')return O.size('vertical',48,stored).height;if(prefs.userSized.horizontal&&stored)return O.size('horizontal',48,stored).height;if(prefs.heightOverride!==null)return P.height(prefs.heightOverride);const bar=barFor(d);if(bar){const r=bar.dipRect;return P.height(Math.min(r.width,r.height));}const r=d.bounds,w=d.workArea,gap=Math.max(w.y-r.y,r.y+r.height-w.y-w.height);return gap>=28&&gap<=80?P.height(gap):48;}
function send(){if(!win||win.isDestroyed())return;const d=display(),bar=barFor(d),state={keyNotice:[keyConflict,keyNotice].filter(Boolean).join(' ')||null,shortcuts:settings.shortcuts,agentReportError,agentsEnabled:settings.agents.enabled,refresh:refreshAll.state,checks:{...checks.states},schedule:settings.schedule,models:last.filter(enabled),orientation:prefs.orientation,alwaysOnTop:prefs.alwaysOnTop,height:win.getBounds().height,dashboardManual:hover.manual,detailsOpen:expanded,dashboard:visibleAccounts(),geometry:{detected:!!bar,physicalThickness:bar?Math.min(bar.rect.width,bar.rect.height):null,scaleFactor:d.scaleFactor,source:prefs.heightOverride!==null?'manual':bar?'Windows taskbar':'fallback',reason:geometryError},now:Date.now()};win.webContents.send('strip-state',{...state,expanded:false});if(detailWin&&!detailWin.isDestroyed())detailWin.webContents.send('strip-state',{...state,expanded:true,height:detailWin.getBounds().height});fullScreen?.broadcast(state);}
function safe(bounds,d,remember=false){const result=P.accessible(bounds,d,O.overlay(prefs.orientation,prefs.alwaysOnTop));if(prefs.orientation==='horizontal'&&!prefs.alwaysOnTop&&!P.same(bounds,result)){if(remember&&!prefs.overlayBounds){prefs.overlayBounds=bounds;prefs.overlayAnchor=prefs.anchor;}prefs.anchor=null;}return result;}
function syncPin(){win.setAlwaysOnTop(prefs.alwaysOnTop,prefs.alwaysOnTop?'pop-up-menu':'normal');if(detailWin&&!detailWin.isDestroyed())detailWin.setAlwaysOnTop(prefs.alwaysOnTop,prefs.alwaysOnTop?'pop-up-menu':'normal');}
function top(value){
 const b=win.getBounds(),d=display();
 if(!value){const target=P.accessible(b,d,false);if(!P.same(b,target)){prefs.overlayBounds=b;prefs.overlayAnchor=prefs.anchor;prefs.anchor=null;}prefs.alwaysOnTop=false;win.setBounds(safe(target,d));win.setAlwaysOnTop(false,'normal');}
 else{prefs.alwaysOnTop=true;win.setAlwaysOnTop(true,'pop-up-menu');if(prefs.overlayBounds){const all=screen.getAllDisplays(),targetDisplay=P.chooseDisplay(prefs.overlayBounds,all);win.setBounds(O.restore(prefs.overlayBounds,all,desiredHeight(targetDisplay),prefs.alwaysOnTop,prefs.orientation));prefs.anchor=prefs.overlayAnchor||null;prefs.overlayBounds=null;prefs.overlayAnchor=null;}}
 win.show();win.moveTop();syncPin();persist();send();
}
function place(mode,d=display()){collapseDashboard(true);prefs.anchor=prefs.orientation==='vertical'?'above':mode;const h=desiredHeight(d),b=O.target(barFor(d),d,h,mode==='above',prefs.alwaysOnTop,prefs.orientation,win.getBounds());win.setBounds(safe(b,d));win.show();persist();send();}
function retrieve(){return serialMode(retrieveDesktop);}async function retrieveDesktop(){if(!win||win.isDestroyed()){await configureCompact();startDesktopWork();if(prefs.fullscreen.active){await fullScreen.enter();return;}}if(fullScreen?.retrieve())return;const all=screen.getAllDisplays(),b=restorableBounds(),d=P.chooseDisplay(b,all),target=O.restore({...b,height:desiredHeight(d)},all,desiredHeight(d),prefs.alwaysOnTop,prefs.orientation);win.setBounds(safe(target,d,true));win.show();win.moveTop();win.focus();syncPin();persist();send();poll();}
function publish(name,pair){
 const index=Setup.names.indexOf(name);
 last[index]=pair.model;dashboardData[index]=pair.dashboard;
 attemptLog.record(name,pair.dashboard.collection);
 agentBridge.remember(settings,dashboardData,{team:teamShare.view().enabled});
 if(settings.agents.enabled)agentReportError=!agentBridge.update(settings,dashboardData);
 // Runs in the background and never throws. With team mode off it returns at once without any network call.
 teamShare.reading(at=>({report:agentBridge.full(settings,dashboardData,at),history:readingStore.history?.daily(settings.schedule,settings.providers,at)??[]}));
 localReadAt=new Date().toISOString();
 send();phoneShare.notify();
}
function createManualChecks(store){
 return require('./providers/manual-refresh.cjs').create({
  onState:()=>{if(!quitting&&readingStore===store)send()},
  onStatus:(name,raw)=>{
   if(quitting||readingStore!==store||!settings.providers.includes(name))return false;
   const pair=store.update(name,raw);
   publish(name,pair);
   return pair.model.collection.state==='connected';
  }
 });
}
function createRefreshes(){
 return require('./providers/provider-refresh.cjs').create({
  begin(name,manual){
   if(manual)checks.states[name]={state:'checking',message:'Checking…'};
   const index=Setup.names.indexOf(name),pair=readingStore.begin(name);
   last[index]=pair.model;dashboardData[index]=pair.dashboard;
   send();
  },
  read(name,force){
   if(name==='Gemini')return gemini.read(force);
   if(isMac)return mac.read(name,force);
   return L.read(Sources.SOURCES.find(s=>s.name===name).port);
  },
  receive(name,raw,manual){
   if(quitting||checks.busy(name)||!manual&&recovery.busy(name)||!settings.providers.includes(name))return;
   const pair=readingStore.update(name,raw);
   if(isMac||name==='Gemini'){
    const observed=Date.parse(pair.model.collection.sourceObservedAt);
    const good=pair.model.collection.state==='connected'&&Date.now()-observed<=900000;
    if(manual||good&&checks.states[name]?.state==='error')checks.states[name]=good?
     {state:'success',message:'Check complete',observedAt:pair.model.collection.sourceObservedAt}:
     {state:'error',message:'No current reading. Check your sign-in and try again.'};
   }else{
    sourceManager.observe(name,!!raw);
    if(pair.model.collection.state==='connected')checks.observe(name,raw);
    if(!raw)recoverSources([name]);
   }
   publish(name,pair);
   if(!isMac&&name!=='Gemini'&&needsWeeklyRefresh(pair.dashboard,Date.now()))checkSource(name);
  }
 });
}
// Early retries and readings for agents. They stay quiet: the check button keeps showing the user's own checks.
function createRecovery(store){
 return require('./providers/reading-recovery.cjs').create({
  async force(name){
   if(isMac||name==='Gemini')return name==='Gemini'?gemini.read(true):mac.read(name,true);
   refreshes.cancel(name);
   return (await L.refresh(name))?.raw??L.read(Sources.SOURCES.find(s=>s.name===name).port);
  },
  status:name=>isMac||name==='Gemini'?null:L.read(Sources.SOURCES.find(s=>s.name===name).port),
  publish(name,raw){
   if(quitting||readingStore!==store||checks.busy(name)||!settings.providers.includes(name))return;
   if(!isMac&&name!=='Gemini')sourceManager.observe(name,!!raw);
   publish(name,store.update(name,raw));
  }
 });
}
function renewForAgent(name){
 if(!settings.providers.includes(name)||checks.busy(name))return;
 const port=Sources.SOURCES.find(s=>s.name===name)?.port;
 return require('./providers/reading-recovery.cjs').forAgent({
  renew:n=>recovery.renew(n),
  offline:n=>!isMac&&n!=='Gemini'&&readingStore.view(n).model.collection.state==='offline',
  relaunch:n=>sourceManager.recover([n]),
  save:saveSourceState,
  answers:async()=>!!await L.read(port),
  quitting:()=>quitting
 })(name);
}
function checkSource(name){
 if(quitting||!settings.providers.includes(name))return;
 if(isMac||name==='Gemini')return refreshes.poll(name,true);
 refreshes.cancel(name);
 return checks.check(name);
}
async function poll(names=Setup.names){
 if(quitting)return;
 if(names.includes('Claude'))duetReader.poll();
 const selected=names.filter(name=>settings.providers.includes(name)&&!checks.busy(name)&&!recovery.busy(name));
 await Promise.all(selected.map(name=>refreshes.poll(name)));
}
const needsWeeklyRefresh=require('./usage/reset-check.cjs').create();
function pollScheduled(){
 if(quitting)return;
 recovery.tick(dashboardData.filter(row=>enabled(row)&&!checks.busy(row.name)));
 if(phoneShare.active||win?.isVisible()||fullScreen?.active)return poll();
 // Check every enabled provider for rollover while the dashboard is hidden.
 if(!localReadAt||Date.now()-Date.parse(localReadAt)>=60000)return poll();
}
function setHeight(value){collapseDashboard(true);if(prefs.orientation==='vertical')return;prefs.userSized.horizontal=false;prefs.heightOverride=value==null?null:P.height(value);const d=display(),b=win.getBounds();win.setBounds(safe({...b,height:desiredHeight(d)},d));persist();send();}
function setOrientation(mode){
 if(fullScreen?.active)fullScreen.exit();collapseDashboard(true);mode=O.normalize(mode);if(mode===prefs.orientation)return;clearTimeout(saveTimer);persist();const previous=win.getBounds(),saved=prefs.placements[mode];prefs.orientation=mode;prefs.anchor=saved?.anchor||null;prefs.overlayBounds=saved?.overlayBounds||null;prefs.overlayAnchor=saved?.overlayAnchor||null;const all=screen.getAllDisplays(),d=P.chooseDisplay(previous,all),target=O.change(previous,saved?.bounds,all,desiredHeight(d),prefs.alwaysOnTop,mode);win.setMinimumSize(O.minimum(mode).width,O.minimum(mode).height);win.setBounds(safe(target,P.chooseDisplay(target,all),true));persist();send();
}
async function verifyFullscreenTheme(keepDark=false){try{await require('./diagnostics/verify-fullscreen-theme.cjs')({fullScreen,win,prefs,persist,send,data,fs,path,keepDark});}catch(e){fs.writeFileSync(path.join(data,'FULLSCREEN-THEME-ERROR.txt'),String(e.stack||e));}}
async function verifyPhone(){return verifyMobile();}
function verifyFullscreenState(){if(!win||win.isDestroyed()){mobileState();return;}const w=fullScreen.window;fs.writeFileSync(path.join(data,'FULLSCREEN-STATE-VERIFICATION.json'),JSON.stringify({at:new Date().toISOString(),pid:process.pid,version:require('./package.json').version,fullscreen:fullScreen.state(),native:{fullscreen:!!w&&!w.isDestroyed()&&w.isFullScreen(),visible:!!w&&!w.isDestroyed()&&w.isVisible(),bounds:w&&!w.isDestroyed()?w.getBounds():null},compact:{visible:win.isVisible(),bounds:win.getBounds(),orientation:prefs.orientation,alwaysOnTop:win.isAlwaysOnTop()},localReadAt,existingPacerLaunchAttempts:[...sourceManager.attempts.keys()]},null,2));}
async function verifyManualChecks(){await require('./diagnostics/verify-manual.cjs')({fullScreen,checks,poll,prefs,win,data,fs,path});}
async function verifyNativeAllowanceBars(){const original=JSON.parse(JSON.stringify(prefs.fullscreen)),mode=fullScreen.active;try{if(!mode)await fullScreen.enter();await verifyAllowanceBars();}finally{if(!mode){fullScreen.exit();prefs.fullscreen=original;persist();send();}fs.writeFileSync(path.join(data,'NATIVE-ALLOWANCE-RESTORE.json'),JSON.stringify({at:new Date().toISOString(),initialFullscreen:mode,finalFullscreen:fullScreen.active,settingsPreserved:JSON.stringify(original)===JSON.stringify(prefs.fullscreen)},null,2));}}
async function verifyAllowanceBars(){await require('./diagnostics/verify-allowance-bars.cjs')({app,BrowserWindow,win,fullScreen,prefs,screen,poll,send,dashboard:()=>dashboardData,models:()=>last,data,root,fs,path});}
async function verifyWeekdayWeights(){await require('./diagnostics/verify-weekday-weights.cjs')({app,BrowserWindow,win,fullScreen,prefs,poll,dashboard:()=>dashboardData,models:()=>last,data,root,fs,path});}
async function verifyFullscreenPlots(){await require('./diagnostics/verify-fullscreen-plots.cjs')({fullScreen,win,prefs,screen,send,poll,dashboard:()=>dashboardData,data,fs,path});}
async function verifyFullscreen(){try{await require('./diagnostics/verify-fullscreen.cjs')({fullScreen,win,prefs,screen,persist,send,poll,dashboard:()=>dashboardData,data,fs,path,setOrientation,getLocalReadAt:()=>localReadAt});}catch(e){fs.writeFileSync(path.join(data,'fullscreen-verification-error.txt'),String(e.stack||e));}}
async function verifyResize(){try{await withVerification(()=>require('./diagnostics/verify-resize.cjs')({win,prefs,O,P,display,displays:()=>screen.getAllDisplays(),setOrientation,top,retrieve,persist,send,poll,models:()=>last,data,fs,path,execFile,metrics}));await withVerification(verifyLive);}catch(e){fs.writeFileSync(path.join(data,'resize-verification-error.txt'),String(e.stack||e));}}
async function verifyOrientation(){try{await withVerification(()=>require('./diagnostics/verify-orientation.cjs')({win,prefs,O,P,F:require('./usage/format.cjs'),display,displays:()=>screen.getAllDisplays(),setOrientation,top,retrieve,persist,send,poll,models:()=>last,trace:actionTrace,data,fs,path}));await withVerification(verifyLive);}catch(e){fs.writeFileSync(path.join(data,'orientation-verification-error.txt'),String(e.stack||e));}}
function menu(){if(!win||win.isDestroyed()){openPhone();return;}if(fullScreen?.active){const popup=Menu.buildFromTemplate([{label:'Mobile View / paired devices',click:openPhone},{label:'Move Fullscreen to display',submenu:fullScreen.displays().map(d=>({label:d.label,type:'radio',checked:d.id===fullScreen.state().display?.id,click:()=>fullScreen.enter(d.id).catch(()=>{})}))},{label:'Horizontal strip',click:()=>setOrientation('horizontal')},{label:'Vertical column',click:()=>setOrientation('vertical')},{label:'Exit Fullscreen',accelerator:'Esc',click:()=>fullScreen.exit()},{type:'separator'},{label:'Quit Pacer Strip',click:()=>{quitting=true;app.quit();}}]);popup.popup({window:fullScreen.window});return popup;}hover.hold('menu',true,Date.now());const d=display(),bar=barFor(d),template=[{label:'Settings',click:()=>setupWindow.open(win)},{label:'Mobile View / paired devices',click:openPhone},{label:expanded?'Close details':'Open details (Ctrl+D)',click:()=>expanded?collapseDashboard(true):expandDashboard(true)},{label:'Keep dashboard open',type:'checkbox',checked:expanded&&hover.manual,enabled:expanded,click:()=>{hover.manual=!hover.manual;send();}},{type:'separator'},{label:'View',submenu:[...['horizontal','vertical'].map(mode=>({label:mode==='vertical'?'Vertical column':'Horizontal strip',type:'radio',checked:prefs.orientation===mode,click:()=>setOrientation(mode)})),{label:'Fullscreen',type:'radio',checked:false,accelerator:'F11',click:()=>fullScreen.enter().catch(()=>{})}]},{label:'Fullscreen on display',submenu:fullScreen.displays().map(d=>({label:d.label,click:()=>fullScreen.enter(d.id).catch(()=>{})}))},{type:'separator'},{label:'Keep above apps and taskbar',type:'checkbox',checked:prefs.alwaysOnTop,click:()=>top(!prefs.alwaysOnTop)},{type:'separator'},{label:'Place over taskbar',enabled:prefs.alwaysOnTop&&prefs.orientation==='horizontal',click:()=>place('over')},{label:'Place just above taskbar',click:()=>place('above')},{label:'Move to display',submenu:screen.getAllDisplays().map((s,i)=>({label:s.label||'Display '+(i+1),click:()=>place(prefs.anchor||'above',s)}))},{label:'Horizontal strip height',enabled:prefs.orientation==='horizontal',submenu:[{label:'Match taskbar'+(bar?' ('+Math.min(bar.dipRect.width,bar.dipRect.height)+' DIP)':''),type:'radio',checked:prefs.heightOverride===null&&!prefs.userSized.horizontal,click:()=>setHeight(null)},... [40,44,48,56,64,72,80].map(h=>({label:h+' DIP',type:'radio',checked:prefs.heightOverride===h&&!prefs.userSized.horizontal,click:()=>setHeight(h)})),{type:'separator'},{label:'2 DIP taller',click:()=>setHeight(win.getBounds().height+2)},{label:'2 DIP shorter',click:()=>setHeight(win.getBounds().height-2)}]},{label:'Reset / retrieve placement',click:()=>place('above',screen.getPrimaryDisplay())},{type:'separator'},{label:'Check / start existing pacers',click:ensureSources},{label:'Open Codex Pacer',click:()=>shell.openExternal('http://127.0.0.1:4317')},{label:'Open Claude Pacer',click:()=>shell.openExternal('http://127.0.0.1:4318')},{type:'separator'},{label:'Hide strip',click:()=>win.hide()},{label:'Quit strip',click:()=>{quitting=true;app.quit();}}];const nativeMenu=Menu.buildFromTemplate(template);nativeMenu.popup({window:expanded?detailWin:win,callback:()=>hover.hold('menu',false,Date.now())});return nativeMenu;}
function configureCompact(){
 if(win&&!win.isDestroyed())return Promise.resolve(win);if(desktopOpening)return desktopOpening;
 desktopOpening=(async()=>{await detect();const primary=screen.getPrimaryDisplay(),h=desiredHeight(primary),rawInitial=prefs.bounds?O.restore({...prefs.bounds,height:h},screen.getAllDisplays(),h,prefs.alwaysOnTop,prefs.orientation):O.target(barFor(primary),primary,h,false,prefs.alwaysOnTop,prefs.orientation),initialDisplay=P.chooseDisplay(rawInitial,screen.getAllDisplays()),initial=safe(rawInitial,initialDisplay,true);
  win=new BrowserWindow({...initial,title:I.APP_NAME,icon:iconPath,skipTaskbar:false,frame:false,thickFrame:true,show:false,resizable:true,maximizable:false,minimizable:false,fullscreenable:false,backgroundColor:'#142e24',hasShadow:false,autoHideMenuBar:true,webPreferences:{preload:path.join(root,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,partition:'pacer-strip-memory'}});if(!P.same(win.getBounds(),initial))win.setBounds(initial);fs.writeFileSync(path.join(data,'STARTUP-PLACEMENT.json'),JSON.stringify({requested:rawInitial,restored:win.getBounds(),alwaysOnTop:prefs.alwaysOnTop,insideWorkArea:P.same(win.getBounds(),P.accessible(win.getBounds(),initialDisplay,false))},null,2));if(!isMac){win.setAppDetails(I.details(process.execPath,iconPath));win.setSkipTaskbar(false);win.setThumbnailToolTip(I.APP_NAME);}win.setMinimumSize(O.minimum(prefs.orientation).width,O.minimum(prefs.orientation).height);win.on('always-on-top-changed',()=>{if(!win.isDestroyed()&&win.isAlwaysOnTop()!==prefs.alwaysOnTop)syncPin();});win.removeMenu?.();win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(e,url)=>{if(url!==pathToFileURL(path.join(root,'index.html')).href)e.preventDefault();});win.webContents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,callback)=>callback({cancel:true}));

  win.on('close',e=>{if(!quitting){e.preventDefault();collapseDashboard(true);persist();win.hide();}});win.on('will-move',()=>{userBoundsGesture=true;hover.hold('moving',true,Date.now());clearTimeout(moveRelease);moveRelease=setTimeout(()=>{hover.hold('moving',false,Date.now());userBoundsGesture=false;},900);prefs.anchor=null;prefs.overlayBounds=null;prefs.overlayAnchor=null;});win.on('move',()=>{clearTimeout(saveTimer);saveTimer=setTimeout(()=>{const d=display(),b=win.getBounds();const target=safe(b,d);if(!P.same(b,target))win.setBounds(target);persist();send();},200);});
  win.on('will-resize',()=>{userBoundsGesture=true;hover.hold('sizing',true,Date.now());clearTimeout(resizeRelease);resizeRelease=setTimeout(()=>hover.hold('sizing',false,Date.now()),1100);prefs.userSized[prefs.orientation]=true;prefs.anchor=null;prefs.overlayBounds=null;prefs.overlayAnchor=null;});win.on('resize',()=>{capturePlacement();send();clearTimeout(saveTimer);saveTimer=setTimeout(persist,120);});win.on('resized',()=>{clearTimeout(resizeRelease);hover.hold('sizing',false,Date.now());const b=win.getBounds(),d=display(),target=safe(b,d,true);if(!P.same(b,target))win.setBounds(target);persist(userBoundsGesture);userBoundsGesture=false;send();});
  win.once('ready-to-show',()=>{if(!prefs.fullscreen.active){syncPin();win.show();win.moveTop();persist();}});win.webContents.once('did-finish-load',()=>{send();poll();identityTimer=setTimeout(verifyIdentity,1800);if(process.argv.includes('--verify-allowance-bars-native'))setTimeout(verifyNativeAllowanceBars,2500);if(process.argv.includes('--verify-allowance-bars'))setTimeout(verifyAllowanceBars,2500);if(process.argv.includes('--verify-weekday-weights'))setTimeout(verifyWeekdayWeights,2500);if(process.argv.includes('--verify-fullscreen-plots'))setTimeout(verifyFullscreenPlots,2500);if(process.argv.includes('--verify-fullscreen-theme'))setTimeout(()=>verifyFullscreenTheme(process.argv.includes('--keep-dark')),2500);if(process.argv.includes('--verify-phone'))setTimeout(verifyPhone,2500);if(process.argv.includes('--verify-manual-checks'))setTimeout(verifyManualChecks,2500);if(process.argv.includes('--verify-fullscreen'))setTimeout(verifyFullscreen,2500);if(process.argv.includes('--verify-dashboard'))setTimeout(verifyDashboard,2500);if(process.argv.includes('--verify-pin'))setTimeout(verifyPin,2500);if(process.argv.includes('--verify-orientation'))setTimeout(verifyOrientation,2500);if(process.argv.includes('--verify-resize'))setTimeout(verifyResize,2500);if(verify)setTimeout(async()=>{try{const before=win.getBounds();fs.writeFileSync(path.join(data,'RESTART-VERIFICATION.json'),JSON.stringify({saved:prefs.bounds,restored:before,match:!prefs.bounds||JSON.stringify(prefs.bounds)===JSON.stringify(before)},null,2));if(process.argv.includes('--verify-controls'))await verifyControls();await verifyLive();}catch(e){fs.writeFileSync(path.join(data,'verification-error.txt'),String(e.stack||e));}},1500);});await win.loadFile(path.join(root,'index.html'));return win;

 })().finally(()=>{desktopOpening=null;});return desktopOpening;
}
function startDesktopWork(){if(hoverInterval)return;
  hotkeys.resume();
  if(!isMac){nativeWatcher=require('node:child_process').spawn(path.join(root,'HoverWatch.exe'),[String(process.pid),process.execPath],{windowsHide:true,stdio:['ignore','pipe','ignore']});let hoverBuffer='';nativeWatcher.stdout.on('data',chunk=>{hoverBuffer+=chunk.toString();let at;while((at=hoverBuffer.indexOf('\n'))>=0){nativeHoverInside=hoverBuffer.slice(0,at).trim()==='inside';hoverBuffer=hoverBuffer.slice(at+1);tickHover();}});nativeWatcher.on('error',()=>{});nativeWatcher.on('exit',()=>{nativeHoverInside=false;});}
hoverInterval=setInterval(tickHover,40);probeTimer=setInterval(metrics,60000);
}
async function enterMobile(address,options){
 const sharing=await phoneShare.start(address,options);
 if(sharing.active){phoneWindow?.send();await poll()}
 return phoneShare.state();
}
async function mobileState(){fs.writeFileSync(path.join(data,'MOBILE-STATE.json'),JSON.stringify({at:new Date().toISOString(),version:app.getVersion(),pid:process.pid,mobileOnly:false,duetStatus:duetReader.view()?.status||'absent',sharing:{transport:phoneShare.state().transport,pairing:!!phoneShare.state().qr,connected:phoneShare.state().connected,active:phoneShare.active,devices:phoneShare.pairings.list().length,waiting:phoneShare.state().waiting,stats:phoneShare.state().stats},windows:BrowserWindow.getAllWindows().map(w=>({title:w.getTitle(),visible:w.isVisible()})),desktopTimers:{hover:!!hoverInterval,geometry:!!probeTimer,nativeWatcher:!!nativeWatcher},localReadAt},null,2));}
function mobileContext(){return {app,BrowserWindow,phoneWindow,phoneShare,fullScreen,win:()=>win,prefs,enterMobile,retrieve,persist,poll,send,dashboard:()=>dashboardData,models:()=>last,data,root,fs,path,getLocalReadAt:()=>localReadAt,mobileOnly:()=>false,mobileState};}
async function measureMobile(smoke=false){try{await require('./diagnostics/measure-mobile.cjs')(mobileContext(),{smoke});}catch(e){fs.writeFileSync(path.join(data,'MOBILE-PERFORMANCE-ERROR.txt'),String(e.stack||e));}}
async function verifyMobileRestart(phase){try{await require('./diagnostics/verify-mobile-restart.cjs')(mobileContext(),phase);}catch(e){fs.writeFileSync(path.join(data,'MOBILE-RESTART-ERROR.txt'),String(e.stack||e));}}
async function verifyMobile(){try{await require('./diagnostics/verify-mobile.cjs')(mobileContext());}catch(e){fs.writeFileSync(path.join(data,'MOBILE-VERIFICATION-ERROR.txt'),String(e.stack||e));}}

function icon(){const img=nativeImage.createFromPath(path.join(root,'pacer-strip.png'));return isMac?img.resize({width:18,height:18}):img;}
async function metrics(){if(!win||win.isDestroyed())return;await detect();if(!win||win.isDestroyed())return;const all=screen.getAllDisplays(),b=restorableBounds(),d=P.chooseDisplay(b,all),h=desiredHeight(d);if(prefs.anchor)win.setBounds(safe(O.target(barFor(d),d,h,prefs.anchor==='above',prefs.alwaysOnTop,prefs.orientation,{...b,height:h}),d,true));else win.setBounds(safe(O.restore({...b,height:h},all,h,prefs.alwaysOnTop,prefs.orientation),d,true));persist();send();fullScreen?.reconcile().catch(()=>{});}
async function verifyPin(){try{await withVerification(()=>require('./diagnostics/verify-pin.cjs')({win,prefs,P,display,top,place,retrieve,persist,send,probe,trace:actionTrace,data,fs,path}));await withVerification(verifyLive);}catch(e){fs.writeFileSync(path.join(data,'pin-verification-error.txt'),String(e.stack||e));}}
async function verifyDashboard(){try{await require('./diagnostics/verify-details.cjs')({win,prefs,screen,hover,expanded:()=>expanded,details:()=>detailWin,compact:()=>win.getBounds(),expand:expandDashboard,collapse:collapseDashboard,setOrientation,top,menu,persist,send,poll,dashboard:()=>dashboardData,data,fs,path,execFile});}catch(e){fs.writeFileSync(path.join(data,'dashboard-verification-error.txt'),String(e.stack||e));}}
async function verifyControls(){
 const pause=()=>new Promise(r=>setTimeout(r,300)),checks=[];
 function check(name,passed,details){checks.push({name,passed:!!passed,details});}
 top(false);check('always-on-top can be disabled',!win.isAlwaysOnTop());top(true);check('always-on-top can be enabled',win.isAlwaysOnTop());
 win.close();check('close hides without exiting',!win.isVisible()&&!win.isDestroyed());retrieve();check('tray retrieval restores a visible window',win.isVisible());
 place('above');await pause();const d=display(),bar=barFor(d);check('above-taskbar placement',!bar||P.intersection(win.getBounds(),bar.dipRect)===0,win.getBounds());
 setHeight(40);await pause();const small=await win.webContents.executeJavaScript('({height:innerHeight,overflow:document.body.scrollHeight>innerHeight})');check('manual height remains legible without vertical overflow',small.height===40&&!small.overflow,small);
 setHeight(null);place('over');await pause();check('automatic height follows taskbar',win.getBounds().height===desiredHeight(display()));
 win.setBounds({x:-50000,y:-50000,width:P.WIDTH,height:48});retrieve();await pause();check('offscreen retrieval reaches a connected display',screen.getAllDisplays().some(s=>P.intersection(win.getBounds(),s.bounds)>1000),win.getBounds());
 place('over');await pause();persist();check('placement persists',JSON.stringify(JSON.parse(fs.readFileSync(prefPath)).bounds)===JSON.stringify(win.getBounds()),win.getBounds());
 fs.writeFileSync(path.join(data,'CONTROL-VERIFICATION.json'),JSON.stringify({verifiedAt:new Date().toISOString(),checks,passed:checks.every(c=>c.passed)},null,2));
}
async function verifyLive(){await poll();await new Promise(r=>setTimeout(r,1000));const handle=win.getNativeWindowHandle().readBigUInt64LE().toString(),native=await probe(handle),bounds=win.getBounds(),d=display(),bar=barFor(d),image=await win.webContents.capturePage();fs.writeFileSync(path.join(data,'strip-preview.png'),image.toPNG());const rendered=await require('./diagnostics/render-probe.cjs')(win);const result={verifiedAt:new Date().toISOString(),orientation:prefs.orientation,electron:process.versions.electron,bounds,display:{bounds:d.bounds,workArea:d.workArea,scaleFactor:d.scaleFactor},taskbar:bar,alwaysOnTop:win.isAlwaysOnTop(),native,rendered,models:last,readOnlyStatusRoutes:[4317,4318],existingPacerLaunchAttempts:[...sourceManager.attempts.keys()],sourceLaunchState:[...sourceManager.states.values()],windowsAutostart:false};fs.writeFileSync(path.join(data,'WINDOW-VERIFICATION.json'),JSON.stringify(result,null,2));}
if(!app.requestSingleInstanceLock()){app.quit();}else{
 async function handleInstance(args){if(args.includes('--quit-strip')){quitting=true;app.quit();return;}if(setupWindow?.focus())return;if(!readyForInstance){pendingInstances.push(args);return;}if(args.includes('--measure-mobile-smoke')){await measureMobile(true);return;}if(args.includes('--measure-mobile')){await measureMobile();return;}if(args.includes('--verify-mobile-restart-prepare')){await verifyMobileRestart('prepare');return;}if(args.includes('--verify-mobile-restart-finish')){await verifyMobileRestart('finish');return;}if(args.includes('--mobile-state')){await mobileState();return;}if(args.includes('--verify-mobile')){await verifyMobile();return;}if(args.includes('--pair-tailscale')){await pairTailscale();return;}if(args.includes('--mobile-view')){openPhone();return;}if(!win||win.isDestroyed())await retrieve();if(args.includes('--verify-allowance-bars-native'))verifyNativeAllowanceBars();else if(args.includes('--verify-allowance-bars'))verifyAllowanceBars();else if(args.includes('--verify-weekday-weights'))verifyWeekdayWeights();else if(args.includes('--verify-fullscreen-plots'))verifyFullscreenPlots();else if(args.includes('--verify-fullscreen-theme'))verifyFullscreenTheme(args.includes('--keep-dark'));else if(args.includes('--verify-phone'))verifyPhone();else if(args.includes('--verify-manual-checks'))verifyManualChecks();else if(args.includes('--fullscreen-state'))verifyFullscreenState();else if(args.includes('--exit-fullscreen'))fullScreen.exit();else if(args.includes('--fullscreen'))fullScreen.enter().catch(()=>{});else if(args.includes('--release-focus')){win.blur();setTimeout(()=>fs.writeFileSync(path.join(data,'FOCUS-RELEASE.json'),JSON.stringify({at:new Date().toISOString(),focused:win.isFocused(),visible:win.isVisible()},null,2)),100);}else if(args.includes('--hide-strip')){persist();win.hide();}else{retrieve();setTimeout(()=>{verifyIdentity();if(args.includes('--verify-fullscreen'))verifyFullscreen();else if(args.includes('--verify-dashboard'))verifyDashboard();else if(args.includes('--verify-pin'))verifyPin();else if(args.includes('--verify-resize'))verifyResize();else if(args.includes('--verify-orientation'))verifyOrientation();else if(args.includes('--verify'))withVerification(verifyLive);},1000);}}
 app.on('second-instance',(_event,args)=>handleInstance(args));
 app.on('window-all-closed',()=>{});app.whenReady().then(async()=>{if(process.argv.includes('--quit-strip')){quitting=true;app.quit();return;}hotkeys.suspend();
  try{hotkeys.restore(settings.shortcuts)}catch{keyNotice='Your saved shortcuts aren’t valid. Choose different shortcuts in Settings.'}
  setupWindow=require('./setup-window.cjs')({dashboard:()=>fullScreen?.active?fullScreen.window:null,hotkeys,resumeKeys:()=>{if(!quitting&&win)hotkeys.resume()},getSettings:()=>({...settings,agentInfo:agentBridge.info(settings,dashboardData),team:teamShare.view(),theme:prefs.fullscreen.theme}),apply:teamShare.applying(applySettings,agentCommand),check:setupCheck,decisions:request=>require('./agents/decision-command.cjs').settingsRequest(path.join(app.getPath('home'),'.pacer'),()=>agentBridge.info(settings,dashboardData).report,request)});if(!settings.completed){if(!await setupWindow.open()){app.quit();return;}prefs.fullscreen={...prefs.fullscreen,active:true};}ensureSources();if(!isMac&&process.argv.includes('--install-shortcut'))try{installShortcut();}catch(e){fs.writeFileSync(path.join(data,'shortcut-error.txt'),e.message);}
  const trusted=e=>fullScreen?.isTrusted(e)||([win?.webContents,detailWin?.webContents].includes(e.sender)&&e.senderFrame?.url===pathToFileURL(path.join(root,'index.html')).href);
  ipcMain.on('strip-ready',e=>{if(trusted(e)){send();poll();}});ipcMain.on('strip-action',(e,action)=>{if(!trusted(e))return;actionTrace.push(action);if(actionTrace.length>12)actionTrace.shift();if(action==='settings'||action==='agent-settings')setupWindow.open(fullScreen.active?fullScreen.window:win,action==='agent-settings'?'agents':'usage');else if(action==='phone')openPhone();else if(action==='fullscreen')fullScreen.enter().catch(()=>{});else if(action==='exit-fullscreen')fullScreen.exit();else if(action==='fullscreen-display-menu')fullScreen.displayMenu();else if(action==='fullscreen-theme'&&fullScreen.isTrusted(e))fullScreen.toggleTheme();else if(action==='pin')top(!prefs.alwaysOnTop);else if(action==='orientation')setOrientation(prefs.orientation==='vertical'?'horizontal':'vertical');else if(action==='menu')menu();else if(action==='hide'){collapseDashboard(true);win.hide();}else if(action==='expand-dashboard')expandDashboard(true);else if(action==='collapse-dashboard')collapseDashboard(true);else if(action==='keep-dashboard-open'){hover.manual=!hover.manual;send();}else if(action==='dashboard-keyboard'&&expanded){hover.manual=true;send();}else if(action==='hover-enter'){nativeHoverInside=true;tickHover();}else if(action==='hover-leave')tickHover();else if(action==='editing-start')hover.hold('editing',true,Date.now());else if(action==='editing-end')hover.hold('editing',false,Date.now());else if(action==='gesture-start')hover.hold('gesture',true,Date.now());else if(action==='gesture-end')hover.hold('gesture',false,Date.now());else if(action==='check-all')refreshAll.run();else if(action.startsWith('check-')){const provider=Setup.names.find(n=>action==='check-'+n.toLowerCase());if(provider)checkSource(provider);}else if(action==='refresh-local')poll();else if(action==='open-codex'||action==='open-claude')shell.openExternal('http://127.0.0.1:'+(action==='open-codex'?4317:4318));});
  fullScreen=Fullscreen({BrowserWindow,Menu,screen,root,path,fs,data,prefs,iconPath,identity:I,compact:()=>win,collapse:collapseDashboard,persist,send,poll,retrieveCompact:retrieve,quitting:()=>quitting});
  if(isMac)Menu.setApplicationMenu(Menu.buildFromTemplate([
   {label:'Pacer',submenu:[{role:'about'},{label:'Settings…',accelerator:'Command+,',click:()=>setupWindow.open(fullScreen?.active?fullScreen.window:win?.isVisible()?win:undefined)},{type:'separator'},{role:'hide'},{role:'quit'}]},
   {role:'editMenu'},{role:'windowMenu'}
  ]));
  phoneWindow=require('./desktop/phone-window.cjs')({BrowserWindow,root,screen,owner:()=>fullScreen?.active?fullScreen.window:win,share:phoneShare});
  ipcMain.handle('phone-control',(e,id,enabled)=>phoneWindow.trusted(e)&&typeof id==='string'&&typeof enabled==='boolean'&&phoneShare.setControl(id,enabled));
  ipcMain.handle('phone-state',e=>phoneWindow.trusted(e)?phoneShare.state():null);ipcMain.handle('phone-start',(e,address)=>phoneWindow.trusted(e)&&typeof address==='string'?enterMobile(address):null);ipcMain.handle('phone-stop',async e=>{if(!phoneWindow.trusted(e))return null;return phoneShare.stop();});ipcMain.handle('phone-pair',e=>phoneWindow.trusted(e)?phoneShare.newPairing():null);ipcMain.handle('phone-forget',(e,id)=>phoneWindow.trusted(e)&&typeof id==='string'?phoneShare.forget(id):false);
  tray=new Tray(icon());tray.setToolTip('Pacer Preview — double-click to show');tray.on('double-click',retrieve);tray.setContextMenu(Menu.buildFromTemplate([{label:'Return to desktop',click:retrieve},{label:'Settings…',click:()=>setupWindow.open(fullScreen?.active?fullScreen.window:win?.isVisible()?win:undefined)},{label:'Mobile View / paired devices',click:openPhone},{label:'Strip options',click:async()=>{await retrieve();menu();}},{type:'separator'},{label:'Quit Pacer',click:()=>{quitting=true;app.quit();}}]));
  require('electron').powerMonitor.on('suspend',()=>hotkeys.cancelPress()).on('lock-screen',()=>hotkeys.cancelPress()).on('resume',()=>{recovery.wake();poll()});pollTimer=setInterval(pollScheduled,15000);requestTimer=setInterval(()=>agentRequests.tick(),500);poll();
  await configureCompact();startDesktopWork();if(prefs.fullscreen.active)await fullScreen.enter();
  if(prefs.mobile?.enabled){
   const chosen=prefs.mobile.transport;
   const address=chosen==='tailscale'||chosen==='tailscale-https'?chosen:mobilePairings.network?.address;
   enterMobile(address,{restore:true,pair:false}).then(s=>{if(!s.active&&!s.retrying&&!quitting)openPhone()});
  }
  for(const event of ['display-added','display-removed','display-metrics-changed'])screen.on(event,metrics);readyForInstance=true;for(const args of pendingInstances.splice(0))handleInstance(args);if(process.argv.includes('--measure-mobile-smoke'))setTimeout(()=>measureMobile(true),1000);if(process.argv.includes('--measure-mobile'))setTimeout(()=>measureMobile(),1000);if(process.argv.includes('--verify-mobile-restart-finish'))setTimeout(()=>verifyMobileRestart('finish'),1500);if(process.argv.includes('--verify-mobile'))setTimeout(verifyMobile,1000);if(process.argv.includes('--mobile-state'))setTimeout(mobileState,1000);if(process.argv.includes('--pair-tailscale'))pairTailscale();else if(process.argv.includes('--mobile-view'))openPhone();
 });app.on('before-quit',()=>{quitting=true;duetReader.dispose();hotkeys.dispose();refreshAll.stop();refreshes.stop();mac?.close();if(settings.completed)persist();phoneShare.dispose();clearInterval(pollTimer);clearInterval(requestTimer);clearInterval(probeTimer);clearInterval(hoverInterval);clearTimeout(resizeRelease);clearTimeout(moveRelease);clearTimeout(saveTimer);globalShortcut.unregisterAll();nativeWatcher?.kill();tray?.destroy();});
}

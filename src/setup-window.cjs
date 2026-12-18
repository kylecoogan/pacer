'use strict';
const {BrowserWindow,ipcMain,shell,screen}=require('electron');
const path=require('path'),{pathToFileURL}=require('url');
const Setup=require('./settings/setup.cjs');
const help={Gemini:'https://antigravity.google/docs/getting-started/?tab=cli',Codex:'https://developers.openai.com/codex/cli/',Claude:'https://code.claude.com/docs/en/quickstart'};
module.exports=function createSetup({getSettings,apply,check,hotkeys,resumeKeys,decisions,dashboard=()=>null}){
 let win,resolve,waiting,page,saving=false,inline=null;
 const dashboardURL=pathToFileURL(path.join(__dirname,'fullscreen.html')).href;
 function release(){
  if(!inline)return;
  const {owner,wc}=inline;
  inline=null;
  owner.removeListener('hide',release);
  wc.removeListener('render-process-gone',release);
  wc.removeListener('did-start-loading',release);
  wc.removeListener('destroyed',release);
  resumeKeys?.();
 }
 function start(owner,preview){
  const wc=owner.webContents;
  const value=preview?Setup.defaults():getSettings();
  hotkeys?.suspend();
  inline={owner,wc,preview};
  owner.once('hide',release);
  for(const key of ['render-process-gone','did-start-loading','destroyed'])wc.once(key,release);
  return {...value,platform:process.platform};
 }
 function trusted(event,owner,url){
  return !!owner&&!owner.isDestroyed()&&event.sender===owner.webContents&&event.senderFrame===owner.webContents.mainFrame&&event.senderFrame?.url===url;
 }
 const url=pathToFileURL(path.join(__dirname,'setup.html')).href;
 ipcMain.handle('pacer-setup',async(event,method,value)=>{
  const host=dashboard(),embedded=trusted(event,host,dashboardURL);
  if(embedded){
   if(!win&&!inline&&!saving&&(method==='init'||method==='preview'))return start(host,method==='preview');
   if(!inline||inline.wc!==event.sender)throw Error('Open settings first.');
   if(method==='cancel'){if(!saving)release();return}
   // The first-run replay cannot launch a CLI, open a URL, register a key,
   // change agent profiles or call the real persistence path.
   if(inline.preview)throw Error('Onboarding preview is read-only.');
  }else{
   if(!trusted(event,win,url))throw Error('Unexpected setup window');
   if(method==='init')return {...getSettings(),page,platform:process.platform};
  }
  if(method==='key-test')return !!hotkeys?.available(value);
  if(method==='save'){
   if(saving)return {error:'Save in progress.'};
   saving=true;
   const owner=win,finish=resolve;
   try{
    // Team settings (with a newly typed token) are saved apart from setup.json, so they pass separately.
    await apply(Setup.validate(value),value?.team&&typeof value.team==='object'?{team:value.team}:undefined);
    if(embedded)release();
    else{finish(true);if(!owner.isDestroyed())owner.close()}
    return {saved:true};
   }catch(error){return {error:error.userMessage||'Could not save. Check your hours, weekday budgets and folder permissions.'}}
   finally{saving=false}
  }
  if(method==='cancel'){win.close();return;}
  if(method==='decisions'){
   if(!decisions)throw Error('Saved decisions are not available.');
   return decisions(value);
  }
  if(!Setup.names.includes(value))throw Error('Unknown provider');
  if(method==='login'&&value==='Gemini')return require('./providers/gemini.cjs').login();
  if(method==='help')return shell.openExternal(help[value]);
  if(method==='detect'||method==='connect')return check(value,method==='connect');
  throw Error('Unknown action');
 });
 function open(parent,section='usage'){
  if(win){win.show();win.focus();return waiting;}
  const active=dashboard();
  if(active&&!active.isDestroyed()){
   active.show();active.focus();
   if(!inline)active.webContents.send('open-settings',section);
   return Promise.resolve(false);
  }
  page=section;
  hotkeys?.suspend();
  const display=parent&&!parent.isDestroyed()?screen.getDisplayMatching(parent.getBounds()):screen.getPrimaryDisplay();
  const {width,height}=display.workAreaSize;
  waiting=new Promise(r=>resolve=r);
  win=new BrowserWindow({title:parent?'Pacer settings':'Set up Pacer',width:Math.min(980,width),height:Math.min(870,height),minWidth:Math.min(620,width),minHeight:Math.min(520,height),parent,modal:!!parent,show:false,backgroundColor:'#10151d',autoHideMenuBar:true,webPreferences:{preload:path.join(__dirname,'setup-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.once('ready-to-show',()=>win?.show());
  win.once('closed',()=>{win=null;resumeKeys?.();resolve(false)});
  win.loadURL(url).catch(()=>win?.close());
  return waiting;
 }
 return {open,get editing(){return !!(win||inline||saving)},focus(){if(!win)return false;win.show();win.focus();return true}};
};

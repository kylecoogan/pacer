'use strict';
const {app,BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),LAN=require('../mobile/phone-share.cjs');
const configPath=process.argv.find(value=>value.startsWith('--pacer-client-config='))?.slice('--pacer-client-config='.length);
if(!configPath)throw Error('A temporary diagnostic configuration is required.');
const config=JSON.parse(fs.readFileSync(configPath,'utf8'));fs.unlinkSync(configPath);
app.setPath('userData',path.join(config.output,'client-session'));
const wait=ms=>new Promise(r=>setTimeout(r,ms)),write=value=>fs.appendFileSync(config.events,JSON.stringify({...value,at:new Date().toISOString()})+'\n');let win=null,watcher=null,queue=Promise.resolve(),consumed=0;
async function until(predicate,ms=15000){const end=Date.now()+ms;while(Date.now()<end){if(await predicate())return true;await wait(100);}return false;}
async function command(input){
 if(!win||win.isDestroyed())return;
 if(input.action==='pause'){await win.webContents.executeJavaScript("Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));");write({event:'paused'});}
 if(input.action==='resume'){const at=performance.now();await win.webContents.executeJavaScript("Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));");const connected=await until(()=>win.webContents.executeJavaScript("client.view().phase==='connected'"));write({event:'resumed',connected,ms:performance.now()-at});}
 if(input.action==='layout'){await win.webContents.executeJavaScript("document.getElementById("+JSON.stringify(input.layout==='ipad'?'layout-ipad':'layout-mobile')+").click()");write({event:'layout',layout:input.layout==='ipad'?'ipad':'mobile'});}
 if(input.action==='capture'){await wait(150);win.webContents.invalidate();const image=await win.webContents.capturePage();fs.writeFileSync(path.join(config.output,'ipad-live-client.png'),image.toPNG());write({event:'captured'});}
 if(input.action==='quit'){write({event:'stopping'});watcher?.close();win.destroy();app.quit();}
}
function readCommands(){const commands=fs.readFileSync(config.commands,'utf8').split('\n').filter(Boolean);for(const line of commands.slice(consumed)){consumed++;queue=queue.then(()=>command(JSON.parse(line))).catch(error=>write({event:'error',message:String(error.message||error)}));}}
app.whenReady().then(async()=>{
 const url=new URL(config.url);if(url.protocol!=='http:'||!LAN.privateAddress(url.hostname)||url.pathname!=='/'||!/^[A-Za-z0-9_-]{22}$/.test(url.hash.slice(1)))throw Error('Expected the scoped Pacer private-LAN pairing URL.');
 win=new BrowserWindow({width:1194,height:834,useContentSize:true,frame:false,show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false,partition:'pacer-mobile-performance-client'}});win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));win.webContents.on('will-navigate',(event,next)=>{if(new URL(next).origin!==url.origin)event.preventDefault();});
 const at=performance.now();await win.loadURL(config.url);await win.webContents.executeJavaScript("Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'));");const connected=await until(()=>win.webContents.executeJavaScript("client.view().phase==='connected'"));const id=connected?await win.webContents.executeJavaScript("JSON.parse(localStorage.getItem(PacerMobileSession.KEY)).id"):null;
 watcher=fs.watch(config.commands,readCommands);readCommands();write({event:'ready',connected,id,ms:performance.now()-at});
}).catch(error=>{write({event:'error',message:String(error.message||error)});app.exit(1);});

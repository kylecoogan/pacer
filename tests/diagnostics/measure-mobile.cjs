'use strict';
const {spawn}=require('node:child_process');
module.exports=async function({app,BrowserWindow,phoneWindow,phoneShare,win,prefs,enterMobile,retrieve,persist,data,root,fs,path,getLocalReadAt,mobileOnly,mobileState},{smoke=false}={}){
 const wait=ms=>new Promise(r=>setTimeout(r,ms)),copy=o=>JSON.parse(JSON.stringify(o)),out=path.join(data,smoke?'mobile-performance-smoke':'mobile-performance'),original=copy(prefs),originalMode=mobileOnly(),originalVisible=win()?.isVisible()||false,bounds=win()?.getBounds(),phases=[];let child=null,deviceId=null,error=null;
 fs.mkdirSync(out,{recursive:true});const eventsFile=path.join(out,'client-events.jsonl'),commandsFile=path.join(out,'client-commands.jsonl'),configFile=path.join(out,'client-bootstrap.private.json');for(const f of [eventsFile,commandsFile])fs.writeFileSync(f,'');
 const events=()=>fs.readFileSync(eventsFile,'utf8').split('\n').filter(Boolean).map(line=>JSON.parse(line));
 const state=(phase,extra={})=>{const value={at:new Date().toISOString(),phase,version:app.getVersion(),pid:process.pid,localReadAt:getLocalReadAt(),mobileOnly:mobileOnly(),windows:BrowserWindow.getAllWindows().map(w=>({title:w.getTitle(),visible:w.isVisible()})),stats:phoneShare.state().stats,...extra};fs.writeFileSync(path.join(out,'STATE.json'),JSON.stringify(value));phases.push(value);};
 async function period(phase,seconds=120){state(phase+'-settle');await wait(smoke?500:15000);state(phase);await wait(smoke?2000:seconds*1000);state(phase+'-done');}
 async function awaitEvent(name,start=events().length,ms=25000){const end=Date.now()+ms;while(Date.now()<end){const found=events().slice(start).find(e=>e.event===name||e.event==='error');if(found){if(found.event==='error')throw Error(found.message);return found;}if(child?.exitCode!=null)throw Error('Diagnostic client exited: '+child.exitCode);await wait(100);}throw Error('Client did not report '+name);}
 async function command(value,event){const start=events().length;fs.appendFileSync(commandsFile,JSON.stringify(value)+'\n');return awaitEvent(event,start);}
 try{
  const network=phoneShare.refreshNetworks().networks[0];if(!network)throw Error('No selected private LAN is available');const active=await enterMobile(network.address,{pair:true});phoneWindow.window?.close();await wait(500);await mobileState();await period('mobile-idle');
  const executable=process.env.PACER_VERIFY_ELECTRON||path.join(path.resolve(root,'../..'),'node_modules','electron','dist','electron.exe');if(!fs.existsSync(executable))throw Error('The existing Electron diagnostic runtime is unavailable');
  fs.writeFileSync(configFile,JSON.stringify({url:active.url,output:out,events:eventsFile,commands:commandsFile}),{mode:0o600});const stderr=fs.openSync(path.join(out,'client-stderr.txt'),'w');child=spawn(executable,[path.join(root,'diagnostics/mobile-client-qa.cjs'),'--pacer-client-config='+configFile],{windowsHide:true,stdio:['ignore','ignore',stderr]});fs.closeSync(stderr);child.on('error',e=>fs.appendFileSync(eventsFile,JSON.stringify({event:'error',message:e.message})+'\n'));const connected=await awaitEvent('ready',0);if(!connected.connected)throw Error('Diagnostic mobile page did not connect');deviceId=connected.id;
  await period('mobile-active');await command({action:'pause'},'paused');await period('mobile-disconnected',60);
  const resumed=await command({action:'resume'},'resumed');if(!resumed.connected)throw Error('Mobile did not reconnect');await command({action:'layout',layout:'ipad'},'layout');await command({action:'capture'},'captured');await period('ipad-active');
  await command({action:'quit'},'stopping');await wait(1000);child=null;if(deviceId)phoneShare.forget(deviceId);deviceId=null;await retrieve();await period('desktop-restored');
 }catch(e){error=String(e.stack||e);state('error',{error});}
 finally{
  if(child){if(child.exitCode==null){fs.appendFileSync(commandsFile,JSON.stringify({action:'quit'})+'\n');await wait(500);child.kill();}}if(deviceId)phoneShare.forget(deviceId);if(fs.existsSync(configFile))fs.unlinkSync(configFile);
  try{if(originalMode)await enterMobile(phoneShare.pairings.network?.address,{pair:false});else{await retrieve();if(bounds){win().setBounds(bounds);await wait(300);}if(!originalVisible)win().hide();}for(const key of Object.keys(prefs))if(!(key in original))delete prefs[key];Object.assign(prefs,original);persist();}catch(e){error=(error||'')+'\nRestore: '+e.stack;}
  state('complete');fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify({at:new Date().toISOString(),version:app.getVersion(),passed:!error,error,phases,events:events(),preferencesPreserved:JSON.stringify(prefs)===JSON.stringify(original),emulatedClientSeparateProcess:true,physicalMobileDeviceChecked:false},null,2));
 }
};

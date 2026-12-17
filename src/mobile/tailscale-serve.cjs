'use strict';
const {execFile,spawn,fork}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path');
const {promisify}=require('node:util');
const {setTimeout:wait}=require('node:timers/promises');
const {validOrigin}=require('./mobile-share.cjs');
const cliPaths=process.platform==='win32'?[path.join(process.env.ProgramFiles||'C:\\Program Files','Tailscale','tailscale.exe')]:
 ['/Applications/Tailscale.app/Contents/MacOS/Tailscale','/opt/homebrew/bin/tailscale','/usr/local/bin/tailscale','/usr/bin/tailscale'];
const binary=()=>cliPaths.find(p=>fs.existsSync(p));
const childEnv=()=>({...process.env,TAILSCALE_BE_CLI:'1'});
function reject(message,retryable=false){const e=Error(message);e.userMessage=message;e.retryable=retryable;throw e}
function inUse(config,port){
 if(!config||typeof config!=='object')return false;
 if(config.TCP?.[port]||Object.keys(config.Web||{}).some(k=>k.endsWith(':'+port))||
  Object.entries(config.AllowFunnel||{}).some(([k,active])=>active&&k.endsWith(':'+port)))return true;
 return ['Foreground','Services'].some(k=>Object.values(config[k]||{}).some(v=>inUse(v,port)));
}
function route(status,config,tls){
 if(status?.BackendState!=='Running'||!status.Self?.Online)reject('Connect Tailscale on this computer, then try again.',true);
 const name=status.Self.DNSName?.replace(/\.$/,'').toLowerCase();
 const port=tls?8443:8787,origin=(tls?'https':'http')+'://'+name+':'+port;
 if(!validOrigin(origin)||status.CurrentTailnet?.MagicDNSEnabled===false)
  reject('Pacer needs a Tailscale DNS name. Enable MagicDNS in Tailscale, then try again.');
 if(tls&&!status.CertDomains?.includes(name))reject('HTTPS is off in Tailscale. Enable HTTPS there or choose Tailscale only.');
 if(inUse(config,port))reject('Tailscale port '+port+' is already in use. Other apps were left alone. Choose another connection.');
 return {origin,port,tls:!!tls};
}
async function read(args,signal){
 const file=binary();
 if(!file)reject('Install Tailscale on this computer and phone, then connect both to the same account.');
 try{
  const {stdout}=await promisify(execFile)(file,[...args,'--json'],{windowsHide:true,signal,timeout:5500,maxBuffer:2*1024*1024,env:childEnv()});
  return JSON.parse(stdout)||{};
 }catch{reject('Pacer couldn’t check Tailscale. Open Tailscale on this computer and try again.',true)}
}
// A foreground Serve rule can hide an ordinary service on the same port.
 // Check loopback without sending data to that service or listening on the LAN.
async function checkPort(port){
 const test=require('node:net').createServer(socket=>socket.destroy());
 try{
  await new Promise((resolve,fail)=>{
   test.once('error',fail);
   test.listen({host:'127.0.0.1',port,exclusive:true},resolve);
  });
 }catch{
  reject('Port '+port+' is already in use or unavailable. Other apps were left alone. Choose another connection.');
 }finally{
  if(test.listening)await new Promise(resolve=>test.close(resolve));
 }
}
async function inspect(tls,signal){
 const [status,routes]=await Promise.all([read(['status','--peers=false'],signal),read(['serve','status'],signal)]);
 const spec=route(status,routes,tls);
 await checkPort(spec.port);
 return spec;
}
// Run the foreground CLI in a tiny helper. If the desktop goes away without
// calling stop (for example, a crash), the IPC disconnect also ends Serve.
// A background Serve rule could outlive the app and expose a reused port.
function runChild(){
 const [mode,port]=process.argv.slice(2);
 const file=binary();
 if(!process.connected||!file||!['https','http'].includes(mode)||!/^\d+$/.test(port)||+port<1024||+port>65535)process.exit(1);
 const child=spawn(file,['serve',mode==='https'?'--https=8443':'--http=8787','http://127.0.0.1:'+port],{
  windowsHide:true,env:childEnv(),stdio:['pipe','pipe','pipe']
 });
 let ending=false;
 const stop=()=>{
  if(ending||child.exitCode!==null||child.signalCode!==null)return;
  ending=true;
  child.kill();
  // Bound a stalled graceful shutdown to this specific foreground process.
  setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')},1600).unref();
 };
 process.on('disconnect',stop);
 process.on('message',m=>{if(m==='stop')stop()});
 process.on('exit',stop);
 child.on('error',()=>process.exit(1));
 child.on('exit',()=>process.exit(0));
 // CLI output can contain account-specific links. Never forward or log it.
 for(const stream of [child.stdout,child.stderr])stream.resume();
}
if(require.main===module)runChild();
function owns(config,spec,target){
 const {host}=new URL(spec.origin);
 return Object.values(config?.Foreground||{}).some(c=>{
  const handler=c.Web?.[host]?.Handlers?.['/'];
  return c.TCP?.[spec.port]?.[spec.tls?'HTTPS':'HTTP']===true&&
   handler?.Proxy?.replace(/\/$/,'')===target&&!c.AllowFunnel?.[host];
 });
}
async function open(spec,port,onEnd,signal){
 if(signal.aborted)throw Error('Cancelled');
 // Re-check the live service just before starting. Only stable, dedicated
 // ports on the detected machine are valid. The CLI owns a foreground lease.
 const latest=await inspect(spec.tls,signal);
 if(latest.origin!==spec.origin||latest.port!==spec.port||!Number.isInteger(port)||port<1024||port>65535)
  reject('Tailscale changed during setup. Check the connection and try again.');
 if(signal.aborted)throw Error('Cancelled');
 const target='http://127.0.0.1:'+port;
 const helper=fork(__filename,[spec.tls?'https':'http',String(port)],{
  windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],execArgv:[],env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}
 });
 let ready=false,closing=false,ended=false;
 const closed=new Promise(resolve=>{
  function end(){
   if(ended)return;
   ended=true;resolve();
   if(ready&&!closing)onEnd();
  }
  helper.once('error',end);helper.once('exit',end);
 });
 let stopPromise;
 const close=()=>{
  if(stopPromise)return stopPromise;
  closing=true;
  if(!ended&&helper.connected)helper.disconnect();
  stopPromise=closed.finally(()=>signal.removeEventListener('abort',close));
  return stopPromise;
 };
 signal.addEventListener('abort',close,{once:true});
 try{
  const end=Date.now()+12000;
  for(let i=0;i<35&&Date.now()<end;i++){
   await Promise.race([closed,wait(180)]);
   if(ended||signal.aborted)break;
   let config;
   try{config=await read(['serve','status'],signal)}catch(e){if(!e.retryable||signal.aborted)throw e;continue}
   if(!ended&&!signal.aborted&&owns(config,spec,target)){ready=true;return close}
  }
  reject('Couldn’t start private Tailscale sharing. Check that Serve is enabled and try again.',!ended&&!signal.aborted);
 }catch(e){await close();throw e}
}
module.exports={route,inspect,open,checkPort};

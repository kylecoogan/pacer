'use strict';
const http=require('node:http'),crypto=require('node:crypto');
const LAN=require('./phone-share.cjs'),QR=require('./phone-qr.cjs'),Display=require('./phone-display.cjs'),{Pairings}=require('./mobile-pairings.cjs');
const PAIR_MS=10*60000,HEARTBEAT=25000;
// Only the local Tailscale adapter may select this origin. A phone never
// supplies a bind address, public hostname, or forwarding configuration.
function validOrigin(origin){
 if(typeof origin!=='string')return false;
 try{
  const u=new URL(origin);
  return origin===u.origin&&(u.protocol==='https:'&&u.port==='8443'||u.protocol==='http:'&&u.port==='8787')&&
   /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$/.test(u.hostname);
 }catch{return false}
}
function create({dashboard,controls=null,root=require('node:path').dirname(__dirname),pairings=new Pairings(),onChange=()=>{},getNetworks=LAN.networks,now=Date.now,heartbeat=HEARTBEAT,getReadAt=()=>null}={}){
 let server=null,opening=null,selected=null,port=null,bootstrap=null,pairUntil=0,qr=null,error=null,stopped='Mobile View is off.',revision=0,cached=null,inventory=getNetworks(),lastSeen=0,generation=0,pairTimer=null,streamId=crypto.randomBytes(8).toString('hex');
 const pending=new Map(),contacts=new Map(),rates=new Map(),deviceRequests=new Map(),stats={displayRequests:0,deliveries:0,heartbeats:0,bytes:0,paired:0,computations:0,computeMs:0,maximumComputeMs:0};
 const assets=require('./mobile-assets.cjs').assets(root);
 const build=require('./mobile-assets.cjs').fingerprint(assets);
 const active=()=>!!server?.listening;
 function sourceNotice(){return dashboard().filter(p=>['offline','error','paused','unavailable'].includes(p.collection?.state||p.status)||p.collection?.sourceObservedAt&&now()-Date.parse(p.collection.sourceObservedAt)>15*60000).map(p=>p.name).join(' / ');}
 const origin=()=>selected?.origin||('http://'+selected.address+':'+port);
 function state(){const missing=sourceNotice(),connectedMessage=missing?'Mobile device connected; '+missing+' usage is unavailable or stale.':'Mobile View connected.',link=active()&&bootstrap&&now()<pairUntil?origin()+'/#'+bootstrap:null;return {active:active(),origin:active()?origin():null,transport:selected?.origin?'tailscale':'wifi',starting:!!opening,networks:inventory,address:selected?.address||pairings.network?.address||null,port:active()?port:null,url:link,qr:link?qr:null,expiresAt:link?new Date(pairUntil).toISOString():null,devices:pairings.list(active()&&controls?origin():null),connected:active()&&(pending.size>0||lastSeen>0&&now()-lastSeen<45000),waiting:pending.size,lastSeenAt:lastSeen?new Date(lastSeen).toISOString():null,message:error||pairings.error||(!active()?stopped:pending.size?connectedMessage:lastSeen&&now()-lastSeen<45000?connectedMessage:lastSeen?'Device paused or offline; pairing is kept.':'Ready for a paired device. Background pages pause automatically.'),stats:{...stats}};}
 function refreshNetworks(){inventory=getNetworks();return state();}
 function newPairing(){if(!active())return state();bootstrap=crypto.randomBytes(16).toString('base64url');pairUntil=now()+PAIR_MS;qr='data:image/svg+xml;base64,'+Buffer.from(QR.svg(origin()+'/#'+bootstrap)).toString('base64');clearTimeout(pairTimer);pairTimer=setTimeout(()=>{bootstrap=null;qr=null;onChange();},PAIR_MS);pairTimer.unref();onChange();return state();}
 function snapshot(){if(!cached){const start=performance.now();cached=JSON.stringify({...Display.snapshot(dashboard(),now()),protocol:2,revision,streamId,acquiredAt:getReadAt(),persistent:true});const duration=performance.now()-start;stats.computations++;stats.computeMs+=duration;stats.maximumComputeMs=Math.max(stats.maximumComputeMs,duration);}return cached;}
 function notify(){revision++;cached=null;for(const item of [...pending.values()])item.deliver(false);}
 function setControl(id,enabled){
  if(enabled&&(!active()||!controls)||!pairings.setControl(id,enabled,active()?origin():null))return false;
  notify();onChange();return true;
 }
 function forget(id){if(!pairings.forget(id))return false;for(const item of [...pending.values()])if(item.device.id===id)item.reject();deviceRequests.delete(id);contacts.delete(id);lastSeen=Math.max(0,...contacts.values());onChange();return true;}
 async function stop(message='Mobile View is off. Paired devices are kept.'){generation++;clearTimeout(pairTimer);pairTimer=null;bootstrap=null;qr=null;pairUntil=0;stopped=message;error=null;const old=server;server=null;opening=null;for(const item of [...pending.values()])item.disabled();pending.clear();contacts.clear();if(old){old.closeAllConnections();await new Promise(resolve=>old.close(resolve));}lastSeen=0;cached=null;onChange();return state();}
 async function start(address,{pair=false,privateOrigin}={}){
  if(active()){if(pair)newPairing();return state();}if(opening)return opening;
  inventory=getNetworks();
  const viaTailscale=address==='tailscale';
  if(viaTailscale&&(!validOrigin(privateOrigin)||Buffer.byteLength(privateOrigin)+24>84)){
   error=validOrigin(privateOrigin)?'This Tailscale address is too long for a pairing QR.':'Check Tailscale on this computer.';
   onChange();return state();
  }
  const network=viaTailscale?{name:'Tailscale',address:'127.0.0.1',origin:privateOrigin}:inventory.find(n=>n.address===address);if(!network){error='The saved PC network address is unavailable. Open Mobile View and select the current trusted Wi-Fi address.';onChange();return state();}
  if(!pairings.writable){error=pairings.error;return state();}selected=network;error=null;lastSeen=0;const ticket=++generation;
  const current=http.createServer({maxHeaderSize:viaTailscale?16384:4096},(req,res)=>{
   let closed=false;
   const reply=(code,body,type='text/plain; charset=utf-8')=>{if(closed||res.destroyed||res.writableEnded)return;res.writeHead(code,{'Content-Type':type,'X-Pacer-Time':String(now()),'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':require('./mobile-assets.cjs').policy});res.end(body);};
   res.on('close',()=>{closed=true;});
   if(ticket!==generation||!active())return reply(503,'Mobile View is off. Pairing is kept.');
   if(viaTailscale){
    if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==new URL(privateOrigin).host||
       'tailscale-funnel-request' in req.headers)return reply(403,'Private Tailscale access only.');
   }else if(!LAN.sameNetwork(req.socket.remoteAddress,selected)||req.headers.host!==selected.address+':'+port)return reply(403,'Private LAN access only.');
   const directPage=viaTailscale&&req.method==='GET'&&req.url==='/'&&req.headers['sec-fetch-mode']==='navigate';
   if((req.headers.origin&&req.headers.origin!==origin())||(!directPage&&req.headers['sec-fetch-site']==='cross-site'))return reply(403,'Open Pacer directly.');
   const supplied=(req.headers.authorization||'').replace(/^Bearer /,'');
   const paired=viaTailscale?pairings.authenticate(supplied):null;
   const remote=paired?.id||req.socket.remoteAddress;let rate=rates.get(remote);if(!rate||now()-rate.at>=60000){rate={at:now(),count:0};rates.set(remote,rate);}if(++rate.count>180)return reply(429,'Try again shortly.');if(rates.size>32)for(const [key,r]of rates)if(now()-r.at>60000)rates.delete(key);
   let url;try{url=new URL(req.url,'http://pacer.local');}catch{return reply(400,'Invalid request.');}
   if(url.origin!=='http://pacer.local'||!req.url.startsWith('/'))return reply(400,'Invalid request.');
   if(url.pathname==='/api/pair'){
    if(req.method!=='POST')return reply(405,'Pair with the current QR.');
    const validPair=()=>ticket===generation&&active()&&bootstrap&&now()<pairUntil&&
     /^[A-Za-z0-9_-]{22}$/.test(supplied)&&crypto.timingSafeEqual(Buffer.from(supplied),Buffer.from(bootstrap));
    const expired=()=>reply(401,'This pairing QR expired or was already used. Open a new QR on the PC.');
    if(!validPair())return expired();
    let body='';req.on('data',b=>{body+=b;if(Buffer.byteLength(body)>512)req.destroy();});req.on('end',()=>{
     if(!validPair())return expired();
     let input;
     try{input=JSON.parse(body);}catch{return reply(400,'Invalid device label.');}
     if(!input||typeof input!=='object'||Array.isArray(input)||
      input.token!==undefined&&(typeof input.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(input.token)))return reply(400,'Invalid pairing data.');
     const paired=pairings.pair(input.label,input.token,origin());
     if(!paired&&pairings.list().length>=8)return reply(409,'Forget a paired device on your computer to make room.');
     if(!paired)return reply(503,pairings.error||'Device pairing could not be saved.');bootstrap=null;qr=null;clearTimeout(pairTimer);stats.paired++;onChange();reply(200,JSON.stringify({...paired,persistent:true}),'application/json; charset=utf-8');});return;
   }
   const action=/^\/api\/controls\/(settings|save|refresh|check|window)$/.exec(req.url)?.[1];
   if(controls&&action){
    const device=paired||pairings.authenticate(supplied);
    if(!device||req.headers.authorization!=='Bearer '+supplied)return reply(401,'Pair this device first.');
    const approved=()=>ticket===generation&&active()&&!closed&&req.headers.origin===origin()&&
     pairings.authenticate(supplied)===device&&pairings.permits(device,origin());
    if(!approved())return reply(403,'Approve controls on the computer.');
    return require('./mobile-controls.cjs').handle({req,reply,approved,controls,action});
   }
   if(url.pathname==='/api/display'||url.pathname==='/api/forget'){
    const device=paired||pairings.authenticate(supplied);if(!device)return reply(401,'This device is not paired. Scan a new PC QR.');
    if(url.pathname==='/api/forget'){if(req.method!=='POST')return reply(405,'Use Forget device.');if(!forget(device.id))return reply(503,'Device could not be forgotten; retry on the PC.');return reply(200,'{}','application/json; charset=utf-8');}
    if(req.method!=='GET')return reply(405,'Read-only usage display.');
    if([...url.searchParams.keys()].some(k=>k!=='after')||url.searchParams.has('after')&&!/^\d{1,12}$/.test(url.searchParams.get('after')))return reply(400,'Invalid display revision.');
    // Resolve authorization at delivery, including long polls held across a change.
    const access=()=>{
     const current=pairings.authenticate(supplied);
     res.setHeader('X-Pacer-Build',build);
     res.setHeader('X-Pacer-Device',device.id.slice(-8).toUpperCase());
     res.setHeader('X-Pacer-Control',controls&&pairings.permits(current,origin())?'edit':'view');
    };
    pairings.seen(device);lastSeen=now();contacts.set(device.id,lastSeen);stats.displayRequests++;deviceRequests.set(device.id,(deviceRequests.get(device.id)||0)+1);
    const old=pending.get(device.id);old?.cancel();
    if(!url.searchParams.has('after')||Number(url.searchParams.get('after'))!==revision){try{access();const body=snapshot();stats.deliveries++;stats.bytes+=Buffer.byteLength(body);reply(200,body,'application/json; charset=utf-8');}catch{reply(503,'Usage display temporarily unavailable.');}onChange();return;}
    let timer;const cleanup=()=>{clearTimeout(timer);if(pending.get(device.id)===item)pending.delete(device.id);};
    const item={device,cancel:()=>{cleanup();reply(409,'A newer connection replaced this request.');},reject:()=>{cleanup();reply(401,'Device forgotten. Scan a new PC QR.');},disabled:()=>{cleanup();reply(503,'Mobile View is off. Pairing is kept.');},deliver:heartbeatOnly=>{cleanup();if(closed||res.destroyed||res.writableEnded)return;access();if(heartbeatOnly){stats.heartbeats++;reply(200,JSON.stringify({protocol:2,revision,streamId,acquiredAt:getReadAt(),persistent:true,heartbeat:true,generatedAt:new Date(now()).toISOString()}),'application/json; charset=utf-8');}else try{const body=snapshot();stats.deliveries++;stats.bytes+=Buffer.byteLength(body);reply(200,body,'application/json; charset=utf-8');}catch{reply(503,'Usage display temporarily unavailable.');}}};
    pending.set(device.id,item);timer=setTimeout(()=>item.deliver(true),heartbeat);timer.unref();res.once('close',cleanup);onChange();return;
   }
   if(req.method!=='GET')return reply(405,'Read-only mobile display.');
   const asset=assets.get(req.url);if(!asset)return reply(404,'Not found.');reply(200,asset.body,asset.type);
  });
  current.maxConnections=viaTailscale?64:16;current.requestTimeout=5000;current.headersTimeout=5000;current.keepAliveTimeout=5000;
  server=current;opening=new Promise(resolve=>{current.once('close',()=>resolve(state()));current.once('error',e=>{if(ticket===generation){server=null;opening=null;error=e.code==='EADDRINUSE'?'The saved Mobile View port is in use. Close the conflicting app, then retry.':'Mobile View could not start on the selected network. Check Wi-Fi and retry.';onChange();}resolve(state());});current.listen(!viaTailscale&&pairings.network?.address===address?pairings.network.port:0,network.address,()=>{if(ticket!==generation){current.close();return resolve(state());}port=current.address().port;if(!viaTailscale&&!pairings.setNetwork(address,port)){current.close();server=null;opening=null;error=pairings.error;return resolve(state());}opening=null;streamId=crypto.randomBytes(8).toString('hex');revision++;cached=null;if(pair)newPairing();onChange();resolve(state());});});return opening;
 }
 return {start,stop,state,newPairing,forget,setControl,notify,refreshNetworks,clientState:id=>({waiting:pending.has(id),requests:deviceRequests.get(id)||0}),get pairings(){return pairings;},get active(){return active();}};
}
module.exports={create,PAIR_MS,HEARTBEAT,validOrigin};

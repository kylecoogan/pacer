'use strict';
const http=require('node:http'),crypto=require('node:crypto'),os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const QR=require('./phone-qr.cjs'),Display=require('./phone-display.cjs');
const HOUR=3600000;
function privateAddress(ip){const a=ip.split('.').map(Number);return a.length===4&&a.every(n=>Number.isInteger(n)&&n>=0&&n<=255)&&(a[0]===10||a[0]===172&&a[1]>=16&&a[1]<=31||a[0]===192&&a[1]===168);}
function networks(interfaces=os.networkInterfaces()) {return Object.entries(interfaces).flatMap(([name,items])=>items.filter(i=>i.family==='IPv4'&&!i.internal&&privateAddress(i.address)).map(i=>({name,address:i.address,netmask:i.netmask}))).sort((a,b)=>Number(/wi-?fi|wireless/i.test(b.name))-Number(/wi-?fi|wireless/i.test(a.name))||a.name.localeCompare(b.name));}
const ipNumber=ip=>ip.split('.').reduce((n,b)=>(n*256+Number(b))>>>0,0);
function sameNetwork(remote,n){if(remote?.startsWith('::ffff:'))remote=remote.slice(7);return !!remote&&/^\d+\.\d+\.\d+\.\d+$/.test(remote)&&(ipNumber(remote)&ipNumber(n.netmask))===(ipNumber(n.address)&ipNumber(n.netmask));}
function create({dashboard,root=require('node:path').dirname(__dirname),onChange=()=>{},getNetworks=networks,now=Date.now,duration=HOUR}={}){
 let server=null,token=null,selected=null,expires=0,lastSeen=0,timer=null,opening=null,generation=0,error=null,stopped='Sharing is off.',port=null,requests=0,rateAt=0;
 const assets=require('./mobile-assets.cjs').assets(root,true);
 function state(){const active=!!server?.listening&&!!token&&now()<expires,link=active?'http://'+selected.address+':'+port+'/#'+token:null;return {active,starting:!!opening,networks:getNetworks(),address:selected?.address||null,port:active?port:null,url:link,qr:link?'data:image/svg+xml;base64,'+Buffer.from(QR.svg(link)).toString('base64'):null,expiresAt:active?new Date(expires).toISOString():null,lastSeenAt:lastSeen?new Date(lastSeen).toISOString():null,connected:active&&lastSeen>0&&now()-lastSeen<30000,message:error||(!active?stopped:lastSeen&&now()-lastSeen<30000?'Phone view connected.':lastSeen?'Phone paused or offline; sharing stays on.':'Listening on '+selected.name+'; waiting for phone.' )};}
 async function stop(message='Sharing stopped. Old QR links no longer work.'){
  generation++;token=null;expires=0;lastSeen=0;error=null;stopped=message;clearTimeout(timer);timer=null;const old=server;server=null;opening=null;port=null;
  if(old){old.closeAllConnections();await new Promise(resolve=>old.close(()=>resolve()));}onChange();return state();
 }
 async function start(address){
  if(server?.listening&&token&&now()<expires){onChange();return state();}if(opening)return opening;if(server)await stop();
  const network=getNetworks().find(n=>n.address===address);if(!network){error='No private LAN address is available. Connect this PC and phone to the same Wi-Fi, then reopen Phone.';onChange();return state();}
  const ticket=++generation;selected=network;error=null;stopped='Starting sharing…';lastSeen=0;requests=0;rateAt=now();
  const current=http.createServer({maxHeaderSize:4096},(req,res)=>{
   const reply=(code,body,type='text/plain; charset=utf-8')=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':require('./mobile-assets.cjs').policy,'Connection':'close'});res.end(body);};
   if(ticket!==generation||!token||now()>=expires)return reply(410,'Sharing ended. Scan a new QR in Pacer.');
   if(!sameNetwork(req.socket.remoteAddress,selected)||req.headers.host!==selected.address+':'+port)return reply(403,'Private LAN access only.');
   if(now()-rateAt>=60000){rateAt=now();requests=0;}if(++requests>180)return reply(429,'Try again shortly.');
   if(req.method!=='GET')return reply(405,'Read-only phone display.');
   if(req.headers.origin&&req.headers.origin!=='http://'+selected.address+':'+port||req.headers['sec-fetch-site']==='cross-site')return reply(403,'Open the QR link directly.');
   if(req.url==='/api/display'){
    const supplied=req.headers.authorization||'',expected='Bearer '+token;
    if(supplied.length!==expected.length||!crypto.timingSafeEqual(Buffer.from(supplied),Buffer.from(expected)))return reply(401,'Scan the current QR in Pacer.');
    try{const body=JSON.stringify(Display.snapshot(dashboard(),now(),new Date(expires).toISOString()));lastSeen=now();onChange();return reply(200,body,'application/json; charset=utf-8');}catch{return reply(503,'Usage display is temporarily unavailable.');}
   }
   const asset=assets.get(req.url);if(!asset)return reply(404,'Not found.');reply(200,asset.body,asset.type);
  });
  current.maxConnections=16;current.requestTimeout=5000;current.headersTimeout=5000;current.keepAliveTimeout=1000;
  server=current;
  opening=new Promise(resolve=>{current.once('close',()=>resolve(state()));current.once('error',()=>{if(ticket===generation){server=null;token=null;error='Sharing could not start on this address. Check the Wi-Fi connection or select another LAN address.';opening=null;onChange();}resolve(state());});current.listen(0,network.address,()=>{if(ticket!==generation){current.close();return resolve(state());}port=current.address().port;token=crypto.randomBytes(16).toString('base64url');expires=now()+Math.min(HOUR,Math.max(100,duration));timer=setTimeout(()=>stop('Sharing expired after one hour. Start again for a new QR.'),expires-now());timer.unref();opening=null;onChange();resolve(state());});});
  onChange();return opening;
 }
 return {start,stop,state};
}
module.exports={create,networks,privateAddress,sameNetwork,HOUR};

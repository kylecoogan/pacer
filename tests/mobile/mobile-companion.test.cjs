'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {validDisplay}=require('../../build/app/mobile/mobile-session.js');
const Mobile=require('../../build/app/mobile/mobile-share.cjs');
const {Pairings}=require('../../build/app/mobile/mobile-pairings.cjs');
const {once}=require('node:events');
const http=require('node:http');

test('the mobile client accepts exactly the enabled provider combination and rejects duplicates',()=>{
 const data=names=>({providers:names.map(name=>({name,manualResets:{text:'Not reported'},constraints:[]}))});
 for(const group of [['Claude'],['Codex'],['Gemini'],['Codex','Gemini'],['Claude','Gemini'],['Codex','Claude'],['Gemini','Codex','Claude']])
  assert.ok(validDisplay(data(group)),group.join(',')+' is a valid selection in Pacer');
 for(const selection of [[],['Codex','Codex'],['unknown'],['Claude','Gemini','Codex','Claude']])assert.equal(validDisplay(data(selection)),false);
 assert.equal(validDisplay({providers:[{name:'Claude'}]}),false);
});

const net={name:'Fixture',address:'127.0.0.1',netmask:'255.0.0.0'};
const token=char=>char.repeat(43);
function exchange(address,qr,secret){
 return fetch(address+'/api/pair',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+qr},body:JSON.stringify({label:'Phone',token:secret})});
}
test('a QR can only pair one phone, even if a second request was still uploading',async t=>{
 const share=Mobile.create({dashboard:()=>[],getNetworks:()=>[net]});t.after(()=>share.stop());
 const state=await share.start(net.address,{pair:true});
 const url=new URL(state.url),qr=url.hash.slice(1);
 const req=http.request(url.origin+'/api/pair',{method:'POST',headers:{Authorization:'Bearer '+qr,'Content-Type':'application/json'}});
 const first=once(req,'response');req.write('{"label":"Phone",');
 await new Promise(r=>setTimeout(r,40));
 assert.equal((await exchange(url.origin,qr,token('B'))).status,200);
 req.end('"token":"'+token('A')+'"}');
 const [response]=await first;response.resume();
 assert.equal(response.statusCode,401,'A consumed QR must be checked again at the moment a device is saved.');
 assert.equal(share.state().devices.length,1);
});

const origin='https://workstation.example.ts.net:8443';
function privateRequest(s,path='/',{method='GET',token,headers={},body}={}){
 return new Promise((resolve,reject)=>{
  const request=http.request({host:'127.0.0.1',port:s.port,path,method,headers:{
   Host:new URL(origin).host,...(token?{Authorization:'Bearer '+token}:{}),...headers
  }},r=>{
   let text='';r.setEncoding('utf8');r.on('data',b=>text+=b);r.on('end',()=>resolve({status:r.statusCode,text,headers:r.headers}));
  });
  request.on('error',reject);request.end(body?JSON.stringify(body):undefined);
 });
}
test('private HTTPS uses a separate loopback-only listener, preserves Wi-Fi settings and restricts pairing',async t=>{
 const pairings=new Pairings();pairings.setNetwork('192.168.1.20',53005);
 const share=Mobile.create({dashboard:()=>[],pairings,getNetworks:()=>[]});t.after(()=>share.stop());
 const s=await share.start('tailscale',{pair:true,privateOrigin:origin});
 assert.equal(s.active,true,'A valid Tailscale start must work even with no LAN adapter');
 assert.equal(s.origin,origin);
 assert.ok(s.url.startsWith(origin+'/#'));
 assert.equal(s.address,'127.0.0.1');
 assert.deepEqual(pairings.network,{address:'192.168.1.20',port:53005});
 assert.equal((await privateRequest(s)).status,200);
 assert.equal((await privateRequest(s,'/api/display')).status,401);
 assert.equal((await privateRequest(s,'/',{headers:{'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate'}})).status,200);
 for(const headers of [{Host:'other.example.ts.net:8443'},{Origin:'http://workstation.example.ts.net:8443'},{Origin:'null'},{'Sec-Fetch-Site':'cross-site'},{'Tailscale-Funnel-Request':'1'}])
  assert.equal((await privateRequest(s,'/api/display',{headers})).status,403);
 const qr=new URL(s.url).hash.slice(1),secret=token('C');
 const result=await privateRequest(s,'/api/pair',{method:'POST',token:qr,headers:{Origin:origin},body:{label:'Phone',token:secret}});
 assert.equal(result.status,200);
 assert.equal((await privateRequest(s,'/api/display',{token:secret})).status,200);
 assert.ok(share.forget(JSON.parse(result.text).id));
 assert.equal((await privateRequest(s,'/api/display',{token:secret})).status,401);
});

test('phone clock ages each independent limit, never confusing a saved reading with current capacity',()=>{
 const {account}=require('../../src/ui/companion-model.cjs');
 const now=1_800_000_000_000;
 const sample={name:'Claude',orbit:{name:'Claude',status:'ready',observed:now-100,current:true,expires:now+30000000,week:16,allocated:4,today:2,periodEnd:now+200000,dial:50,
  session:{kind:'session',reset:now+5000,remaining:0,observedAt:now-500},
  fable:{kind:'fable',reset:now+50000000,remaining:22,observedAt:now-1000}}};
 assert.deepEqual(account(sample,now,false).limits.map(r=>r.left),[0,16,22]);
 const age=account(sample,now+5001,false);
 assert.deepEqual(age.limits.map(r=>r.left),[null,16,22]);
 assert.equal(age.limits[0].pending,true);
 assert.equal(account(sample,now+200001,false).today,null);
 for(const [at,offline] of [[now,true],[now+901000,false]]){
  const saved=account(sample,at,offline);
  assert.ok(saved.limits.every(r=>r.left===null));
  assert.equal(saved.today,null);assert.equal(saved.current,false);
 }
});

test('Tailscale-only pairing accepts only its own HTTP origin without opening a Wi-Fi port',async t=>{
 const share=Mobile.create({dashboard:()=>[],getNetworks:()=>[]});t.after(()=>share.stop());
 for(const bad of ['https://example.com:8443','http://desktop.example.ts.net:8443','http://127.0.0.1:8787','https://pc.example.ts.net:8443/other','http://'+('m'.repeat(60))+'.example.ts.net:8787']){
  const denied=await share.start('tailscale',{privateOrigin:bad,pair:true});
  assert.equal(denied.active,false);assert.equal(denied.qr,null);
 }
 const privateOrigin='http://desktop.example.ts.net:8787';
 const s=await share.start('tailscale',{privateOrigin,pair:true});
 assert.equal(s.active,true);
 assert.equal(s.origin,privateOrigin);assert.equal(s.address,'127.0.0.1');
 const host=new URL(privateOrigin).host;
 assert.equal((await privateRequest(s,'/',{headers:{Host:host}})).status,200);
 assert.equal((await privateRequest(s,'/api/display',{headers:{Host:host,Origin:origin}})).status,403);
 assert.equal((await privateRequest(s,'/api/display',{headers:{Host:host,Origin:privateOrigin}})).status,401);
});

test('a phone with a slower clock uses the computer time without treating an old snapshot as fresh',async t=>{
 const Session=require('../../build/app/mobile/mobile-session.js');
 const at=1_800_100_000_000;let phoneTime=at-13000;
 const client=Session.create({now:()=>phoneTime,storage:{getItem:()=>JSON.stringify({token:token('G')})},
  fetch:async()=>({status:200,ok:true,headers:{get:name=>name.toLowerCase()==='x-pacer-time'?String(at):null},
   json:async()=>({protocol:2,revision:1,generatedAt:new Date(at-130000).toISOString(),providers:[{name:'Claude',constraints:[],manualResets:{text:'Not reported'}}]})})});
 t.after(()=>client.dispose());await client.connect();
 assert.equal(client.view().computerNow,at);
 phoneTime+=1200;assert.equal(client.view().computerNow,at+1200);
 assert.equal(client.view().saved.generatedAt,new Date(at-130000).toISOString());
});
test('a full device list tells the phone to ask for space instead of retrying forever',async t=>{
 const Session=require('../../build/app/mobile/mobile-session.js');
 const c=Session.create({fragment:'#'+'C'.repeat(22),makeToken:()=>token('X'),fetch:async route=>({status:route==='/api/pair'?409:401,ok:false})});
 t.after(()=>c.dispose());await c.connect();assert.equal(c.view().phase,'full');
 await c.resume();assert.equal(c.view().phase,'full');
});

test('the PC only counts recently connected devices that still have access',async t=>{
 const share=Mobile.create({dashboard:()=>[]});t.after(()=>share.stop());
 const s=await share.start('tailscale',{privateOrigin:origin});
 const phone=share.pairings.pair('Phone'),tablet=share.pairings.pair('iPad');
 for(const device of [phone,tablet])assert.equal((await privateRequest(s,'/api/display',{token:device.token})).status,200);
 assert.ok(share.state().connected);
 assert.ok(share.forget(tablet.id));assert.ok(share.state().connected,'The first device is still connected');
 assert.ok(share.forget(phone.id));
 assert.equal(share.state().connected,false,'Removing the last connected device must immediately remove the connected badge');
 assert.equal(share.state().lastSeenAt,null);
});
test('a manual recheck keeps a recent reading visible until the computer replies or fails',async t=>{
 const Session=require('../../build/app/mobile/mobile-session.js'),gate=Promise.withResolvers();
 let hits=0;
 const c=Session.create({storage:{getItem:()=>JSON.stringify({token:token('H')})},fetch:async()=>++hits===1?
  {status:200,ok:true,json:async()=>({protocol:2,revision:1,providers:[{name:'Codex',constraints:[],manualResets:{text:'Not reported'}}]})}:gate.promise});
 t.after(()=>c.dispose());await c.connect();
 const request=c.connect(true);
 assert.equal(c.view().offline,false,'A manual refresh should not briefly announce that Pacer went offline');
 gate.resolve({status:503,ok:false});await request;
 assert.equal(c.view().offline,true);assert.equal(c.view().phase,'unreachable');
});

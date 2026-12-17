'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const Share=require('../../build/app/mobile/phone-share.cjs'),Display=require('../../build/app/mobile/phone-display.cjs'),QR=require('../../build/app/mobile/phone-qr.cjs');
const network={name:'Test LAN',address:'127.0.0.1',netmask:'255.0.0.0'};
const make=options=>Share.create({dashboard:()=>[],getNetworks:()=>[network],...options});
const request=(s,route='/api/display',headers={},method='GET')=>new Promise((resolve,reject)=>{const req=http.request({host:s.address,port:s.port,path:route,method,headers},res=>{let body='';res.on('data',b=>body+=b);res.on('end',()=>resolve({status:res.statusCode,body,headers:res.headers}));});req.on('error',reject);req.end();});
test('only private IPv4 interfaces; Wi-Fi preference; subnet filtering',()=>{
 for(const ip of ['10.0.0.1','172.16.1.1','172.31.255.254','192.168.1.1'])assert.ok(Share.privateAddress(ip));for(const ip of ['127.0.0.1','169.254.2.1','8.8.8.8','172.32.1.1','192.168.1.999','::1'])assert.equal(Share.privateAddress(ip),false);
 assert.ok(Share.sameNetwork('::ffff:10.0.0.2',{address:'10.0.0.20',netmask:'255.255.255.0'}));assert.equal(Share.sameNetwork('10.0.1.2',{address:'10.0.0.20',netmask:'255.255.255.0'}),false);
 assert.equal(Share.networks({'Ethernet':[ {family:'IPv4',address:'192.168.1.3',netmask:'255.255.255.0'}],'Wi-Fi':[{family:'IPv4',address:'10.0.0.20',netmask:'255.255.255.0'}]} )[0].name,'Wi-Fi');
});
test('off by default; authenticated read-only allowlist and route boundaries',async t=>{
 const share=make();t.after(()=>share.stop());assert.equal(share.state().active,false);
 const s=await share.start(network.address),token=new URL(s.url).hash.slice(1),auth={Authorization:'Bearer '+token};assert.ok(s.active);assert.equal(token.length,22);assert.ok(s.qr.startsWith('data:image/svg+xml;base64,'));
 const publicPage=await request(s,'/');assert.equal(publicPage.status,200);assert.ok(!publicPage.body.includes(token));assert.equal(publicPage.headers['cache-control'],'no-store');
 assert.equal((await request(s)).status,401);assert.equal((await request(s,'/api/display',{Authorization:'Bearer '+token.slice(1)})).status,401);
 const data=await request(s,'/api/display',auth);assert.equal(data.status,200);assert.equal(JSON.parse(data.body).providers.length,2);assert.equal(share.state().connected,true);assert.ok(!data.headers['access-control-allow-origin']);
 assert.equal((await request(s,'/api/display',{...auth,Origin:'https://evil.test'})).status,403);assert.equal((await request(s,'/api/display',{...auth,Host:'evil.test'})).status,403);assert.equal((await request(s,'/api/display',{...auth,'Sec-Fetch-Site':'cross-site'})).status,403);
 for(const route of ['/api/status','/api/refresh','/main.cjs','/../package.json','/?token='+token])assert.equal((await request(s,route,auth)).status,404);
 assert.equal((await request(s,'/api/display',auth,'POST')).status,405);
});
test('concurrent/repeated opens reuse one session; stop closes sockets; restart revokes old capability',async t=>{
 const share=make();t.after(()=>share.stop());const [a,b]=await Promise.all([share.start(network.address),share.start(network.address)]);assert.equal(a.url,b.url);assert.equal((await share.start(network.address)).url,a.url);
 await share.stop();assert.equal(share.state().url,null);await assert.rejects(request(a));
 const c=await share.start(network.address);assert.notEqual(new URL(c.url).hash,new URL(a.url).hash);assert.equal((await request(c,'/api/display',{Authorization:'Bearer '+new URL(a.url).hash.slice(1)})).status,401);
 await share.stop();await share.stop();assert.equal(share.state().active,false);
});
test('expiry denies access independently of timer; stop during startup stays off',async t=>{
 let now=Date.now();const share=make({now:()=>now,duration:1000});t.after(()=>share.stop());const s=await share.start(network.address);now+=1001;assert.equal((await request(s)).status,410);assert.equal(share.state().active,false);await share.stop();
 const pending=share.start(network.address);await share.stop();await pending;assert.equal(share.state().active,false);
});
test('invalid/missing network gives actionable status without listening',async()=>{const share=make({getNetworks:()=>[]});assert.equal((await share.start('10.0.0.1')).active,false);assert.match(share.state().message,/same Wi-Fi/);await share.stop();});
test('display payload excludes collector secrets, paths, errors, account metadata and configuration',()=>{
 const secret='SENSITIVE_CANARY_123',p={name:'Claude',status:secret,windows:[],collection:{state:'offline',reason:secret},settings:{apiKey:secret},sourceDetails:{token:secret},reason:secret,notices:[{text:secret}],account:{email:secret}};
 const result=Display.snapshot([p]);assert.ok(!JSON.stringify(result).includes(secret));assert.deepEqual(Object.keys(result),['generatedAt','expiresAt','providers']);
});
test('QR capacity is bounded and quiet zone is included',()=>{assert.equal(QR.matrix('http://10.0.0.20:54321/#'+'x'.repeat(22)).length,37);assert.match(QR.svg('http://10.0.0.20:54321/#'+'x'.repeat(22)),/viewBox="0 0 45 45"/);assert.throws(()=>QR.matrix('x'.repeat(85)));});
test('phone absence keeps the same bounded session and reports paused without revoking access',async t=>{
 let now=Date.now();const share=make({now:()=>now});t.after(()=>share.stop());const first=await share.start(network.address),auth={Authorization:'Bearer '+new URL(first.url).hash.slice(1)};await request(first,'/api/display',auth);now+=31000;const paused=share.state();assert.equal(paused.active,true);assert.equal(paused.connected,false);assert.match(paused.message,/paused or offline; sharing stays on/);assert.equal(paused.url,first.url);assert.equal(paused.expiresAt,first.expiresAt);assert.equal((await request(first,'/api/display',auth)).status,200);assert.equal(share.state().connected,true);assert.equal(share.state().expiresAt,first.expiresAt);
 const script=await request(first,'/phone-session.js');assert.equal(script.status,200);assert.match(script.headers['content-type'],/javascript/);assert.ok(!script.body.includes(new URL(first.url).hash.slice(1)));assert.match(script.headers['content-security-policy'],/connect-src 'self'/);
});

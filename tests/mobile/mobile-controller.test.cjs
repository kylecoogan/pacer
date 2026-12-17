'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {route}=require('../../build/app/mobile/tailscale-serve.cjs');
const {Pairings}=require('../../build/app/mobile/mobile-pairings.cjs');
const system={BackendState:'Running',Self:{DNSName:'workstation.example.ts.net.',Online:true},CurrentTailnet:{MagicDNSEnabled:true},CertDomains:['workstation.example.ts.net']};
const url='https://workstation.example.ts.net:8443';
test('use only the selected Tailscale mode and leave existing routes alone',()=>{
 assert.equal(route(system,{},true).origin,url);
 assert.equal(route({...system,CertDomains:[]},{},false).origin,'http://workstation.example.ts.net:8787');
 assert.throws(()=>route({...system,CertDomains:[]},{},true),/HTTPS/);
 for(const state of ['Stopped','NeedsLogin','Starting'])assert.throws(()=>route({...system,BackendState:state},{},false),/Tailscale/);
 for(const existing of [{TCP:{8443:{HTTPS:true}}},{Foreground:{other:{TCP:{8443:{}}}}},{Web:{'workstation.example.ts.net:8443':{}}},{AllowFunnel:{'workstation.example.ts.net:8443':true}}]){
  assert.throws(()=>route(system,existing,true),/in use|reserved|already/);
 }
 assert.equal(route(system,{TCP:{443:{HTTPS:true}}},true).origin,url);
});

const {controller}=require('../../build/app/mobile/mobile-controller.cjs');
function lab(t,overrides={}){
 const changes=[],calls=[];
 const gateway={
  inspect:async tls=>route(system,{},tls),
  async open(spec,local,onEnd,signal){
   assert.ok(Number.isInteger(local));assert.equal(signal.aborted,false);
   calls.push({type:'start',...spec,local,onEnd});
   return async()=>{calls.push({type:'stop'})};
  },...overrides
 };
 const preferences=[];
 const c=controller({getNetworks:()=>[],dashboard:()=>[],gateway,pairings:new Pairings(),save:p=>preferences.push(p),onChange:()=>changes.push(true)});
 t.after(()=>c.dispose());
 return {c,changes,calls,preferences};
}
test('private sharing is opt-in, can stop without losing pairing, and restores without issuing a new code',async t=>{
 const {c,changes,calls,preferences}=lab(t);
 assert.equal(c.state().active,false);assert.equal(calls.length,0);
 const first=await c.start('tailscale-https');
 assert.equal(first.active,true);assert.equal(first.origin,url);assert.ok(first.qr);
 assert.equal(first.transport,'tailscale-https');
 assert.deepEqual(preferences.at(-1),{enabled:true,transport:'tailscale-https'});
 const paired=c.pairings.pair('Phone');
 assert.ok(paired);await c.stop();
 assert.equal(c.state().url,null);assert.equal(calls.at(-1).type,'stop');
 assert.deepEqual(preferences.at(-1),{enabled:false});
 await c.start('tailscale-https',{restore:true});
 assert.equal(c.state().active,true);assert.equal(c.state().qr,null);assert.equal(c.state().devices.length,1);
 assert.ok(c.forget(paired.id));assert.equal(c.state().devices.length,0);assert.ok(changes.length);
});
test('a failed or interrupted route never falls back to Wi-Fi, never offers an unusable QR and remains retryable',async t=>{
 let fail=true;
 const {c,preferences}=lab(t,{async open(){if(fail)throw Error('private diagnostic');return async()=>{}}});
 const bad=await c.start('tailscale');
 assert.equal(bad.active,false);assert.equal(bad.qr,null);assert.equal(preferences.length,0);
 assert.doesNotMatch(bad.message,/private diagnostic/);
 fail=false;
 assert.equal((await c.start('tailscale')).active,true);
});

test('Tailscale preflight leaves a local app on the selected port alone',async t=>{
 const net=require('node:net'),{once}=require('node:events');
 const other=net.createServer(s=>s.end());other.listen({host:'127.0.0.1',port:0,exclusive:true});await once(other,'listening');
 t.after(()=>{if(other.listening)other.close()});
 const {checkPort}=require('../../build/app/mobile/tailscale-serve.cjs'),port=other.address().port;
 await assert.rejects(()=>checkPort(port),/in use/);
 assert.equal(other.listening,true);
 await new Promise(r=>other.close(r));
 await checkPort(port);
});

test('a dropped Serve connection automatically restores only the opted-in route and never offers a fresh QR',async t=>{
 const calls=[],preferences=[];
 const c=controller({dashboard:()=>[],reconnectDelays:[30],save:s=>preferences.push(s),gateway:{
   inspect:async tls=>route(system,{},tls),async open(spec,port,onEnd){calls.push({spec,onEnd});return async()=>{}}
 }});
 t.after(()=>c.dispose());
 await c.start('tailscale');await calls[0].onEnd();
 await new Promise(r=>setTimeout(r,140));
 assert.ok(c.active,'Restore the saved mode when Tailscale comes back');
 assert.equal(c.state().qr,null);assert.equal(calls.length,2);
 assert.ok(calls.every(c=>!c.spec.tls));assert.equal(preferences.length,1);
 await calls[1].onEnd();await c.stop();await new Promise(r=>setTimeout(r,120));
 assert.equal(calls.length,2);assert.equal(c.active,false);
});
test('an occupied route blocks automatic startup without repeated attempts or switching modes',async t=>{
 let attempts=0;
 const c=controller({dashboard:()=>[],reconnectDelays:[15],gateway:{async inspect(){attempts++;return route(system,{TCP:{8443:{}}},true)}}});
 t.after(()=>c.dispose());await c.start('tailscale-https',{restore:true});
 await new Promise(r=>setTimeout(r,80));assert.equal(attempts,1);assert.equal(c.state().active,false);
 assert.match(c.state().error,/in use/);
});
test('switching modes while active requires an explicit stop, without replacing the active grant',async t=>{
 const {c}=lab(t);
 const before=await c.start('tailscale');
 const attempt=await c.start('tailscale-https');
 assert.match(attempt.error,/stop/i);assert.equal(attempt.origin,before.origin);
 assert.equal(attempt.url,before.url);
});
test('cancel during start closes a late Serve route and does not persist it',async t=>{
 const gate=Promise.withResolvers(),started=Promise.withResolvers();
 let stopped=0;
 const {c,preferences}=lab(t,{async open(){started.resolve();await gate.promise;return async()=>{stopped++}}});
 const task=c.start('tailscale');await started.promise;assert.equal(c.state().qr,null);assert.equal(c.state().active,false);
 const stop=c.stop();gate.resolve();await Promise.all([task,stop]);
 assert.equal(stopped,1);assert.equal(c.state().active,false);assert.ok(preferences.every(p=>!p.enabled));
});
test('Tailscale dropping closes the listener, shows recovery and keeps paired devices',async t=>{
 const {c,calls}=lab(t);await c.start('tailscale');
 c.pairings.pair('Phone');
 await calls[0].onEnd();assert.equal(c.state().active,false);assert.equal(c.state().qr,null);
 assert.deepEqual(c.state().devices.map(d=>d.label),['Phone']);assert.match(c.state().message,/Tailscale/);
 assert.equal((await c.start('tailscale')).active,true);
});

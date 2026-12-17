'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),Session=require('../../build/app/mobile/phone-session.js');
const token='ABCDEFGHIJKLMNOPQRSTUV',other='ZYXWVUTSRQPONMLKJIHGFE',flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function fixture(expiry){return {expiresAt:new Date(expiry).toISOString(),generatedAt:new Date(10000).toISOString(),providers:['Codex','Claude'].map(name=>({name,manualResets:{text:'3'},constraints:[],hero:{amount:'8.00',unit:'pp'},freshness:'just now'}))};}
function harness(options={}){
 let time=10000,next=0;const timers=new Map(),values=new Map(),calls=[],states=[],storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},queue=[];
 const h={values,calls,states,queue,storage,timers,setTime:t=>{time=t;},advance:async amount=>{time+=amount;const due=[...timers].filter(([,v])=>v.at<=time);for(const [id,v]of due){timers.delete(id);v.fn();}await flush();},make:overrides=>Session.create({fragment:token,storage,now:()=>time,setTimer:(fn,ms)=>{const id=++next;timers.set(id,{at:time+ms,fn});return id;},clearTimer:id=>timers.delete(id),fetch:async(url,init)=>{calls.push({url,init});const result=queue.shift();if(result instanceof Error)throw result;if(typeof result==='function')return result();return result||{status:200,ok:true,json:async()=>fixture(70000)};},onChange:s=>states.push(s),...options,...overrides})};return h;
}
test('same tab reload restores only the existing bounded capability and cached display',async()=>{
 const h=harness(),first=h.make();await first.connect();assert.equal(first.view().phase,'connected');const expiry=JSON.parse(h.values.get(Session.KEY)).expiresAt;first.dispose();
 const reloaded=h.make({fragment:''});assert.equal(reloaded.view().phase,'reconnecting');assert.equal(reloaded.view().offline,true);assert.equal(reloaded.view().saved.providers[0].hero.amount,'8.00');await reloaded.connect();assert.equal(reloaded.view().phase,'connected');assert.equal(h.calls[1].init.headers.Authorization,'Bearer '+token);assert.equal(JSON.parse(h.values.get(Session.KEY)).expiresAt,expiry);reloaded.dispose();
});
test('normal pause cancels polling, retains session, and immediately reconnects on return',async()=>{
 const h=harness(),client=h.make();await client.connect();client.pause();assert.equal(client.view().phase,'paused');assert.equal(client.view().offline,true);await h.advance(30000);assert.equal(h.calls.length,1);await client.resume();assert.equal(h.calls.length,2);assert.equal(client.view().phase,'connected');assert.equal(JSON.parse(h.values.get(Session.KEY)).expiresAt,70000);client.dispose();
});
test('a hung request cannot block resume; late responses cannot replace current data',async()=>{
 const h=harness();let finish;h.queue.push(()=>new Promise(resolve=>{finish=resolve;}));const client=h.make(),old=client.connect();await flush();client.pause();await old;assert.equal(h.calls[0].init.signal.aborted,true);await client.resume();assert.equal(client.view().phase,'connected');finish({ok:true,status:200,json:async()=>fixture(99999)});await flush();assert.equal(JSON.parse(h.values.get(Session.KEY)).expiresAt,70000);client.dispose();
});
test('request and body timeout produce automatic bounded retries instead of a stuck busy state',async()=>{
 const h=harness();h.queue.push(()=>new Promise(()=>{}));const client=h.make(),pending=client.connect();await flush();await h.advance(5000);await pending;assert.equal(client.view().phase,'unreachable');assert.equal(h.calls[0].init.signal.aborted,true);await h.advance(1000);assert.equal(client.view().phase,'connected');assert.equal(h.calls.length,2);client.dispose();
});
test('transient network and 503 failures retain the key and last readings until automatic recovery',async()=>{
 const h=harness(),client=h.make();await client.connect();h.queue.push(Error('Network unavailable'));await client.connect(true);assert.equal(client.view().phase,'unreachable');assert.equal(client.view().offline,true);assert.equal(client.view().saved.providers.length,2);assert.ok(h.values.has(Session.KEY));h.queue.push({ok:false,status:503});await h.advance(1000);assert.equal(client.view().phase,'unreachable');await h.advance(3000);assert.equal(client.view().phase,'connected');client.dispose();
});
for(const status of [401,403,410])test('HTTP '+status+' revokes local tab recovery and stops automatic retries',async()=>{
 const h=harness(),client=h.make();await client.connect();h.queue.push({ok:false,status});await client.connect(true);assert.equal(client.view().phase,'ended');assert.equal(h.values.has(Session.KEY),false);const count=h.calls.length;await h.advance(30000);await client.resume();assert.equal(h.calls.length,count);assert.equal(client.view().saved.providers.length,2);client.dispose();
});
test('expiry during suspension clears recovery and does not renew duration or fetch',async()=>{
 const h=harness(),client=h.make();await client.connect();client.pause();h.setTime(70001);await client.resume();assert.equal(client.view().phase,'expired');assert.equal(h.values.has(Session.KEY),false);assert.equal(h.calls.length,1);assert.equal(client.view().saved.providers.length,2);client.dispose();
});
test('an expired reload keeps historical display only and cannot reuse an old key',async()=>{
 const h=harness(),first=h.make();await first.connect();first.dispose();h.setTime(70001);const second=h.make({fragment:''});assert.equal(second.view().phase,'expired');assert.equal(second.view().offline,true);assert.equal(h.values.has(Session.KEY),false);await second.connect();assert.equal(h.calls.length,1);second.dispose();
});
test('repeated resume events coalesce; successful polls cannot extend the original expiry',async()=>{
 const h=harness(),client=h.make();await client.connect();h.queue.push({ok:true,status:200,json:async()=>fixture(100000)});await Promise.all([client.resume(),client.resume(),client.resume()]);assert.equal(h.calls.length,2);assert.equal(JSON.parse(h.values.get(Session.KEY)).expiresAt,70000);client.dispose();
});
test('a newly scanned key replaces recovery from another QR session without minting access',async()=>{
 const h=harness(),first=h.make();await first.connect();first.dispose();const second=h.make({fragment:other});assert.equal(second.view().saved,null);await second.connect();assert.equal(h.calls[1].init.headers.Authorization,'Bearer '+other);assert.equal(JSON.parse(h.values.get(Session.KEY)).token,other);second.dispose();
});
test('blocked tab storage leaves the original fragment fallback available and still reconnects in memory',async()=>{
 const h=harness();let stripped=false;const client=h.make({storage:{getItem(){throw Error('Denied');},setItem(){throw Error('Denied');},removeItem(){throw Error('Denied');}},onStored:()=>{stripped=true;}});await client.connect();client.pause();await client.resume();assert.equal(client.view().phase,'connected');assert.equal(stripped,false);client.dispose();
});
test('missing or malformed key/cache never starts an unauthenticated request',async()=>{
 for(const value of ['broken','{"token":"x","expiresAt":50000}','{"token":"ABCDEFGHIJKLMNOPQRSTUV","expiresAt":90000,"saved":{"providers":[{},{}]}}']){const h=harness();h.values.set(Session.KEY,value);const client=h.make({fragment:''});await client.connect();assert.equal(client.view().phase,'invalid');assert.equal(h.calls.length,0);assert.equal(h.values.has(Session.KEY),false);client.dispose();}
});
test('initially hidden page sends no requests until it becomes visible',async()=>{
 const h=harness(),client=h.make({visible:false});await client.connect();assert.equal(h.calls.length,0);await client.resume();assert.equal(client.view().phase,'connected');client.dispose();
});
test('a hanging response body also times out and remains recoverable',async()=>{
 const h=harness();h.queue.push({ok:true,status:200,json:()=>new Promise(()=>{})});const client=h.make(),pending=client.connect();await flush();await h.advance(5000);await pending;assert.equal(client.view().phase,'unreachable');await client.resume();assert.equal(client.view().phase,'connected');client.dispose();
});
test('an invalid successful response cannot overwrite cached readings or extend access',async()=>{
 const h=harness(),client=h.make();await client.connect();h.queue.push({ok:true,status:200,json:async()=>({expiresAt:new Date(90000).toISOString(),providers:[{},{}]})});await client.connect(true);assert.equal(client.view().phase,'unreachable');assert.equal(client.view().saved.providers[0].name,'Codex');assert.equal(JSON.parse(h.values.get(Session.KEY)).expiresAt,70000);client.dispose();
});

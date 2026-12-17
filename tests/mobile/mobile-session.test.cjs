'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),Session=require('../../build/app/mobile/mobile-session.js');
const token='A'.repeat(43),qr='B'.repeat(22),id='abcdef0123456789',flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const payload=(revision=1)=>({protocol:2,persistent:true,revision,generatedAt:new Date(10000).toISOString(),providers:['Codex','Claude'].map(name=>({name,manualResets:{text:'3'},constraints:[],hero:{amount:'8.00',unit:'pp'}}))});
const response=(data,status=200)=>({status,ok:status>=200&&status<300,json:async()=>data});
function harness({paired=true,storageBlocked=false}={}){
 let time=10000,next=0;const timers=new Map(),values=new Map(),cache=new Map(),calls=[],queue=[],states=[];
 const storage={getItem:k=>{if(storageBlocked)throw Error('blocked');return values.get(k)||null;},setItem:(k,v)=>{if(storageBlocked)throw Error('blocked');values.set(k,v);},removeItem:k=>values.delete(k)},cacheStorage={getItem:k=>cache.get(k)||null,setItem:(k,v)=>cache.set(k,v),removeItem:k=>cache.delete(k)};
 if(paired)values.set(Session.KEY,JSON.stringify({token,id}));
 const h={timers,values,cache,calls,queue,states,storage,cacheStorage,jumpWithoutTimers:ms=>{time+=ms;},advance:async ms=>{time+=ms;for(const [key,t]of [...timers])if(t.at<=time){timers.delete(key);t.fn();}await flush();},make:options=>Session.create({storage,cacheStorage,now:()=>time,makeToken:()=>token,setTimer:(fn,ms)=>{const key=++next;timers.set(key,{fn,at:time+ms,delay:ms});return key;},clearTimer:key=>timers.delete(key),fetch:async(url,init)=>{calls.push({url,init});const result=queue.shift();if(result instanceof Error)throw result;if(typeof result==='function')return result(url,init);return result||response(payload());},onChange:s=>states.push(s),...options})};return h;
}
test('a paired device reconnects after tab closure without a QR, with saved data separate from durable pairing',async()=>{
 const h=harness(),first=h.make();await first.connect();assert.equal(first.view().phase,'connected');assert.ok(!h.values.get(Session.KEY).includes('providers'));first.dispose();h.cache.clear();const next=h.make();assert.equal(next.view().paired,true);assert.equal(next.view().saved,null);await next.connect();assert.equal(h.calls.length,2);assert.equal(h.calls[1].init.headers.Authorization,'Bearer '+token);next.dispose();
});
test('new QR pairing creates a client-known credential before exchange and removes the fragment only after success',async()=>{
 const h=harness({paired:false});let paired=0;h.queue.push(response({},401),response({id,token,persistent:true}),response(payload()));const client=h.make({fragment:qr,label:'iPad',onPaired:()=>paired++});await client.connect();assert.equal(client.view().phase,'connected');assert.equal(client.view().persistent,true);assert.equal(paired,1);assert.equal(h.calls[1].url,'/api/pair');assert.deepEqual(JSON.parse(h.calls[1].init.body),{label:'iPad',token});assert.equal(JSON.parse(h.values.get(Session.KEY)).pending,false);client.dispose();
});
test('losing the pairing response does not lose access or require a new QR',async()=>{
 const h=harness({paired:false});h.queue.push(response({},401),Error('connection dropped'),response(payload()));const client=h.make({fragment:qr});await client.connect();assert.equal(client.view().phase,'unreachable');assert.equal(JSON.parse(h.values.get(Session.KEY)).token,token);await h.advance(1000);assert.equal(client.view().phase,'connected');assert.equal(h.calls.filter(c=>c.url==='/api/pair').length,1);client.dispose();
});
test('background and page closure cancel pending delivery with no further requests; foreground immediately resumes',async()=>{
 const h=harness(),client=h.make();await client.connect();h.queue.push(()=>new Promise(()=>{}));await h.advance(200);assert.equal(h.calls.length,2);client.pause();assert.equal(h.calls[1].init.signal.aborted,true);assert.equal(client.view().phase,'paused');await h.advance(120000);assert.equal(h.calls.length,2);await client.resume();assert.equal(h.calls.length,3);assert.equal(h.calls[2].url,'/api/display');assert.equal(client.view().phase,'connected');client.dispose();
});
test('network loss and source restart retain pairing and use bounded 1/3/10/30 second backoff',async()=>{
 const h=harness(),client=h.make();for(let i=0;i<5;i++)h.queue.push(Error('PC unreachable'));await client.connect();for(const delay of [1000,3000,10000,30000]){assert.ok([...h.timers.values()].some(t=>t.delay===delay));await h.advance(delay);}assert.equal(client.view().phase,'unreachable');assert.equal(JSON.parse(h.values.get(Session.KEY)).token,token);assert.ok([...h.timers.values()].every(t=>t.delay<=30000));await h.advance(30000);assert.equal(client.view().phase,'connected');client.dispose();
});
test('heartbeat refreshes connectivity without replacing source data or storing a fabricated reading',async()=>{
 const h=harness(),client=h.make();await client.connect();const saved=client.view().saved,stored=h.cache.get(Session.CACHE);h.queue.push(response({protocol:2,revision:1,heartbeat:true}));await h.advance(200);assert.equal(client.view().saved,saved);assert.equal(h.cache.get(Session.CACHE),stored);assert.equal(h.calls[1].url,'/api/display?after=1');assert.equal(client.view().offline,false);client.dispose();
});
test('request deadline and late response cannot block or replace newer recovery',async()=>{
 const h=harness();let finish;h.queue.push(()=>new Promise(resolve=>{finish=resolve;}));const client=h.make(),hung=client.connect();await flush();await h.advance(32000);await hung;assert.equal(client.view().phase,'unreachable');assert.equal(h.calls[0].init.signal.aborted,true);h.queue.push(response(payload(9)));await client.resume();finish(response(payload(2)));await flush();assert.equal(client.view().saved.revision,9);client.dispose();
});
test('explicit revocation clears credentials and stops automatic retry, while disabled delivery keeps pairing',async()=>{
 const h=harness(),client=h.make();h.queue.push(response({},503));await client.connect();assert.equal(client.view().phase,'unreachable');assert.ok(h.values.has(Session.KEY));h.queue.push(response({},401));await h.advance(1000);assert.equal(client.view().phase,'unpaired');assert.equal(h.values.has(Session.KEY),false);const count=h.calls.length;await h.advance(120000);assert.equal(h.calls.length,count);client.dispose();
});
test('blocked durable storage falls back to this tab and labels pairing as temporary',async()=>{
 const h=harness({paired:false,storageBlocked:true});h.queue.push(response({},401),response({id,token}),response(payload()));const client=h.make({fragment:qr});await client.connect();assert.equal(client.view().phase,'connected');assert.equal(client.view().persistent,false);assert.equal(JSON.parse(h.cache.get(Session.KEY)).token,token);client.dispose();const reload=h.make();await reload.connect();assert.equal(reload.view().phase,'connected');reload.dispose();
});
test('Forget waits for confirmed revocation and clears both caches; failed revocation retains access for retry',async()=>{
 const h=harness(),client=h.make();await client.connect();h.queue.push(Error('offline'));assert.equal(await client.forget(),false);assert.ok(h.values.has(Session.KEY));h.queue.push(response({}));assert.equal(await client.forget(),true);assert.equal(client.view().phase,'forgotten');assert.equal(h.values.has(Session.KEY),false);assert.equal(h.cache.has(Session.CACHE),false);assert.equal(h.timers.size,0);client.dispose();
});

test('connected heartbeats do not refresh the age of frozen display data; resync is bounded',async()=>{
 const h=harness(),client=h.make();await client.connect();
 for(let i=0;i<4;i++){h.queue.push(response({protocol:2,revision:1,heartbeat:true}));await h.advance(15000);}
 assert.equal(client.view().phase,'connected');assert.equal(client.view().dataStale,true);assert.equal(client.view().offline,true);
 h.queue.push(response(payload(1)));const before=h.calls.length;client.tick();await flush();assert.equal(h.calls.length,before+1);assert.equal(h.calls.at(-1).url,'/api/display');assert.equal(client.view().dataStale,true);
 client.tick();await flush();assert.equal(h.calls.length,before+1);client.dispose();
});
test('a server restart with the same revision forces a full snapshot instead of accepting heartbeat-only recovery',async()=>{
 const h=harness(),client=h.make();h.queue.push(response({...payload(1),streamId:'a'.repeat(16)}));await client.connect();
 h.queue.push(response({protocol:2,revision:1,heartbeat:true,streamId:'b'.repeat(16)}));await h.advance(200);h.queue.push(response({...payload(1),streamId:'b'.repeat(16)}));await h.advance(200);
 assert.equal(h.calls.at(-1).url,'/api/display');assert.equal(client.view().saved.streamId,'b'.repeat(16));client.dispose();
});
test('a visible tab repairs a suspended request whose deadline callback did not run',async()=>{
 const h=harness(),client=h.make();await client.connect();h.queue.push(()=>new Promise(()=>{}));await h.advance(200);const lost=h.calls.at(-1);
 h.jumpWithoutTimers(60000);h.queue.push(response(payload(2)));client.tick();await flush();assert.equal(lost.init.signal.aborted,true);assert.equal(client.view().saved.revision,2);assert.equal(client.view().offline,false);client.dispose();
});
test('disposing a page never lets the freshness clock restart its delivery loop',async()=>{
 const h=harness(),client=h.make();await client.connect();client.dispose();const before=h.calls.length;await h.advance(120000);client.tick();await flush();assert.equal(h.calls.length,before);assert.equal(h.timers.size,0);
});

test('the initial UI clock does not consume the stale-stream recovery budget or start an extra request',async()=>{const h=harness(),client=h.make();client.tick();await flush();assert.equal(h.calls.length,0);await client.connect();assert.equal(h.calls.length,1);client.dispose();});

test('an update tick cannot restart the phone session while a forget request is pending',async t=>{
 const h=harness(),client=h.make();t.after(()=>client.dispose());
 await client.connect();
 const inFlight=Promise.withResolvers();
 h.queue.push(()=>inFlight.promise,response(payload(2)));
 const removal=client.forget();
 client.tick();client.pause();const resumed=client.resume();const forced=client.connect(true);const duplicate=client.forget();await flush();
 inFlight.resolve(response({}));assert.equal(await removal,true);assert.equal(await duplicate,true);
 await Promise.all([resumed,forced]);await flush();
 assert.deepEqual(h.calls.map(r=>r.url),['/api/display','/api/forget'],'A background recheck must not race a confirmed removal');
 assert.equal(client.view().phase,'forgotten');assert.equal(client.view().saved,null);
 assert.equal(h.timers.size,0);
});

function accessResponse(data,role='edit'){
 return {...response(data),headers:{get:name=>({'X-Pacer-Control':role,'X-Pacer-Device':'ABCD0123'})[name]}};
}
test('settings and provider refresh require live approval, never a role cached on the device',async t=>{
 const h=harness(),client=h.make();t.after(()=>client.dispose());
 assert.equal((await client.getSettings()).error,'readonly');assert.equal(h.calls.length,0);
 h.queue.push(accessResponse(payload()));await client.connect();
 assert.equal(client.view().control,true);assert.equal(client.view().device,'ABCD0123');
 h.queue.push(response({settings:{marker:'private settings'}}),response({saved:true}),response({failed:['Claude']}));
 await client.getSettings();await client.save({providers:['Claude']},'version');await client.refresh();
 assert.deepEqual(h.calls.slice(1).map(r=>r.url),['/api/controls/settings','/api/controls/save','/api/controls/refresh']);
 for(const {init} of h.calls.slice(1)){
  assert.equal(init.method,'POST');assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.referrerPolicy,'same-origin');
  assert.equal(init.headers['Content-Type'],'application/json');assert.equal(init.cache,'no-store');
 }
 assert.ok(!JSON.stringify([...h.cache.values(),...h.values.values()]).includes('private settings'));
 const again=h.make();assert.equal(again.view().control,false);again.dispose();
 h.queue.push(response({},403));assert.equal((await client.getSettings()).error,'readonly');
 assert.equal(client.view().control,false);assert.equal(client.view().paired,true);assert.equal((await client.refresh()).error,'readonly');
});
test('revoking controls aborts outstanding phone actions and leaves readings paired',async t=>{
 const h=harness(),client=h.make();t.after(()=>client.dispose());
 h.queue.push(accessResponse(payload()));await client.connect();
 const delayed=Promise.withResolvers();
 h.queue.push(()=>delayed.promise,accessResponse(payload(2),'view'));
 const responsePending=client.getSettings();await flush();const inflight=h.calls.at(-1);await client.connect(true);
 assert.equal(client.view().control,false);assert.equal(inflight.init.signal.aborted,true);
 delayed.resolve(response({settings:{}}));assert.equal((await responsePending).error,'readonly');
 assert.equal(client.view().saved.revision,2);assert.equal(client.view().paired,true);
});
test('failed phone actions are never replayed and a refused pairing clears active and cached settings',async t=>{
 const h=harness(),client=h.make();t.after(()=>client.dispose());
 h.queue.push(accessResponse(payload()),response({error:'conflict'},409),response({},401));
 await client.connect();assert.equal((await client.save({},'v1')).error,'conflict');
 assert.equal((await client.getSettings()).error,'unpaired');
 assert.equal(client.view().saved,null);assert.equal(client.view().control,false);assert.equal(client.view().paired,false);
 assert.equal(h.timers.size,0);assert.equal(h.values.size,0);
});
test('a refused shortcut save returns its fixed code to the phone UI and keeps controls connected',async t=>{
 const h=harness(),client=h.make();t.after(()=>client.dispose());
 h.queue.push(accessResponse(payload()));await client.connect();
 for(const error of ['shortcut_peek','shortcut_toggle','shortcut']){
  h.queue.push(response({error},422));
  assert.deepEqual(await client.save({},'v1'),{error});
 }
 assert.equal(client.view().control,true);assert.equal(h.calls.length,4);
});

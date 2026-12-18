const{test}=require('node:test'),assert=require('node:assert/strict'),S=require('../../build/app/providers/sources.cjs');
function fixture(opts={}){const launched=[],config={Codex:'C:\\pacers\\CodexPace.exe',Claude:'C:\\pacers\\ClaudePacer-v0.3.exe'};const manager=S.create({config,reachable:async()=>false,running:async()=>false,exists:()=>true,launch:async file=>launched.push(file),...opts});return {manager,launched};}
test('normal launch opens each missing existing pacer once; concurrent checks coalesce',async()=>{const{manager,launched}=fixture();await Promise.all([manager.ensure(),manager.ensure()]);assert.equal(launched.length,2);await manager.ensure();assert.equal(launched.length,2);});
test('available, paused or error status routes are left to their existing collectors',async()=>{const{manager,launched}=fixture({reachable:async()=>true});assert.deepEqual((await manager.ensure()).map(s=>s.state),['available','available']);assert.equal(launched.length,0);});
test('running collector with a starting or failed server is never duplicated',async()=>{const{manager,launched}=fixture({running:async()=>true});assert.deepEqual((await manager.ensure()).map(s=>s.state),['waiting','waiting']);assert.equal(launched.length,0);});
test('missing, relative and unrelated launchers cannot be executed',async()=>{for(const config of [{},{Codex:'CodexPace.exe'},{Codex:'C:\\pacers\\other.exe'},{Codex:'C:\\pacers\\CodexPace.exe'}]){const{manager,launched}=fixture({config,exists:()=>false});await manager.ensure();assert.equal(launched.length,0);}});
test('one source launch failure does not block the other source',async()=>{const{manager}=fixture({launch:async file=>{if(file.endsWith('CodexPace.exe'))throw Error('cannot start');}});const states=await manager.ensure();assert.equal(states[0].state,'offline');assert.equal(states[1].state,'starting');});
test('actual connection failure recovers without retaining old numeric data',async()=>{let online=false;const{manager,launched}=fixture({reachable:async()=>online});const first=await manager.ensure();assert.equal(first[0].state,'starting');online=true;assert.equal((await manager.ensure())[0].state,'available');online=false;assert.equal((await manager.ensure())[0].state,'offline');assert.equal(launched.length,2);});
test('fresh strip process after normal quit restarts stopped existing sources',async()=>{const a=fixture();await a.manager.ensure();const b=fixture();await b.manager.ensure();assert.equal(a.launched.length,2);assert.equal(b.launched.length,2);});

test('process-probe errors and empty output are unknown rather than false running evidence',()=>{
 assert.equal(S.processState(Error('timeout'),'running'),null);assert.equal(S.processState(null,''),null);assert.equal(S.processState(null,'stopped\n'),false);assert.equal(S.processState(null,'running\r\n'),true);
});
test('unknown process state does not launch or report a running collector',async()=>{
 const {manager,launched}=fixture({running:async()=>null});const states=await manager.ensure();assert.ok(states.every(s=>s.state==='unconfirmed'));assert.equal(launched.length,0);
});
test('two failed normal reads recover stopped collectors after a previously healthy route',async()=>{
 let time=100000,online=true;const {manager,launched}=fixture({now:()=>time,reachable:async()=>online});await manager.ensure();manager.observe('Codex',true);manager.observe('Claude',true);online=false;manager.observe('Codex',false);assert.equal((await manager.recover()).length,0);manager.observe('Codex',false);await Promise.all([manager.recover(),manager.recover()]);assert.equal(launched.length,1);assert.ok(launched[0].endsWith('CodexPace.exe'));assert.equal(manager.recoveryState()[0].checks,1);
});
test('recovery probes back off and exhaust their budget instead of looping or duplicating a running app',async()=>{
 let time=0;const {manager,launched}=fixture({now:()=>time,running:async()=>true});await manager.ensure();for(const name of ['Codex','Claude']){manager.observe(name,false);manager.observe(name,false);}time=59999;assert.equal((await manager.recover()).length,0);
 for(const at of [60000,120000,240000]){time=at;await manager.recover();}
 assert.ok(manager.recoveryState().every(h=>h.automaticRetriesExhausted));time=10000000;assert.equal((await manager.recover()).length,0);assert.equal(launched.length,0);
 manager.observe('Codex',true);assert.equal(manager.recoveryState()[0].checks,0);
});
test('reachable paused or error collectors are observed as present and never auto-launched',async()=>{
 let time=0;const {manager,launched}=fixture({now:()=>time});for(let i=0;i<100;i++){time+=15000;manager.observe('Codex',true);manager.observe('Claude',true);await manager.recover();}assert.equal(launched.length,0);assert.ok(manager.recoveryState().every(h=>h.missingReads===0));
});
test('setting the clock back does not hold back the next start',async()=>{
 const launched=[];let time=10*3600000;
 const m=S.create({config:{Codex:'C:\\pacers\\CodexPace.exe'},reachable:async()=>false,running:async()=>false,exists:()=>true,launch:async f=>{launched.push(f)},now:()=>time});
 m.observe('Codex',false);m.observe('Codex',false);
 await m.recover(['Codex']);await m.recover(['Codex']);assert.equal(launched.length,1);
 time-=2*3600000;
 await m.recover(['Codex']);await m.recover(['Codex']);assert.equal(launched.length,2);
});
test('no collector is opened when the app starts to quit during the check for a running one',async()=>{
 let quitting=false;const {manager,launched}=fixture({quitting:()=>quitting,running:async()=>{quitting=true;return false}});
 assert.deepEqual((await manager.ensure()).map(s=>s.state),['offline','offline']);assert.equal(launched.length,0);
});

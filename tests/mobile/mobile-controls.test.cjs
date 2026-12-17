'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),{once}=require('node:events');
const Setup=require('../../build/app/settings/setup.cjs'),Mobile=require('../../build/app/mobile/mobile-share.cjs'),{Pairings}=require('../../build/app/mobile/mobile-pairings.cjs');
const origin='http://desktop.example.ts.net:8787',other='https://desktop.example.ts.net:8443';
function memoryStore(){
 let raw,staged,fail=false;
 const io={readFileSync(){if(!raw)throw Object.assign(Error(),{code:'ENOENT'});return raw},mkdirSync(){},
  writeFileSync(file,bytes){if(fail)throw Error('full');staged=bytes},renameSync(){raw=staged}};
 return {load:()=>new Pairings({file:'fixture',io}),bytes:()=>raw,fail:flag=>fail=flag};
}
function fixture(){
 const base=Setup.defaults();
 let current=Setup.validate({...base,providers:['Codex','Claude'],agents:{...base.agents,enabled:true,clients:['claude']}}),busy=false;
 const writes=[],refreshes=[],checks=[],marker='PRIVATE_SOURCE_PATH';
 const control=require('../../build/app/mobile/mobile-controls.cjs').create({
  settings:()=>({...current,raw:marker,shortcuts:{...current.shortcuts,notes:marker}}),
  editing:()=>busy,apply:async next=>{current=next;writes.push(next)},
  agentInfo:()=>({command:marker,detected:['codex',marker],connected:['claude',marker],warning:marker,report:{accounts:[{name:'Claude',state:'ready',weekLeft:35,secret:marker}],updatedAt:2000}}),
  check:async (name,connect)=>{checks.push([name,connect]);return 'connected'},
  refresh:async()=>{refreshes.push(1);return {failed:['Claude',marker],detail:marker}}
 });
 return {control,writes,refreshes,checks,marker,edit:value=>busy=value,change:()=>current={...current,shortcuts:{peek:'F9',toggle:''}}};
}
function headers(token,origin){
 return {Host:new URL(origin).host,Origin:origin,Authorization:'Bearer '+token,'Content-Type':'application/json'};
}
async function open(t,store,control,url=origin){
 const share=Mobile.create({dashboard:()=>[],pairings:store,controls:control,getNetworks:()=>[],heartbeat:100});
 t.after(()=>share.stop());
 const state=await share.start('tailscale',{privateOrigin:url});
 const base='http://127.0.0.1:'+state.port;
 async function request(token,action,data={},extra={},method='POST'){
  const route=action.startsWith('/')?action:'/api/controls/'+action;
  const req=http.request(base+route,{method,headers:{...headers(token,url),...extra}});
  const ready=once(req,'response');req.end(method==='GET'?undefined:JSON.stringify(data));
  const [res]=await ready;let text='';res.setEncoding('utf8');for await(const chunk of res)text+=chunk;
  let body;try{body=JSON.parse(text)}catch{}
  return {status:res.statusCode,body,headers:res.headers,text};
 }
 return {share,base,request,display:(device,query='')=>request(device.token,'/api/display'+query,null,{},'GET')};
}
test('only a PC grant can enable controls for this browser, even after a restart or transport change',async t=>{
 const a=memoryStore(),store=a.load(),phone=store.pair('Phone'),otherPhone=store.pair('Phone'),fx=fixture();
 const {share,request,display}=await open(t,store,fx.control);
 const before=await display(phone);assert.equal(before.headers['x-pacer-control'],'view');
 assert.match(before.headers['x-pacer-build'],/^[a-f0-9]{16}$/);
 const html=await request(phone.token,'/',null,{},'GET');assert.ok(html.text.includes('data-pacer-build="'+before.headers['x-pacer-build']+'"'));
 assert.equal(before.headers['x-pacer-device'],phone.id.slice(-8).toUpperCase());
 for(const action of ['settings','save','refresh','check','window']){
  assert.equal((await request('invalid',action)).status,401);
  assert.equal((await request(phone.token,action,{control:true})).status,403);
 }
 assert.equal((await request(phone.token,'grant',{enabled:true})).status,405);
 assert.equal(share.setControl(phone.id,true),true);
 const panel=await display(phone),readOnly=await display(otherPhone);
 assert.equal(panel.headers['x-pacer-control'],'edit');assert.equal(readOnly.headers['x-pacer-control'],'view');
 assert.equal(panel.text,readOnly.text,'The common usage cache must never include per-device settings');
 assert.equal((await request(otherPhone.token,'settings')).status,403);
 assert.equal((await request(phone.token,'settings')).status,200);
 assert.ok(!a.bytes().includes(phone.token)&&!a.bytes().includes('ts.net'));
 await share.stop();
 const stored=a.load(),switched=await open(t,stored,fx.control,other);
 assert.equal((await switched.request(phone.token,'settings')).status,403);
 await switched.share.stop();
 const again=await open(t,stored,fx.control);
 assert.equal((await again.request(phone.token,'settings')).status,200);
 const first=await again.display(phone),pending=again.display(phone,'?after='+first.body.revision);
 for(let i=0;i<30&&!again.share.clientState(phone.id).waiting;i++)await new Promise(r=>setTimeout(r,2));
 assert.equal(again.share.setControl(phone.id,false),true);
 assert.equal((await pending).headers['x-pacer-control'],'view');
 assert.equal((await again.request(phone.token,'refresh')).status,403);
 assert.equal((await again.display(phone)).status,200);
 assert.equal(a.load().list()[0].control,false);
 assert.equal(again.share.forget(phone.id),true);
 assert.equal((await again.request(phone.token,'settings')).status,401);
 assert.equal(fx.writes.length+fx.refreshes.length+fx.checks.length,0);
});

test('the shipped mobile HTML is served byte for byte, with exactly one prebuilt revision marker',async t=>{
 const store=new Pairings(),phone=store.pair('Phone'),{request}=await open(t,store,fixture().control);
 const page=await request(phone.token,'/',null,{},'GET');
 const local=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../build/app/mobile.html'),'utf8');
 assert.equal(page.text,local,'Build the ID into mobile.html before packaging so local and private copies are identical');
 assert.equal((local.match(/data-pacer-build="[a-f0-9]{16}"/g)||[]).length,1);
});
test('grants fail closed on disk errors and can be revoked with the listener stopped',async t=>{
 const a=memoryStore(),store=a.load(),phone=store.pair(),{share}=await open(t,store,fixture().control);
 a.fail(true);assert.equal(share.setControl(phone.id,true),false);assert.equal(store.list()[0].control,false);
 a.fail(false);assert.equal(share.setControl(phone.id,true),true);
 a.fail(true);assert.equal(share.setControl(phone.id,false),false);assert.equal(store.list()[0].control,true);
 a.fail(false);await share.stop();assert.equal(share.setControl(phone.id,false),true);assert.equal(a.load().list()[0].control,false);
 assert.equal(share.setControl(phone.id,true),false);
});
test('approved settings project only known values and reject stale revisions and PC drafts',async t=>{
 const store=new Pairings(),phone=store.pair(),fx=fixture(),{share,request}=await open(t,store,fx.control);
 share.setControl(phone.id,true);
 const call=(...args)=>request(phone.token,...args);
 const initial=await call('settings');
 assert.equal(initial.status,200);assert.ok(!initial.text.includes(fx.marker));
 const {settings,revision}=initial.body;
 assert.deepEqual(settings.agents.clients,['claude']);assert.deepEqual(initial.body.agentInfo.connected,['claude']);
 const save={settings,revision};settings.agents.warnAhead=8;settings.shortcuts.peek='Alt+Shift+J';
 fx.edit(true);assert.equal((await call('save',save)).status,409);fx.edit(false);
 assert.equal((await call('save',save)).status,200);
 assert.equal(fx.writes[0].agents.warnAhead,8);assert.equal(fx.writes[0].shortcuts.peek,'Alt+Shift+J');
 assert.equal((await call('save',save)).status,409);
 const fresh=await call('settings');fx.change();
 assert.equal((await call('save',{settings,revision:fresh.body.revision})).status,409);
 assert.equal(fx.writes.length,1);
 assert.equal((await call('check',{name:'Claude',connect:true})).body.state,'connected');assert.deepEqual(fx.checks,[['Claude',true]]);
 const refresh=await call('refresh');assert.deepEqual(refresh.body.failed,['Claude']);assert.ok(!refresh.text.includes(fx.marker));assert.equal(fx.refreshes.length,1);
});
test('control actions reject unexpected inputs, cross-origin posts and grants revoked during upload',async t=>{
 const store=new Pairings(),phone=store.pair(),fx=fixture(),{share,base,request}=await open(t,store,fx.control);
 share.setControl(phone.id,true);const call=(...args)=>request(phone.token,...args);
 const {settings,revision}=(await call('settings')).body;
 for(const change of [
  s=>s.duet={remainingCents:50000},s=>s.duetChange={},s=>s.agents.enabled=1,s=>s.agents.clients=['other'],s=>s.agents.maxWorkers=9,s=>s.agents.allowed=['Gemini'],
  s=>s.agents.whenFast='charge',s=>s.agents.alerts=null,s=>s.agents.hook='custom',s=>s.agents.allowed=['Claude','Claude'],
  s=>s.schedule.weekdayWeights[3]='1',s=>s.schedule.startHour=24,s=>s.schedule.timezone='bad/zone',s=>s.shortcuts.peek='Control+Q',
  s=>s.shortcuts.toggle=null,s=>s.shortcuts.extra=true,s=>s.providers=[],s=>s.providers.push('Claude'),s=>s.path='/tmp',s=>delete s.agents.reserve]){
  const invalid=structuredClone(settings);change(invalid);
  assert.equal((await call('save',{settings:invalid,revision})).status,400,String(change));
 }
 for(const [data,code]of [[{command:'test'},400],[{stuff:'x'.repeat(17000)},413]])assert.equal((await call('refresh',data)).status,code);
 for(const h of [{Origin:''},{Origin:'null'},{'Sec-Fetch-Site':'cross-site'},{'Tailscale-Funnel-Request':'1'}])assert.equal((await call('refresh',{},h)).status,403);
 assert.equal((await call('refresh',{}, {'Content-Type':'text/plain'})).status,415);
 assert.equal((await call('refresh',{}, {},'GET')).status,405);
 assert.equal((await call('check',{name:'shell',connect:true})).status,400);
 const req=http.request(base+'/api/controls/save',{method:'POST',headers:headers(phone.token,origin)});
 const pending=once(req,'response');req.write('{"revision":');await new Promise(r=>setTimeout(r,20));
 assert.equal(share.setControl(phone.id,false),true);
 req.end(JSON.stringify(revision)+',"settings":'+JSON.stringify(settings)+'}');
 const [response]=await pending;response.resume();assert.equal(response.statusCode,403);
 assert.equal(fx.writes.length+fx.refreshes.length+fx.checks.length,0);
});
test('a refused save tells the phone only which action failed, never the key or system text',async t=>{
 const store=new Pairings(),phone=store.pair(),base=Setup.defaults();
 const current=Setup.validate({...base,providers:['Claude'],shortcuts:{peek:'F8',toggle:'F9'}});
 const busy=new Set(),held=new Set();let other=null;
 const keys=require('../../build/app/settings/shortcuts.cjs').controller({show(){},hide(){},toggle(){},watch:()=>()=>{},os:{
  register(key){if(busy.has(key))throw Error('OS_DETAIL '+key);held.add(key);return true},unregister:key=>held.delete(key)
 }});
 keys.set(current.shortcuts);
 const controls=require('../../build/app/mobile/mobile-controls.cjs').create({settings:()=>current,agentInfo:()=>({}),editing:()=>false,
  apply:async next=>{if(other)throw other;keys.set(next.shortcuts)}});
 const {share,request}=await open(t,store,controls);share.setControl(phone.id,true);
 const {settings,revision}=(await request(phone.token,'settings')).body;
 const save=shortcuts=>request(phone.token,'save',{settings:{...settings,shortcuts},revision});
 busy.add('Control+Alt+\\');
 for(const [shortcuts,code] of [
  [{peek:'Control+Alt+\\',toggle:'F9'},'shortcut_peek'],[{peek:'F8',toggle:'Control+Alt+\\'},'shortcut_toggle']
 ]){
  const result=await save(shortcuts);
  assert.equal(result.status,422);assert.equal(result.text,JSON.stringify({error:code}));
 }
 assert.deepEqual([...held],['F8','F9']);
 for(const [code,expected] of [['shortcut','shortcut'],['agent_links','agent_links'],['shortcut_F8 PRIVATE','save'],['EACCES','save'],['toString','save'],[undefined,'save']]){
  other=Object.assign(Error('PRIVATE'),{code,userMessage:'PRIVATE'});
  assert.equal((await save(settings.shortcuts)).text,JSON.stringify({error:expected}));
 }
});

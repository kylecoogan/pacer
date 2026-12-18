'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {fixture}=require('../fixtures/weighted-fixtures.cjs'),Setup=require('../../build/app/settings/setup.cjs');
const {create}=require('../../build/app/agents/agent-bridge.cjs');
function folder(t){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer bridge '));
 const data=path.join(home,'settings.json');
 const report=path.join(home,'.pacer','agent-status.local.json');
 fs.mkdirSync(path.join(home,'.codex'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const integration=create({home,node:process.execPath,cli:require.resolve('../../build/app/agents/agent-cli.cjs')});
 const now=Date.parse('2027-10-13T20:00:00Z'),dashboard=['Codex','Claude'].map(n=>fixture(n,'weighted',now));
 return {home,data,report,integration,dashboard,now};
}
test('new users must opt in. Saving selected agents and their preferences survives restart and only exports enabled accounts',t=>{
 const {home,data,report,integration,dashboard,now}=folder(t);
 const empty=Setup.load(data);assert.equal(empty.agents.enabled,false);
 const base={...empty,providers:['Codex']};
 const initial=integration.apply(empty,base,s=>Setup.save(data,s));
 assert.equal(fs.existsSync(report),false);
 const connected=integration.apply(initial,{...base,agents:{enabled:true,clients:['codex'],allowed:['Codex'],warnAhead:8,allowSwitch:false}},s=>Setup.save(data,s));
 assert.equal(Setup.load(data).agents.warnAhead,8);
 assert.equal(Setup.load(data).agents.allowSwitch,false);
 assert.deepEqual(integration.info(connected,dashboard,now).connected,['codex']);
 assert.equal(integration.update(connected,dashboard,now),true);
 const result=JSON.parse(fs.readFileSync(report,'utf8'));
 assert.deepEqual(result.accounts.map(r=>r.name),['Codex']);
 assert.equal(result.preferences.warnAhead,8);
 assert.ok(fs.existsSync(path.join(home,'.codex','AGENTS.md')));
 integration.apply(connected,base,s=>Setup.save(data,s));
 assert.equal(JSON.parse(fs.readFileSync(report,'utf8')).disabled,true);
 assert.equal(fs.existsSync(path.join(home,'.codex','AGENTS.md')),false);
});
test('a failed save cannot leave agent hooks connected',t=>{
 const {home,data,integration}=folder(t);
 const s=Setup.load(data);
 assert.throws(()=>integration.apply(s,{...s,providers:['Codex'],agents:{enabled:true,clients:['codex']}},()=>{throw Error('locked')}));
 assert.equal(fs.existsSync(path.join(home,'.codex','hooks.json')),false);
 assert.equal(fs.existsSync(path.join(home,'.codex','AGENTS.md')),false);
});

test('a missing five-hour reading cannot silently grant capacity before the confirmed reset, even after restarting',t=>{
 const {home,integration,dashboard,now}=folder(t);
 require('../../build/app/agents/agent-links.cjs').linker({home}).configure([],false);
 const settings={providers:['Claude'],agents:{enabled:true}};
 const claude=dashboard[1],session=claude.windows.find(w=>w.slot==='five_hour');
 session.remaining=0;
 const options={provider:'Claude',mode:'autonomous'};
 const {plan}=require('../../build/app/agents/agent-advice.cjs');
 integration.update(settings,dashboard,now);
 const query=(bridge,at)=>plan(bridge.info(settings,dashboard,at).report,options,at);
 assert.equal(query(integration,now).action,'pause');
 claude.windows=claude.windows.filter(w=>w!==session);
 const later=now+10000,again=create({home});
 again.update(settings,dashboard,later);
 assert.ok(['verify','pause'].includes(query(again,later).action));
 claude.windows.push({...session,remaining:84,observedAt:new Date(later).toISOString()});
 again.update(settings,dashboard,later);
 assert.equal(query(again,later).action,'proceed');
});
test('a failed Claude check remains historical until the next successful reading',()=>{
 const {Store}=require('../../build/app/providers/provider-readings.cjs'),{raw,reset,week}=require('../fixtures/reset-fixtures.cjs');
 const s=new Store();s.update('Claude',raw('Claude',reset,reset+week,20),reset);
 s.update('Claude',null,reset+3000);
 assert.equal(s.begin('Claude',reset+5000).dashboard.windows[0].numeric,false);
 assert.equal(s.update('Claude',raw('Claude',reset+6000,reset+week,21),reset+6000).dashboard.windows[0].numeric,true);
});

test('a CLI disconnect immediately revokes the report and cannot be undone by a background refresh',t=>{
 const {home,data,integration,dashboard,report,now}=folder(t);
 const old=Setup.load(data),next=integration.apply(old,{...old,providers:['Codex'],agents:{enabled:true,clients:['codex']}},s=>Setup.save(data,s));
 integration.update(next,dashboard,now);
 const links=require('../../build/app/agents/agent-links.cjs').linker({home});links.disconnect();
 assert.equal(fs.existsSync(report),false);
 assert.equal(integration.update(next,dashboard,now+1000),false);
 assert.equal(fs.existsSync(report),false);
 assert.equal(integration.info(next,dashboard,now+1000).disconnected,true);
});
test('with team mode on, a CLI disconnect still revokes the report while the command stays for team commands',t=>{
 const {home,data,integration,dashboard,report,now}=folder(t);
 const links=require('../../build/app/agents/agent-links.cjs').linker({home,node:process.execPath,cli:require.resolve('../../build/app/agents/agent-cli.cjs')});
 links.team(true);
 const old=Setup.load(data),next=integration.apply(old,{...old,providers:['Codex'],agents:{enabled:true,clients:['codex']}},s=>Setup.save(data,s));
 assert.equal(integration.update(next,dashboard,now),true);
 links.disconnect();
 assert.ok(fs.existsSync(links.bin),'team mode keeps the command');
 assert.equal(fs.existsSync(report),false);
 assert.equal(integration.update(next,dashboard,now+1000),false);
 assert.equal(fs.existsSync(report),false);
 assert.equal(integration.info(next,dashboard,now+1000).disconnected,true);
});
test('no usage data from an excluded agent provider is exported',t=>{
 const {home,data,integration,dashboard,report,now}=folder(t);
 const old=Setup.load(data),next=integration.apply(old,{...old,providers:['Codex','Claude'],agents:{enabled:true,allowed:['Codex']}},s=>Setup.save(data,s));
 integration.update(next,dashboard,now);
 assert.deepEqual(JSON.parse(fs.readFileSync(report,'utf8')).accounts.map(a=>a.name),['Codex']);
});

test('phone pace and advice edits leave disconnected agent profiles alone until explicitly linked',t=>{
 const {home,data,integration}=folder(t);
 const current=Setup.validate({...Setup.defaults(),providers:['Codex'],agents:{clients:['codex'],enabled:true,allowed:['Codex']}});
 const next={...current,agents:{...current.agents,reserve:4}};
 const saved=integration.apply(current,next,s=>Setup.save(data,s),{changedLinks:false});
 assert.equal(saved.agents.reserve,4);
 assert.equal(fs.existsSync(path.join(home,'.codex','AGENTS.md')),false,'Updating pace must not create a local instruction or hook');
 assert.equal(integration.info(saved,[]).installed,false);
 const withHooks=integration.apply(saved,{...next,agents:{...next.agents,clients:['codex','claude']}},s=>Setup.save(data,s),{changedLinks:true});
 assert.ok(integration.info(withHooks,[]).connected.includes('codex'));
});

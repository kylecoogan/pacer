'use strict';
// The rules the command, the app and Settings share, and the sync server's own copy of the member-name rule.
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),Module=require('node:module');
const esbuild=require('esbuild');
const root=path.resolve(__dirname,'../..'),app=path.join(root,'build/app');
const {createSyncHandler,MemoryStore}=require('../../server/sync-core.cjs');
const {handoffOptions,handoffSettings,handoff}=require(path.join(app,'agents/agent-advice.cjs'));
const {memberName,checkServer}=require(path.join(app,'team/team-rules.cjs'));

// The Team settings page, bundled for the browser as the app does. Node-only code in it would fail the bundle.
function teamSettings(){
 const {outputFiles}=esbuild.buildSync({absWorkingDir:root,entryPoints:['src/ui/settings/team-settings.jsx'],bundle:true,write:false,
  platform:'browser',format:'cjs',jsx:'automatic',external:['react','react/jsx-runtime','lucide-react'],logLevel:'silent'});
 const m=new Module(path.join(root,'team-settings.bundle.cjs'));
 m.paths=Module._nodeModulePaths(root);
 m._compile(outputFiles[0].text,m.id);
 return m.exports;
}
const accepts=check=>{try{check();return true}catch{return false}};
const input=extra=>({enabled:true,server:'https://team.example',member:'alice',token:'made-up-token-0001',hasToken:false,...extra});

test('the server, the command and Settings accept the same member names',async()=>{
 const {teamIssue}=teamSettings(),adminToken='made-up-admin-token-for-rules';
 const names=['a','0','_','-','-lead','team_member-9','x'.repeat(64),'x'.repeat(65),'','a b','a.b','é','ß','ａ'];
 for(let code=0;code<128;code++)names.push('a'+String.fromCharCode(code)+'b');
 const server=async name=>{
  const handle=createSyncHandler({store:new MemoryStore(),adminToken});
  return (await handle(new Request('https://team.example/v1/members',{method:'POST',
   headers:{authorization:'Bearer '+adminToken},body:JSON.stringify({name})}))).status===201;
 };
 let accepted=0;
 for(const name of names){
  const ok=accepts(()=>memberName(name)),label=JSON.stringify(name);
  // The client side turns capitals into the lowercase name that the server registers.
  assert.equal(await server(name.toLowerCase()),ok,label);
  if(ok){accepted++;assert.equal(memberName(name),name.toLowerCase())}
  assert.equal(teamIssue(input({member:name}))==='',ok,'Settings: '+label);
 }
 assert.ok(accepted>60&&accepted<names.length);
});

test('Settings accepts the server addresses that the app and the command accept',()=>{
 const {teamIssue}=teamSettings();
 for(const [server,ok] of [['https://team.example',true],['https://team.example/pacer/',true],['http://127.0.0.1:8787',true],['http://localhost:8787',true],
  ['http://[::1]',true],['http://[::1]:8787/x',true],['http://team.example',false],['http://[::2]',false],['ftp://team.example',false],['team.example',false],
  ['',false],['https://user@team.example',false],['https://team.example/?a=1',false],['https://team.example/#a',false],['https://team example',false]]){
  assert.equal(accepts(()=>checkServer(server)),ok,server);
  assert.equal(teamIssue(input({server}))==='',ok,'Settings: '+server);
 }
});

test('every handoff setting has its accepted answers, its wording and its choice in Settings',()=>{
 const {handoffChoices}=teamSettings(),answers=['proceed','slow','solo'];
 assert.deepEqual(Object.keys(handoffOptions),handoffSettings);
 assert.equal(handoffSettings[0],'proceed-or-slow','the first is the default');
 assert.deepEqual(handoffChoices.map(([key])=>key),handoffSettings);
 for(const [key,label] of handoffChoices){
  const {accepts,text}=handoffOptions[key];
  assert.ok(accepts.length&&accepts.every(a=>answers.includes(a)),key);
  // The wording names exactly the answers the setting accepts.
  for(const words of [text,label])assert.deepEqual(answers.filter(a=>words.includes(a)),accepts,key+': '+words);
 }
 assert.equal(typeof handoff,'function');
});

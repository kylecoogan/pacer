const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {Collector}=require('./collector.cjs'),P=require('./pacing.js'),A=require('./alerts.cjs'),Display=require('./pace-display.js');
const Budget=require('./budget-display.js');
const flags=process.argv.slice(2),automatic=flags.includes('--automatic'),resident=flags.includes('--resident');
const flag=name=>{const i=flags.indexOf(name);return i<0?null:flags[i+1];};
const executable=flag('--codex'),profile=flag('--profile');
if(automatic&&(!executable||!profile))throw new Error('Automatic mode requires --codex existing-executable and --profile existing-profile-directory.');
const collector=automatic?new Collector({executable,profile}):null,REFRESH_MS=300000,LEASE_MS=45000,clients=new Map();
const historyPath=path.join(__dirname,'readings.local.json'),settingsPath=path.join(__dirname,'notifications.local.json');
const baselinePath=path.join(__dirname,'daily-baselines.local.json');
const allowancePath=path.join(__dirname,'daily-allowances.local.json');
let history=[],lastAttempt=null,lastSuccess=null,snapshot=null,error=null,inflight=null,lastAttemptMs=0,paused=false,notices=[],alertMemory={},settings=A.defaults;
try{history=JSON.parse(fs.readFileSync(historyPath,'utf8')).observations.map(P.validate);}catch(e){if(e.code!=='ENOENT')error='Local history could not be loaded. Restore a valid backup.';}
try{const saved=JSON.parse(fs.readFileSync(settingsPath,'utf8'));settings=A.validateSettings(saved.settings);alertMemory=saved.memory||{};}catch{}
let dailyBaselines=[];
try{dailyBaselines=JSON.parse(fs.readFileSync(baselinePath,'utf8')).baselines.map(b=>({...b,observation:P.validate(b.observation)}));}catch{}
// Unused windows that the latest reading moved. They leave the history and both daily records.
let replaced=new Set();
function saveBaselines(){replaced=P.replacedPlaceholders(history);history=history.filter(o=>!replaced.has(P.key(o)));dailyBaselines=dailyBaselines.filter(b=>!replaced.has(P.key(b.observation)));dailyBaselines=Display.recordBaselines(history,settings,dailyBaselines);fs.writeFileSync(baselinePath,JSON.stringify({version:1,baselines:dailyBaselines},null,2));}
saveBaselines();
let dailyAllowances=[],allowanceError=null;
try{dailyAllowances=JSON.parse(fs.readFileSync(allowancePath,'utf8')).allocations.map(Budget.validateRecord);}catch(e){if(e.code!=='ENOENT')allowanceError='Saved daily allocation could not be loaded; it will not be renewed automatically.';}
function saveAllowances(){if(allowanceError)return;dailyAllowances=dailyAllowances.filter(r=>!replaced.has(r.epoch));dailyAllowances=Budget.recordAllocations(history,settings,dailyAllowances);fs.writeFileSync(allowancePath,JSON.stringify({version:1,allocations:dailyAllowances},null,2));}
saveAllowances();
function state(){
 const groups=new Map();for(const row of history){const id=JSON.stringify([row.limitId,row.slot]);if(!groups.has(id))groups.set(id,[]);groups.get(id).push(row);}
 const pace=[...groups.values()].map(rows=>{const p=P.analyze(rows,Date.now(),settings);return {...p,budget:Budget.display(p,{paused,error:error||allowanceError,history:rows,allocations:dailyAllowances}),display:Display.display(p,{paused,error,history:rows,baselines:dailyBaselines})};});
 return {automatic,resident,paused,refreshing:!!inflight,refreshSeconds:300,collectorRunning:Boolean(collector?.proc),lastAttempt,lastSuccess,error,snapshot,observations:history,dailyBaselines,dailyAllowances,allowanceError,notices,settings,pace};
}
function active(){const now=Date.now();for(const [id,at]of clients)if(now-at>LEASE_MS)clients.delete(id);return clients.size>0;}
function saveSettings(){fs.writeFileSync(settingsPath,JSON.stringify({settings,memory:alertMemory},null,2));}
async function refresh(){
 if(!collector||paused)return;if(inflight)return inflight;lastAttemptMs=Date.now();lastAttempt=new Date(lastAttemptMs).toISOString();
 inflight=(async()=>{try{
  const next=await collector.read(),rows=P.parseImport(next);if(!rows.length)throw new Error('Official quota response contained no valid allowance windows.');for(const row of rows)row.source='official app-server automatic';
  const alerts=A.decideAlerts(history,rows,settings,alertMemory);alertMemory=alerts.memory;notices.push(...alerts.notices);notices=notices.slice(-30);
  history.push(...rows);saveBaselines();saveAllowances();history=history.slice(-5000);fs.writeFileSync(historyPath,JSON.stringify({version:1,observations:history},null,2));saveSettings();snapshot=next;lastSuccess=next.observedAt;error=null;
 }catch(e){error=e.message;}})();try{await inflight;}finally{inflight=null;}
}
const files={'/':'index.html','/index.html':'index.html','/style.css':'style.css','/app.js':'app.js','/pacing.js':'pacing.js','/active-time.js':'active-time.js','/pace-display.js':'pace-display.js','/budget-display.js':'budget-display.js'};
const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
const server=http.createServer(async(req,res)=>{
 let url;try{url=new URL(req.url,'http://127.0.0.1:4317');}catch{res.writeHead(400);return res.end();}
 if(!['127.0.0.1:4317','localhost:4317'].includes(req.headers.host)){res.writeHead(403);return res.end();}
 res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; frame-ancestors 'none'");res.setHeader('X-Content-Type-Options','nosniff');
 if(url.pathname==='/api/status'&&req.method==='GET')return json(res,200,state());
 if(['/api/heartbeat','/api/refresh','/api/close','/api/pause','/api/resume','/api/settings','/api/quit','/api/test-notification'].includes(url.pathname)&&req.method==='POST'){
  if(req.headers['x-codex-pace']!=='local'||(req.headers.origin&&!['http://127.0.0.1:4317','http://localhost:4317'].includes(req.headers.origin)))return json(res,403,{error:'Local app requests only.'});
  const client=url.searchParams.get('client');if(!client||!/^[a-zA-Z0-9-]{8,80}$/.test(client))return json(res,400,{error:'Invalid app instance.'});
  if(url.pathname==='/api/test-notification'){
   const notice={id:'delivery-test:'+Date.now(),kind:'test',title:'Codex Pace — test notification',text:'This is a notification delivery test. It is not a quota alarm.'};
   notices.push(notice);notices=notices.slice(-30);return json(res,200,{queued:true,notice});
  }
  if(url.pathname==='/api/quit'){json(res,200,{stopped:true});setTimeout(stop,50);return;}
  if(url.pathname==='/api/close'){clients.delete(client);const stopped=!resident&&!active();if(stopped)collector?.stop();return json(res,200,{stopped});}
  if(url.pathname==='/api/settings'){
   let body='';for await(const chunk of req){body+=chunk;if(body.length>5000)return json(res,413,{error:'Settings too large.'});}
   try{settings=A.validateSettings(JSON.parse(body));saveSettings();saveBaselines();saveAllowances();return json(res,200,state());}catch(e){return json(res,400,{error:e.message});}
  }
  clients.set(client,Date.now());
  if(url.pathname==='/api/pause'){paused=true;collector?.stop();return json(res,200,state());}
  if(url.pathname==='/api/resume'){paused=false;lastAttemptMs=0;await refresh();return json(res,200,state());}
  if(url.pathname==='/api/refresh'){
   if(!inflight&&lastAttemptMs&&Date.now()-lastAttemptMs<5000)return json(res,429,{...state(),requestError:'Wait a few seconds before refreshing again.',retryAfterMs:Math.max(1,5000-(Date.now()-lastAttemptMs))});
   await refresh();return json(res,200,state());
  }
  if(automatic&&!paused&&(!lastAttemptMs||Date.now()-lastAttemptMs>=REFRESH_MS))await refresh();return json(res,200,state());
 }
 const file=files[url.pathname];if(!file||req.method!=='GET'){res.writeHead(404);return res.end('Not found');}
 res.setHeader('Content-Type',file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css':'text/javascript');fs.createReadStream(path.join(__dirname,file)).pipe(res);
});
const lifecycle=setInterval(()=>{
 const hasClients=active(),collecting=automatic&&!paused&&(resident||hasClients);
 if(collecting){if(!lastAttemptMs||Date.now()-lastAttemptMs>=REFRESH_MS)refresh();}
 else collector?.stop();
},5000);
function stop(){clearInterval(lifecycle);collector?.stop();server.close();}
process.on('SIGINT',stop);process.on('SIGTERM',stop);server.listen(4317,'127.0.0.1',()=>console.log('Codex Pace: http://127.0.0.1:4317 · '+(automatic?'automatic official quota reads':'manual/import mode')));

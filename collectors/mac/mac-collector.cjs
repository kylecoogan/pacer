'use strict';
const {spawn}=require('node:child_process');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const P=require('./mac-collector-pacing.cjs'), B=require('./mac-collector-budget-display.cjs');
const sanitize=require('./mac-collector-sanitize.cjs');
const settings={timezone:'America/Los_Angeles',startHour:8,endHour:24};

// Apps opened from Finder get a short PATH, so add where the installers,
// package managers and version managers put the provider tools.
function toolFolders(home){
  const nvm=path.join(home,'.nvm/versions/node');
  let versions=[];
  try{versions=fs.readdirSync(nvm).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}));}catch{}
  return [...['.local/bin','.claude/local','.npm-global/bin','.volta/bin','.bun/bin','.asdf/shims','.local/share/mise/shims']
    .map(dir=>path.join(home,dir)),'/opt/local/bin',...versions.map(v=>path.join(nvm,v,'bin'))];
}
function environment(){
  const home=os.homedir();
  const dirs=['/opt/homebrew/bin','/usr/local/bin','/usr/bin','/bin','/usr/sbin','/sbin',
    ...toolFolders(home),'/Applications/Codex.app/Contents/Resources',
    path.join(home,'Applications/Codex.app/Contents/Resources')];
  const env={HOME:home,PATH:[...dirs,...(process.env.PATH||'').split(':').filter(d=>d.startsWith('/'))].join(':'),
    LANG:'en_US.UTF-8',TERM:'xterm-256color',COLUMNS:'200',LINES:'80',
    DISABLE_AUTOUPDATER:'1',CLAUDE_CODE_SKIP_PROMPT_HISTORY:'1',CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1'};
  for(const k of ['USER','LOGNAME','TMPDIR','CODEX_HOME','CLAUDE_CONFIG_DIR']) if(process.env[k]) env[k]=process.env[k];
  return env;
}
function unavailable(name,reason,actionRequired){
  if(name==='Codex') return {error:reason,actionRequired};
  return {access:{numeric:false,status:actionRequired?'user-action':'unavailable',reason,actionRequired},
    reader:{state:actionRequired?'user-action':'unavailable',reason,actionRequired}};
}
function codexSession({send,finish,now}){
  let buffer='', expected=1;
  send(JSON.stringify({id:1,method:'initialize',params:{clientInfo:{name:'local_codex_pace',title:'Pacer',version:'0.2.0'}}})+'\n');
  return chunk=>{
    buffer+=chunk;
    let end;
    while((end=buffer.indexOf('\n'))>=0){
      const line=buffer.slice(0,end);
      buffer=buffer.slice(end+1);
      let msg;
      try{msg=JSON.parse(line);}catch{continue;}
      if(msg.id!==expected||msg.method) continue;
      if(msg.error){
        const login=/unauthorized|not (?:logged|signed) in|authenticat|login required|sign in|401/i.test(String(msg.error.message))||msg.error.code===401;
        return finish(unavailable('Codex',login?'Sign in with codex login in Terminal, then refresh.':'Codex quota read failed. Check your CLI sign-in and connection.',login?'sign-in':undefined));
      }
      if(!msg.result) throw Error();
      if(expected===1){
        expected=2;
        send('{"method":"initialized","params":{}}\n');
        send('{"id":2,"method":"account/rateLimits/read"}\n');
      }else{
        const bucket=msg.result.rateLimitsByLimitId?.codex??msg.result.rateLimits;
        if(!bucket||(bucket.limitId&&bucket.limitId!=='codex')) throw Error();
        const result=sanitize({rateLimits:{...bucket,limitId:'codex',limitName:'Codex'},
          rateLimitResetCredits:msg.result.rateLimitResetCredits});
        const snapshot={observedAt:new Date(now()).toISOString(),result};
        const rows=P.parseImport(snapshot).map(r=>({...r,source:'official app-server automatic'}));
        return finish({rows,automatic:true,resident:true,refreshSeconds:300,snapshot,lastSuccess:snapshot.observedAt});
      }
    }
  };
}

function checkedRow(row){
  // Match weekday-plan's supported horizon before iterating waking hours.
  if(Date.parse(row.resetAt)-Date.parse(row.startAt)>32*P.DAY) throw Error();
  return P.validate(row);
}
function project(name,response,previous,at,file){
  const {rows,...raw}=response;
  if(!rows.some(r=>name==='Codex'?Date.parse(r.resetAt)-Date.parse(r.startAt)>=6*P.DAY:r.slot==='seven_day')) throw Error();
  if(previous.history.some(o=>Date.parse(o.observedAt)>at)) throw Error();
  const all=[...previous.history,...rows.map(checkedRow)];
  const replaced=P.replacedPlaceholders(all);
  const history=all.filter(o=>!replaced.has(P.key(o))).slice(-5000);
  const allocations=B.recordAllocations(history,settings,previous.allocations.filter(r=>!replaced.has(r.epoch)));
  const pace=rows.map(row=>{
    const samples=history.filter(o=>o.slot===row.slot&&o.limitId===row.limitId);
    const p=P.analyze(samples,at,settings);
    const budget=B.display(p,{history:samples,allocations});
    return {...p,budget};
  });
  const status={...raw,settings,observations:history};
  if(name==='Codex') status.pace=pace;
  else status.windows=pace.map(({budget:computed,...analysis})=>{
    const {slot,resetAt,observedAt}=analysis.latest;
    let budget=slot==='seven_day'?computed:null;
    if(budget?.basis==='first-reading estimate'&&budget.record?.wakingHours===0)
      budget={...budget,status:'unknown',today:null,hourly:null,label:null,reason:'Awaiting the first morning allocation.'};
    return {slot,resetAt,firstSeenAt:observedAt,numeric:true,status:'reported',
      used:analysis.used,remaining:analysis.remaining,budget,pace:analysis};
  });
  const state={history,allocations,source:raw.source};
  if(file){
    fs.writeFileSync(file+'.tmp',JSON.stringify(state),{mode:0o600});
    fs.renameSync(file+'.tmp',file);
  }
  return {state,status};
}
function load(file){
  if(file) try{
    const saved=JSON.parse(fs.readFileSync(file,'utf8'));
    return {history:saved.history.map(checkedRow),allocations:saved.allocations.map(B.validateRecord),source:saved.source};
  }catch(e){if(e.code!=='ENOENT') throw e;}
  return {history:[],allocations:[]};
}

function create({data,spawnProcess=spawn,now=Date.now,timeoutMs=60000,settleMs=1200}={}){
  const active=new Map(), saved=new Map(), cache=new Map();
  let closed=false;
  async function read(name,force=false){
    if(closed||!['Codex','Claude'].includes(name)) return null;
    if(active.has(name)) return active.get(name).promise;
    const prior=cache.get(name);
    if(!force&&prior&&now()>=prior.at&&now()<prior.until) return prior.value;
    const file=data&&path.join(data,'mac-collector-'+name+'.json');
    let previous;
    try{previous=saved.get(name)||load(file);}
    catch{return unavailable(name,'Saved budgets are unreadable. No replacement budget was granted.');}
    let resolve,proc,timer,cleanup,done=false,bytes=0;
    const promise=new Promise(r=>{resolve=r;});
    function finish(value){
      if(done) return;
      done=true;
      clearTimeout(timer);
      cleanup?.();
      active.delete(name);
      if(proc){proc.stdin.end();proc.kill();}
      if(value?.rows){
        try{
          const {state,status}=project(name,value,previous,now(),file);
          saved.set(name,state);
          value=status;
        }catch{value=unavailable(name,'Could not validate or save a complete weekly reading.');}
      }
      if(value){
        const at=now(),windows=value.pace??value.windows??[];
        const ends=windows.map(w=>Date.parse(w.latest?.resetAt??w.resetAt)).filter(Number.isFinite);
        cache.set(name,{at,until:Math.min(at+300000,...ends),value});
      }
      resolve(value);
    }
    active.set(name,{promise,finish});
    const fail=()=>finish(unavailable(name,'Open '+name+' CLI in Terminal, verify installation and sign-in, then refresh.'));
    try{
      const codex=name==='Codex';
      const [fileName,...args]=codex?['codex','app-server','--listen','stdio://']:claudeCommand();
      // The Claude shell line stops its own process group, so it must not share Pacer's.
      proc=spawnProcess(fileName,args,{cwd:data||os.homedir(),env:environment(),stdio:['pipe','pipe','ignore'],detached:!codex});
      for(const stream of [proc,proc.stdin,proc.stdout]) stream.on('error',fail);
      proc.once('close',fail);
      timer=setTimeout(fail,timeoutMs);
      proc.stdout.setEncoding('utf8');
      const session=(codex?codexSession:claudeSession)({send:s=>{if(!done) proc.stdin.write(s);},
        finish,now,settleMs,previous,force,onCleanup:fn=>{cleanup=fn;}});
      proc.stdout.on('data',chunk=>{
        if(done) return;
        try{
          bytes+=Buffer.byteLength(chunk);
          if(bytes>4*1024*1024) return fail();
          session(chunk);
        }catch(e){e.clock?finish(unavailable(name,e.message)):fail();}
      });
    }catch{fail();}
    return promise;
  }
  function close(){
    closed=true;
    for(const task of active.values()) task.finish(null);
    saved.clear();
    cache.clear();
  }
  return {read,close,openClaude:()=>openClaude(data,{spawnProcess})};
}
function installed(name){
 const file=name==='Codex'?'codex':'claude';
 return environment().PATH.split(':').some(dir=>{try{fs.accessSync(path.join(dir,file),fs.constants.X_OK);return true}catch{return false}});
}
const quote=text=>"'"+text.replaceAll("'","'\\''")+"'";
// Claude Code asks for a sign-in, and whether to trust a folder, only in a
// terminal window. The user answers there. Pacer never answers for them.
function openClaude(data,{spawnProcess=spawn}={}){
  const env=environment(),file=path.join(data,'Open Claude Code.command');
  const config=env.CLAUDE_CONFIG_DIR?'export CLAUDE_CONFIG_DIR='+quote(env.CLAUDE_CONFIG_DIR)+'\n':'';
  fs.writeFileSync(file,'#!/bin/sh\nexport PATH='+quote(env.PATH)+'\n'+config+'cd '+quote(data)+' && exec claude\n',{mode:0o700});
  return new Promise((resolve,reject)=>{
    const proc=spawnProcess('/usr/bin/open',['-a','Terminal',file],{stdio:'ignore'});
    proc.once('error',reject);
    proc.once('close',code=>code===0?resolve(true):reject(Error('Terminal did not open')));
  });
}
module.exports={create,installed};

const {Screen,parseUsage}=require('./mac-collector-terminal.cjs');
const Source=require('./mac-collector-source.cjs');
const RefreshGuard=require('./mac-collector-refresh-guard.cjs');

function claudeCommand(){
  // Claude Code needs a terminal, which /usr/bin/script supplies. script refuses
  // the socket that Node uses for a child's input, so cat turns it into a pipe.
  // Whichever side ends first stops the whole group, including Claude Code.
  return ['/bin/sh','-c','{ /bin/cat; kill 0; } | { /usr/bin/script -q /dev/null '+
    '/bin/sh -c \'stty rows 80 cols 200; exec "$@"\' sh "$@"; kill 0; }','sh',
    '/usr/bin/env','claude','--restricted',
    '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--tools','','--disallowedTools','mcp__*',
    '--permission-mode','plan','--no-chrome','--ax-screen-reader'];
}
function claudeSession({send,finish,now,settleMs,previous,force,onCleanup}){
  const screen=new Screen(),guard=new RefreshGuard();
  let stable,started;
  onCleanup(()=>clearTimeout(stable));
  const stop=(reason,action)=>finish(unavailable('Claude',reason,action));
  function commit(){
    try{
      const at=now(), lines=screen.lines();
      if(screen.pending||!guard.ready(lines.join('\n'))) return;
      const parsed=parseUsage(lines,at);
      if(!parsed) return;
      if(parsed.cached) return stop(parsed.reason);
      const source=Source.ingest({
        version:1,collectionMethod:'official-ui-read',receivedAt:new Date(at).toISOString(),
        uiRefreshStartedAt:started,collectionTrigger:force?'manual':'scheduled',
        refreshEvidence:guard.evidence(),percentPrecisionPoints:1,windows:parsed.windows,
        extraUsageEnabled:parsed.extraUsageEnabled
      },previous.source,at);
      const rows=Source.observations(source).map(P.validate);
      if(rows.length!==source.windows.length) return stop('Claude usage contains an expired or invalid window.');
      finish({source,rows,access:Source.availability(source,at),reader:{state:'observed',sessionRunning:false},
        automaticAccountPolling:true,refreshIntervalMinutes:5,sourceMode:'Official Claude Code /usage UI'});
    }catch{stop('The Claude usage display or timezone could not be verified.');}
  }
  return chunk=>{
    clearTimeout(stable);
    screen.feed(chunk);
    const text=screen.lines().join('\n');
    if(/Not logged in|Please log in|Select login method|Paste code here|Login successful/i.test(text))
      return stop('Open claude in Terminal and complete sign-in, then refresh.','sign-in');
    if(/Choose the text style|Security notes|Do you trust|trust this (?:folder|workspace)|Permission required/i.test(text))
      return stop('Complete Claude Code setup in Terminal and review any workspace prompts, then refresh.','setup');
    if(chunk.includes('\x1b[6n')) send('\x1b[1;1R');
    if(!started){
      if(/Claude Code v[\d.]+/.test(text)&&/plan mode on|effort:/.test(text)){
        started=new Date(now()).toISOString();
        guard.begin(true);
        send('/usage\r');
      }
      return;
    }
    if(/Showing last-known usage|usage endpoint is rate limited|Failed to load usage/i.test(text))
      return stop('Claude Code reported cached or unavailable usage.');
    guard.feed(chunk,text);
    stable=setTimeout(commit,settleMs);
  };
}

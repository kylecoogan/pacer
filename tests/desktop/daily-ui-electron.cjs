'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {app,BrowserWindow,ipcMain}=require('electron');
const root=process.env.QA_ROOT,out=process.env.QA_DIR,mode=process.env.QA_MODE;
const fromApp=file=>require(path.join(root,file));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const viewErrors=[];
function makeWindow(preload,width=1366,height=768){
 const w=new BrowserWindow({frame:false,show:false,width,height,useContentSize:true,
  webPreferences:{preload:path.join(root,preload),sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
 const wc=w.webContents;
 wc.on('console-message',evt=>{if(evt.level==='error')viewErrors.push(evt.message.slice(0,200))});
 wc.on('render-process-gone',(_,detail)=>viewErrors.push(detail.reason));
 const js=source=>wc.executeJavaScript(source);
 const capture=async name=>{
  w.setContentSize(w.getContentSize()[0]+1,w.getContentSize()[1]);
  await pause(65);w.setContentSize(w.getContentSize()[0]-1,w.getContentSize()[1]);
  await pause(175);
  fs.writeFileSync(path.join(out,name+'.png'),(await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());
 };
 const until=async(condition,label,ms=2000)=>{
  const start=Date.now();
  while(Date.now()-start<ms){if(await js(condition))return;await pause(25)}
  throw Error(label+' '+viewErrors.join(' '));
 };
 const click=async selector=>{await js('document.querySelector('+JSON.stringify(selector)+').click()');await pause(60)};
 const key=async keyCode=>{wc.sendInputEvent({type:'keyDown',keyCode});if(keyCode==='Enter')wc.sendInputEvent({type:'char',keyCode:'\r'});wc.sendInputEvent({type:'keyUp',keyCode});await pause(60)};
 return {w,wc,js,capture,until,click,key};
}
const schedule={timezone:'America/Los_Angeles',startHour:8,endHour:24,weekdayWeights:[.5,1,1,1,1,1,.5]};
const now=Date.parse('2027-10-13T20:00:00Z');
function samples(now=Date.parse('2027-10-13T20:00:00Z')){
 const make=require('../fixtures/weighted-fixtures.cjs').fixture;
 const codex=make('Codex','weighted',now);
 const claude=make('Claude','weighted',now);
 const gemini=structuredClone(claude);gemini.name='Gemini';gemini.windows=gemini.windows.slice(0,2);
 const iso=t=>new Date(t).toISOString();
 const session=structuredClone(claude.windows[1]);
 Object.assign(session,{key:'codex-primary',limitId:'codex',slot:'secondary',startAt:iso(now-4*3600000),resetAt:iso(now+3600000)});
 codex.windows.push(session);
 codex.manualResets={verified:true,source:'test receipt',status:'available',observedAt:iso(now-1000),remaining:2,
 credits:[{title:'Codex usage reset',expiresAt:Math.floor(now/1000)+3000,description:'Weekly and 5-hour limits'}]};
 Object.assign(claude.windows[2],{remaining:18,used:82,resetAt:iso(now+36*3600000)});
 gemini.windows[1].resetAt=iso(now+10800000);
 gemini.windows[0].remaining=48;
 return [codex,claude,gemini];
}
// The exact accessible names, in order. An extra or missing action fails here.
const toolbarActions=['Preview onboarding','Local agents','How it works','Mobile view','Choose display','Light mode','Settings','Switch to compact strip'];
async function checkToolbar(w,js,capture,post,data){
 const names=()=>js('[...document.querySelectorAll(".toolbar nav button")].map(b=>b.getAttribute("aria-label")||b.innerText.trim())');
 for(const width of [1920,1366,1321,1320,1100,860,859,730,680,602,601,600,567,565,563,480,420,360]){
  w.setContentSize(width,780);await post(data);
  assert.deepEqual(await names(),toolbarActions,'Unexpected dashboard actions at '+width);
  const report=await js(`(()=>{
   const buttons=[...document.querySelectorAll('.toolbar nav button')].map(el=>({name:el.getAttribute('aria-label')||el.innerText.trim(),box:el.getBoundingClientRect(),clipped:el.scrollWidth>el.clientWidth+2}));
   const edge=document.querySelector('.toolbar').getBoundingClientRect().right;
   const hits=(a,b)=>a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1;
   return {cssWidth:innerWidth,narrow:matchMedia('(max-width:565px)').matches,wide:document.documentElement.scrollWidth-innerWidth,clipped:buttons.filter(b=>b.clipped).map(b=>b.name),
    hidden:buttons.filter(b=>b.box.width<24||b.box.height<24||b.box.right>innerWidth+1).map(b=>b.name),
    overlap:buttons.flatMap((a,i)=>buttons.slice(i+1).filter(b=>hits(a.box,b.box)).map(b=>a.name+' / '+b.name)),
    stripGap:Math.round(edge-buttons.at(-1).box.right),
    rows:new Set(buttons.map(b=>Math.round((b.box.top+b.box.bottom)/8))).size};
  })()`);
  assert.deepEqual({wide:Math.max(0,report.wide),clipped:report.clipped,hidden:report.hidden,overlap:report.overlap},{wide:0,clipped:[],hidden:[],overlap:[]},'Toolbar layout at '+width+' '+JSON.stringify(report));
  // The narrow grid names its columns. A stale count strands Strip before the edge.
  assert.ok(report.stripGap<=1,'Strip must end the toolbar at '+width+' '+JSON.stringify(report));
  // At fractional display scales a requested 565 DIP viewport can round up.
  // Check both sides of the CSS boundary, including the fractional case itself.
  if(width===565)console.log('Toolbar breakpoint',width,report.cssWidth,report.narrow,report.rows);
  if(width===563)assert.equal(report.narrow,true,'Exercise the two-row toolbar at this scale');
  if(width===567)assert.equal(report.narrow,false,'Exercise the single-row toolbar at this scale');
  if(width<=600)assert.equal(report.rows,report.narrow?2:1,'Wrong toolbar row count '+JSON.stringify(report));
  if([1366,680,565,420].includes(width))await capture('toolbar-'+width);
 }
 w.setContentSize(1366,768);await post(data);
}
// Feedback was removed. Check what ships, including code no control can reach.
// Shortcut recording keeps its own status messages, so match the feature's names.
function checkRemoved(){
 for(const page of ['fullscreen.html','setup.html']){
  const html=fs.readFileSync(path.join(root,page),'utf8');
  const files=[...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(m=>m[1]);
  assert.ok(files.some(f=>f.endsWith('.js'))&&files.some(f=>f.endsWith('.css')),'No bundles found for '+page);
  for(const file of files)assert.doesNotMatch(fs.readFileSync(path.join(root,file),'utf8'),
   /copy-feedback|feedback-(?:text|editor|actions)|#feedback\b|["'`]feedback["'`]|\bFeedback\b|navigator\.clipboard|How did setup go/,'Feedback remains in '+file);
 }
}
async function checkWeeklyLayout(w,wc,js,capture,data){
 const work={timezone:schedule.timezone,startHour:9,endHour:17,weekdayWeights:[0,1,1,1,1,1,0]};
 const issues=[];
 for(const [width,height] of [[910,512],[1024,576],[1093,614],[1100,720],[1366,768],[1440,900],[1536,864],[1920,1080]]){
  w.setContentSize(width,height);
  for(const cols of [[1,1,1],[1,2,1],[1,3,1],[2,2,2],[2,3,2]]){
   const dashboard=data.map((a,i)=>({...a,windows:a.windows.slice(0,cols[i])}));
   wc.send('strip-state',{schedule:work,dashboard,checks:{},fullscreen:{theme:'dark'},now});
   await pause(120);
   const report=await js(`(()=>{
    const one=s=>document.querySelector(s),rect=s=>one(s).getBoundingClientRect();
    const bars=[...document.querySelectorAll('#fullscreen-cards .limit-bar')].filter(el=>el.getClientRects().length);
    return {over:document.documentElement.scrollHeight-innerHeight,wide:document.documentElement.scrollWidth-innerWidth,
     weekFirst:one('.workspace').firstElementChild===one('.chart-box')&&rect('.chart-box').bottom<=rect('.heading').top+1&&one('.chart-box h1')?.innerText==='Weekly pace',
     dates:!one('.next-block')&&[...document.querySelectorAll('#fullscreen-cards [data-limit]')].every(el=>{const t=el.querySelector('time[datetime]'),left=el.querySelector('.time-to-reset');return t&&left&&t.getBoundingClientRect().width>0&&left.getBoundingClientRect().height>0&&/Oct\\s+[0-9]/.test(t.innerText)}),graphHeight:rect('.graph').height,guide:one('#edit-budget').innerText,limits:document.querySelectorAll('#fullscreen-cards [data-limit]').length,
     bars:bars.length, clipped:[...document.querySelectorAll('button,.chart-header,.account,.event,.plan-line')].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.className)}
   })()`);
   const count=cols.reduce((a,b)=>a+b);
   if(report.over>1||report.wide>1||!report.weekFirst||!report.dates||report.graphHeight<(height<=620?72:95)||report.guide!=='Weekday work hours'||report.limits!==count||report.bars!==(count>=5?count:0)||report.clipped.length)
    issues.push([width,height,count,report]);
   if([910,1093,1536].includes(width)&&[3,4,7].includes(count))await capture('weekly-'+width+'-'+count);
  }
 }
 assert.equal(issues.length,0,'Weekly pace must lead and fit for every supported limit mix. '+JSON.stringify(issues.slice(0,3)));
 console.log('PASS 40 weekly-first layouts, 3–7 limits and the longest preset');
}
async function orbit(){
 const {w,wc,js,until,click,capture,key}=makeWindow('preload.cjs');
 const events=[];
 ipcMain.on('strip-action',(e,name)=>events.push(name));
 const post=async(dashboard,theme='dark',at=now,checks={})=>{
  wc.send('strip-state',{schedule,dashboard,checks,fullscreen:{theme},now:at});
  await pause(145);
 };
 const ready=new Promise(r=>ipcMain.once('strip-ready',r));
 await w.loadFile(path.join(root,'fullscreen.html'));
 await Promise.race([ready,pause(1400)]);
 const data=samples();
 await post(data);
 await until('document.querySelectorAll(".account[data-provider]").length===3','Expected an Orbit card per selected provider.');
 const txt=selector=>js('document.querySelector('+JSON.stringify(selector)+')?.innerText');
 assert.match(await txt('.bank-block'),/Not reported/);
 assert.equal(await js('document.querySelectorAll(".event,.next-block").length'),0,'Resets belong with each limit. Do not recreate a separate Upcoming resets section.');
 assert.doesNotMatch(await txt('body'),/Upcoming resets/i);
 assert.match(await txt('[data-limit=fable]'),/18%.*left/s);
 assert.match(await txt('[data-provider=Codex] [data-limit=session]'),/5-hour/s);
 assert.equal(await js('document.querySelector("[data-week]").dataset.week'),'64');
 assert.equal(await js('document.querySelectorAll("button[aria-label^=Refresh]").length'),1,'Use a single Refresh action for every selected provider');
 assert.doesNotMatch(await txt('body'),/Next reset|allowance/i);
 assert.equal(await js('document.querySelectorAll("#fullscreen-cards [data-limit] time[datetime]").length'),7,'Show each independent deadline, including tied resets.');
 assert.match(await txt('[data-provider=Codex] [data-limit=session]'),/5-hour.*2:00.*1h/s);
 assert.equal(await js('document.querySelectorAll(".panel").length'),0,'The dashboard uses one unboxed workspace.');
 assert.ok(await js('!!document.getElementById("preview-onboarding")'));
 assert.equal(await js('document.querySelectorAll("#fullscreen-cards [data-limit]").length'),7,'All active limits need their own prominent display.');
 assert.match(await txt('.daily-plan'),/76%.*left/s);
 assert.match(await txt('[data-limit=fable]'),/Fable weekly.*18%.*left.*82% used/s);
 assert.match(await txt('[data-provider=Claude] [data-limit=session]'),/5-hour.*70%.*left.*30% used/s);
 await click('[data-limit=fable]');
 assert.match(await txt('dialog'),/Fable weekly limit/);await click('[aria-label="Close"]');

 checkRemoved();
 assert.equal(await js('document.querySelectorAll("#feedback,textarea").length'),0);
 assert.doesNotMatch(await txt('body'),/feedback/i);
 await checkToolbar(w,js,capture,post,data);
 assert.deepEqual(events,[],'Inspecting the toolbar must not run an action');
 assert.match(await txt('.meter-caption'),/18.89%.*week/);
 await capture('orbit');
 const refill=require('../fixtures/reset-fixtures.cjs').refilledClaude(now);
 await post([data[0],refill]);
 assert.match(await txt('.chart-caption'),/guide restarts at the refill/);
 assert.equal(await js('document.querySelector("[data-provider=Claude] [data-limit=week]").dataset.left'),'69');
 await click('[data-provider=Claude] [data-limit=week]');
 assert.match(await txt('dialog'),/Refill first seen .* with 70% left/);
 await capture('refill');
 await click('[aria-label="Close"]');
 await checkWeeklyLayout(w,wc,js,capture,data);
 w.setContentSize(1366,768);await post(data);
 await click('[data-limit=fable] time');
 assert.match(await txt('dialog'),/Fable reset/);
 assert.match(await txt('dialog'),/Count not reported/);
 await capture('fable');
 await key('Escape');
 assert.equal(await js('document.querySelector("dialog[open]")===null'),true);
 assert.deepEqual(events,[]);
 await click('[aria-label="Banked resets for Codex"]');
 assert.match(await txt('dialog'),/Weekly and 5-hour limits/);
 await click('[aria-label="Close"]');
 await click('.segments button:last-child');
 await until('!!document.querySelector("[data-day]")','The daily chart must contain recorded days.');
 await click('.legend button');
 assert.equal(await js('document.querySelectorAll(".legend button[aria-pressed=true]").length'),1);
 await capture('days');
 await click('.legend button');
 await click('.segments button:first-child');
 await js('document.querySelector("#refresh-all").click();document.querySelector("#refresh-all").click()');
 await post(data,'dark',now,{Codex:{state:'checking'},Claude:{state:'success'}});
 assert.equal(await js('document.querySelector("#refresh-all").disabled'),true);
 await click('#refresh-all');
 await post(data,'dark',now,{Codex:{state:'error',message:'Collector unavailable'},Claude:{state:'success'},Gemini:{state:'success'}});
 assert.equal(await js('document.querySelector("#refresh-all").disabled'),false);
 assert.match(await txt('.refresh-report'),/Codex/);
 await post(data);
 await click('[aria-label="Switch to compact strip"]');
 assert.deepEqual(events,['check-all','exit-fullscreen']);
 for(const [width,height,count,theme] of [[1920,1080,2,'dark'],[1920,1080,3,'light'],[1440,900,3,'dark'],[1366,768,3,'dark'],[1280,720,3,'light'],[1120,720,3,'dark'],[1120,720,2,'dark'],[1024,768,2,'light'],[1366,768,1,'dark'],[800,1100,3,'dark'],[768,1024,2,'dark'],[680,700,2,'dark'],[680,700,3,'light'],[420,780,3,'light']]){
  w.setContentSize(width,height);
  await post(data.slice(0,count),theme);
  const layout=await js(`(()=>{
   const nodes=[...document.querySelectorAll('button, .line,.account, .ledger, .daily-plan, .plan-line, .heading,.bank-row,.legend,.limit-orbit,.provider-name')];
   const scores=[...document.querySelectorAll('[data-limit] .orbit-copy strong')].map(n=>parseFloat(getComputedStyle(n).fontSize));
   const primary=scores.length&&Math.min(...scores);
   if(primary<20||Math.max(...scores)-primary>9)badLimit();
   function badLimit(){throw Error('Limit values should all be prominent '+scores.join(', '))}
   const bad=nodes.filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className+': '+e.scrollWidth+'/'+e.clientWidth);
   const themeCorrect=getComputedStyle(document.querySelector('.limit-figure')).color===getComputedStyle(document.body).color;
   return {bad,width:innerWidth,height:innerHeight,themeCorrect,scroll:document.documentElement.scrollHeight-innerHeight,excess:document.documentElement.scrollWidth-innerWidth,bottom:Math.ceil(document.querySelector('.workspace').getBoundingClientRect().bottom-innerHeight)};
  })()`);
  await capture('dash-'+width+'-'+count);
  console.log('layout',layout);
  assert.deepEqual(layout.bad,[]);
  assert.ok(layout.excess<=1);
  assert.equal(layout.themeCorrect,true,'Reset text must immediately match the selected theme');
  assert.ok(layout.scroll<=1,'All dashboard controls should fit without scrolling '+width+'x'+height+' '+layout.scroll);
  if(width>=1100&&height>=720)assert.ok(layout.bottom<=2,'Summary should fit on a laptop without scrolling');
 }
 w.setContentSize(1366,768);
 const neg=require('../fixtures/weighted-fixtures.cjs').fixture('Claude','weighted-negative',now);
 await post([data[0],neg]);
 assert.match(await txt('.daily-plan'),/over today/);
 assert.equal(await js('document.querySelectorAll(".over path.arc").length'),0);
 await capture('over');
 const late=structuredClone(data.slice(0,2));
 Object.assign(late[0].windows[0].budget,{status:'budget',today:-2,allocation:0,usedToday:2,todayHours:0,basis:'first-reading estimate'});
 Object.assign(late[1].windows[0].budget,{status:'unknown',today:null,allocation:null,basis:'first-reading estimate'});
 await post(late);
 assert.deepEqual(await js('[...document.querySelectorAll("[data-limit=week]")].map(e=>e.dataset.week)'),['64','44']);
 assert.match(await txt('.daily-plan'),/2% of week used outside plan/);
 assert.doesNotMatch(await txt('#fullscreen-cards'),/budget spent|over today|0% left/);
 assert.equal(await js('document.querySelectorAll("#fullscreen-cards [data-limit] time[datetime]").length'),5);
 await capture('after-hours');
 const local=structuredClone(late);
 local[0].windows=local[0].windows.slice(0,1);
 local[1].windows[1].remaining=82;local[1].windows[1].used=18;
 local[1].windows[2].remaining=93;local[1].windows[2].used=7;
 local[1].windows[2].resetAt=local[1].windows[0].resetAt;
 await post(local);
 assert.equal(await js('document.querySelectorAll("[data-limit=session]").length'),1);
 assert.equal(await js('document.querySelectorAll("[data-limit=fable]").length'),1);
 await capture('four-limits-laptop');
 w.setContentSize(1920,1080);await pause(180);await capture('four-limits');
 const overflow=await js('document.documentElement.scrollHeight-innerHeight');
 assert.ok(overflow<=1,'Four limits scroll by '+overflow+'px on desktop');
 w.setContentSize(1366,768);
 local[1].windows[1].resetAt=new Date(now+1000).toISOString();
 await post(local,'dark',now+2000);
 assert.doesNotMatch(await txt('[data-provider=Claude] [data-limit=session]'),/82%/);
 assert.match(await txt('[data-limit=fable]'),/93%/);
 await post(data,'dark',now+16*60000);
 assert.equal(await js('document.querySelectorAll("[data-state=stale]").length'),3);
 assert.equal(await js('document.querySelectorAll("#fullscreen-cards [data-limit] time[datetime]").length'),0);
 assert.doesNotMatch(await txt('main'),/left today/);
 assert.match(await txt('main'),/Waiting for data/);
 await capture('stale');
 await post(data,'dark',now+4*86400000);
 assert.match(await txt('main'),/New week pending/);
 assert.doesNotMatch(await txt('main'),/left today/);
 await capture('reset');
 const empty=data.map(a=>fromApp('usage/dashboard-model.cjs').build(a.name,null));
 await post(empty);
 assert.equal(await js('document.querySelectorAll("#fullscreen-cards [data-limit] time[datetime]").length'),0);
 await capture('offline');
 await post(data);
 assert.equal(await js('document.querySelectorAll("[data-state=ready]").length'),3);
 await click('[aria-label="How it works"]');
 assert.match(await txt('dialog'),/Reading the dial/);
 await click('[aria-label="Close"]');
 w.destroy();
 console.log('Orbit pass');
}
// Branch questions share their parent's position. Review follows the five main steps.
const setupPosition={providers:1,pace:2,hours:2,week:2,peek:3,toggle:4,agents:5,alerts:5,review:6};
async function checkProgress(js,id){
 const shown=await js(`(()=>{const bar=document.querySelector('[role=progressbar]');return {
  now:bar.getAttribute('aria-valuenow'),max:bar.getAttribute('aria-valuemax'),fill:Math.round(parseFloat(bar.firstElementChild.style.width)),
  count:document.querySelector('.question-index>span')?.innerText??null}})()`);
 const at=setupPosition[id];
 assert.deepEqual(shown,{now:String(at),max:'6',fill:Math.round(at*100/6),count:id==='review'?null:at+' of 5'},'Wrong setup progress on '+id);
 assert.equal(await js('document.querySelectorAll("#settings textarea").length'),0);
}
async function welcome(){
 checkRemoved();
 let session,answers,actions=[],saves=[],locked=false;
 const edit=async(js,selector,value)=>{await js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+'); el.value='+JSON.stringify(value)+';el.dispatchEvent(new Event("change",{bubbles:true}))})()');await pause(35)};
 // Text fields: set the value the way typing does, so React sees the change.
 const type=async(js,selector,value)=>{await js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,'+JSON.stringify(value)+');el.dispatchEvent(new Event("input",{bubbles:true}))})()');await pause(35)};
 const fresh={...fromApp('settings/setup.cjs').load(path.join(out,'never-written.json')),platform:'win32',theme:'dark',
  agentInfo:{detected:['codex','claude','antigravity','copilot'],connected:[],report:{accounts:[],preferences:{}}},
  team:{enabled:false,server:'',member:'',hasToken:false}};
 const memberToken='made-up-member-token-abc123';
 ipcMain.handle('pacer-setup',async(e,method,name)=>{
  actions.push([method,name]);
  if(method==='init')return session;
  if(method==='key-test')return name!=='F10';
  if(method==='save'){saves.push(name);return locked?{error:'Check your folder permissions.'}:{saved:true}}
  if(method==='detect')return answers[name];
  if(method==='connect'){await pause(90);return 'connected'}
  if(method==='login')return true;
  if(method==='decisions'){
   if(name.action==='remove')decided=decided.filter(d=>d.id!==name.id);
   if(name.action==='change')decided=decided.map(d=>d.id===name.id?{...d,...name.patch}:d);
   return {decisions:decided,problem:null};
  }
 });
 let decided=['Do more this week','Always keep two agents'].map((text,i)=>({id:'0000000'+i,text,provider:i?null:'Claude',model:null,option:i?null:'more',ends:i?'never':'reset',endsAt:null,
  active:true,covers:i?'every provider':'Claude',until:i?'until the user changes it':'until Thu, 3:00 PM',saved:'Mon, 9:00 AM',savedBy:i?'codex':'claude'}));
 const create=async(width,height)=>{
  const ui=makeWindow('setup-preload.cjs',width,height);
  await ui.w.loadFile(path.join(root,'setup.html'));
  await ui.until('document.querySelectorAll("#providers [type=checkbox]").length===3','Setup needs independent provider choices');
  await pause(160);return ui;
 };
 session={...fresh,completed:true,providers:['Codex']};answers={Codex:'connected',Claude:'missing',Gemini:'unavailable'};
 let {w,js,capture,click,until}=await create(960,806);
 await until('document.getElementById("Codex").checked','The saved account should be selected in Settings');
 assert.deepEqual(actions.filter(a=>a[0]==='connect'),[]);
 assert.equal(await js('document.getElementById("Gemini").checked'),false);
 assert.equal(await js('document.getElementById("save").disabled'),false);
 await capture('edit-usage');
 await click('#shortcuts-page');
 assert.match(await js('document.querySelector("main").innerText'),/Hold to peek/);
 const shortcut=async(type,key)=>{
  await click('#record-'+type);
  await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{code:'+JSON.stringify(key)+',key:'+JSON.stringify(key)+',bubbles:true,cancelable:true}))');
  await pause(100);
 };
 await shortcut('peek','F10');
 assert.match(await js('document.getElementById("key-message").innerText'),/in use|unavailable/i);
 await shortcut('peek','F8');
 await shortcut('toggle','F8');
 assert.match(await js('document.getElementById("key-message").innerText'),/different|already/i);
 await shortcut('toggle','F9');
 await capture('keys');
 await click('#try-keys');
 const trigger=async(type,key)=>{await js('window.dispatchEvent(new KeyboardEvent('+JSON.stringify(type)+',{code:'+JSON.stringify(key)+',key:'+JSON.stringify(key)+',bubbles:true,cancelable:true}))');await pause(65)};
 await trigger('keydown','F8');assert.equal(await js('document.querySelector("[data-try]").dataset.try'),'peek');
 await capture('keys-peek');
 await trigger('keyup','F8');assert.equal(await js('document.querySelector("[data-try]").dataset.try'),'idle');
 await trigger('keydown','F9');await trigger('keyup','F9');
 assert.equal(await js('document.querySelector("[data-try]").dataset.try'),'toggle');
 await trigger('keydown','F9');await trigger('keyup','F9');
 assert.equal(await js('document.querySelector("[data-try]").dataset.try'),'idle');
 await click('#try-keys');await click('#clear-peek');
 await click('#usage-page');
 await click('#Claude-check');await until('document.getElementById("Claude").checked && document.getElementById("Claude-status").dataset.state==="connected"','Claude must connect independently');
 await click('#guide-custom');
 await edit(js,'#start',20);await edit(js,'#end',12);
 assert.equal(await js('document.getElementById("save").disabled'),true);
 assert.equal(await js('!!document.querySelector(".guide-editor polyline")'),false);
 await edit(js,'#start',8);await edit(js,'#end',22);
 assert.equal(await js('!!document.querySelector(".guide-editor polyline")'),true);
 await edit(js,'#zone','Asia/Tokyo');
 await click('#weekdays');
 assert.equal(await js('document.getElementById("day-Sat").hidden'),true);
 await click('#customize-days');
 assert.equal(await js('document.getElementById("day-Sat").hidden'),false);
 assert.equal(await js('document.getElementById("day-Sat").value'),'0');
 assert.equal(await js('document.getElementById("share-Wed").textContent'),'20%');
 await click('#agents-page');
 assert.equal(await js('document.getElementById("agents-enabled").checked'),false);
 await click('#agents-enabled');await click('#allow-switch');
 await edit(js,'#worker-count',3);
 await edit(js,'#when-fast','pause');
 await click('#preview-fast');
 assert.match(await js('document.getElementById("advice").innerText'),/switch|use Claude/i);
 await click('#allow-switch');
 assert.match(await js('document.getElementById("advice").innerText'),/pause/i);
 await until('document.querySelectorAll("#decisions li").length===2','Saved decisions must be listed');
 assert.match(await js('document.getElementById("decisions").innerText'),/Do more this week\s+Claude · until Thu, 3:00 PM · saved Mon, 9:00 AM by claude/);
 await js('document.getElementById("decisions").scrollIntoView()');await capture('decisions');
 await click('[aria-label="Edit “Do more this week”"]');
 assert.equal(await js('document.getElementById("decision-option").selectedOptions[0].text'),'Do more');
 await type(js,'#decision-text','Do a little more');await edit(js,'#decision-option','');await edit(js,'#decision-ends','never');
 await js('document.getElementById("decisions").scrollIntoView({block:"end"})');await capture('decision-edit');
 await js('document.getElementById("decision-text").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))');
 await until('!document.getElementById("decision-text")','Saving a decision must close its editor');
 assert.deepEqual(actions.findLast(a=>a[0]==='decisions'&&a[1].action!=='list')[1],{action:'change',id:'00000000',patch:{text:'Do a little more',ends:'never',option:null}});
 await click('[aria-label="Edit “Do a little more”"]');
 await js('document.getElementById("decision-text").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))');await pause(60);
 assert.ok(!actions.some(a=>a[0]==='cancel'),'Escape in a decision must not leave settings');
 await click('[aria-label="Delete “Do a little more”"]');
 assert.equal(await js('document.querySelectorAll("#decisions li").length'),2,'Deleting asks once more');
 await click('[aria-label="Confirm deleting “Do a little more”"]');
 await until('document.querySelectorAll("#decisions li").length===1','The decision must be gone');
 decided=[...decided,{...decided[0],id:'00000009',text:'Saved by an agent meanwhile'}];
 await until('document.querySelectorAll("#decisions li").length===2','A decision saved by an agent must appear',8000);
 assert.equal(saves.length,0,'Decisions are saved apart from the settings');
 await capture('agents');
 await click('#usage-page');
 locked=true;await click('#save');
 assert.equal(saves.length,1);
 assert.match(await js('document.getElementById("notice").innerText'),/permissions/);
 locked=false;await click('#save');
 assert.equal(saves.length,2);
 const saved=fromApp('settings/setup.cjs').validate(saves.at(-1));
 assert.deepEqual(saved.providers,['Codex','Claude']);
 assert.deepEqual(saved.shortcuts,{peek:'',toggle:'F9'});
 assert.equal(saved.agents.enabled,true);assert.equal(saved.agents.maxWorkers,3);
 assert.equal(saved.agents.whenFast,'pause');assert.equal(saved.agents.allowSwitch,false);
 assert.equal(saved.schedule.timezone,'Asia/Tokyo');assert.equal(saved.schedule.endHour,22);
 assert.deepEqual(saved.schedule.weekdayWeights,[0,1,1,1,1,1,0]);
 assert.equal(saves.at(-1).team,undefined,'Settings saved without touching the Team page must not send team settings');
 w.destroy();
 // Team page: off by default, save waits for a valid address, name and token, the handoff choice is saved with the agent preferences.
 session={...fresh,...saved};
 ({w,js,capture,click}=await create(960,806));
 await click('#team-page');
 assert.equal(await js('document.getElementById("team-enabled").checked'),false);
 assert.equal(await js('!!document.getElementById("team-server")'),false);
 await click('#team-enabled');
 assert.equal(await js('document.getElementById("save").disabled'),true);
 assert.match(await js('document.getElementById("notice").innerText'),/https address/);
 await type(js,'#team-server','http://example.com');
 assert.equal(await js('document.getElementById("save").disabled'),true);
 await type(js,'#team-server','http://127.0.0.1:8787');
 await type(js,'#team-member','alice');
 assert.match(await js('document.getElementById("notice").innerText'),/member token/);
 await type(js,'#team-token',memberToken);
 assert.equal(await js('document.getElementById("team-token").type'),'password');
 await edit(js,'#team-handoff','proceed');
 assert.equal(await js('document.getElementById("save").disabled'),false);
 await capture('team');
 await click('#save');
 assert.equal(saves.length,3);
 assert.deepEqual(saves.at(-1).team,{enabled:true,server:'http://127.0.0.1:8787',member:'alice',token:memberToken});
 assert.equal(fromApp('settings/setup.cjs').validate(saves.at(-1)).agents.handoff,'proceed');
 w.destroy();
 // Reopened with a saved token: the token is never shown back, and an unchanged save sends no team settings.
 session={...fresh,...saved,team:{enabled:true,server:'http://127.0.0.1:8787',member:'alice',hasToken:true,problem:'The team server refused this member token. Pacer stopped sending until you save the team settings again.'}};
 {const ui=await create(950,828);
  await ui.click('#team-page');
  // A refusal from the team server shows on the Team page.
  assert.match(await ui.js('document.getElementById("team-problem").innerText'),/refused this member token.*stopped sending/s);
  assert.equal(await ui.js('document.getElementById("team-token").value'),'');
  assert.match(await ui.js('document.getElementById("team-token").placeholder'),/Saved/);
  assert.equal(await ui.js('document.documentElement.innerHTML.includes('+JSON.stringify(memberToken)+')'),false);
  assert.equal(await ui.js('document.getElementById("save").disabled'),false);
  // Saving again unchanged retries: the team settings go with the save, with no token, so the saved one is kept.
  await ui.click('#save');
  assert.equal(saves.length,4);
  assert.deepEqual(saves.at(-1).team,{enabled:true,server:'http://127.0.0.1:8787',member:'alice',token:''});
  ui.w.destroy();}
 // Without a problem, an unchanged save sends no team settings.
 session={...session,team:{...session.team,problem:''}};
 {const ui=await create(950,828);
  await ui.click('#team-page');
  assert.equal(await ui.js('!!document.getElementById("team-problem")'),false);
  await ui.click('#save');
  assert.equal(saves.length,5);assert.equal(saves.at(-1).team,undefined);
  ui.w.destroy();}
 saves.splice(2);
 session={...fresh,...saved,theme:'light',team:{enabled:true,server:'https://pacer-team.example.com',member:'alice',hasToken:true}};answers={Codex:'signin',Claude:'paused',Gemini:'connected'};
 for(const [width,height] of [[950,828],[820,650],[620,520],[520,620]]){
  const ui=await create(width,height);
  assert.equal(await ui.js('document.getElementById("Gemini").checked'),false);
  assert.equal(await ui.js('document.getElementById("zone").value'),'Asia/Tokyo');
  await ui.capture('settings-'+width);
  for(const page of ['usage','shortcuts','agents','team']){
   if(page==='shortcuts')await ui.click('#shortcuts-page');
   if(page==='agents')await ui.click('#agents-page');
   if(page==='team'){await ui.click('#team-page');await ui.capture('team-'+width)}
   const fit=await ui.js(`({overflow:document.documentElement.scrollWidth-innerWidth,footer:Math.round(document.querySelector('footer').getBoundingClientRect().bottom-innerHeight),
     clips:[...document.querySelectorAll('button,label,.provider-row,.day-row,main,footer,section')].filter(el=>el.scrollWidth>el.clientWidth+3).map(el=>el.className||el.id)})`);
   console.log(page,width,fit);assert.ok(fit.overflow<=0);assert.ok(fit.footer<=1);assert.deepEqual(fit.clips,[]);
  }
  await ui.click('#cancel');assert.equal(actions.at(-1)[0],'cancel');ui.w.destroy();
 }
 assert.equal(saves.length,2);
 session=fresh;answers={Codex:'connected',Claude:'missing',Gemini:'unavailable'};
 const tour=await create(960,806);
 const step=async(id,go='#continue')=>{
  if(go)await tour.click(go);
  await tour.until('document.querySelector("#settings").dataset.step==='+JSON.stringify(id),'Missing guided question '+id);
  assert.equal(await tour.js('document.querySelectorAll("#settings h1").length'),1);
  assert.equal(await tour.js('document.activeElement===document.querySelector("#settings h1")'),true);
  await checkProgress(tour.js,id);
  await pause(260);
 };
 await step('providers',null);
 assert.equal(await tour.js('document.querySelectorAll("#zone,#weekdays,#record-peek,#client-codex,#save").length'),0);
 assert.equal(await tour.js('document.getElementById("Codex").checked'),true);
 const checkOrbit=async()=>assert.ok(await tour.js(`[...document.querySelectorAll(".provider-orbit")].every(g=>{
   const mark=g.querySelector('.mark').getBoundingClientRect(),circle=g.querySelector('.beacon').getBoundingClientRect();
   return mark.width<circle.width&&Math.abs(mark.x+mark.width/2-circle.x-circle.width/2)<2&&Math.abs(mark.y+mark.height/2-circle.y-circle.height/2)<2;
  })`),'A provider icon must stay inside its orbit.');
 await checkOrbit();
 await tour.capture('welcome');
 await tour.click('#Claude-check');await tour.until('document.getElementById("Claude-status").dataset.state==="connected"','Claude connection');
 await step('pace');
 assert.equal(await tour.js('document.getElementById("guide-smooth").getAttribute("aria-pressed")'),'true');
 assert.ok(await tour.js('getComputedStyle(document.querySelector(".pace-example polyline")).strokeDasharray!=="none"'));
 await tour.capture('smooth');
 await tour.click('#guide-workdays');await pause(280);await tour.capture('workdays');
 await tour.click('#guide-custom');
 await step('hours');await tour.capture('hours');
 await edit(tour.js,'#start',20);await edit(tour.js,'#end',12);
 assert.equal(await tour.js('document.getElementById("continue").disabled'),true);
 await edit(tour.js,'#start',8);await edit(tour.js,'#end',22);
 await edit(tour.js,'#zone','Asia/Tokyo');
 await step('week');await tour.click('#weekdays');
 assert.equal(await tour.js('document.getElementById("share-Wed").textContent'),'20%');
 await pause(360);
 assert.equal(await tour.js('Math.round(document.querySelector(".share-col[data-off=true] .share-bar").getBoundingClientRect().height)'),0);
 await tour.capture('weekly-split');
 await step('hours','#back');
 assert.equal(await tour.js('document.getElementById("zone").value'),'Asia/Tokyo');
 await step('week');assert.equal(await tour.js('document.getElementById("weekdays").getAttribute("aria-pressed")'),'true');
 await tour.click('#customize-days');assert.equal(await tour.js('document.getElementById("day-Sat").value'),'0');
 await tour.capture('custom-days');
 await step('peek');
 await tour.click('#record-peek');await tour.key('F8');await pause(150);
 await tour.click('#try-keys');
 await tour.wc.sendInputEvent({type:'keyDown',keyCode:'F8'});await pause(250);await tour.capture('hold-peek');
 assert.equal(await tour.js('document.querySelector("[data-try]").dataset.try'),'peek');
 await tour.wc.sendInputEvent({type:'keyUp',keyCode:'F8'});await pause(150);await tour.click('#try-keys');
 await step('toggle');
 assert.equal(await tour.js('!!document.querySelector("#record-peek")'),false);
 await tour.click('#record-toggle');await tour.key('F8');await pause(150);
 assert.match(await tour.js('document.getElementById("key-message").innerText'),/different|already/i);
 await tour.click('#record-toggle');await tour.key('F9');await pause(150);
 await tour.capture('toggle');await step('peek','#back');await tour.click('#clear-peek');await step('toggle');
 assert.equal(await tour.js('document.getElementById("record-toggle").textContent'),'F9');
 await step('agents');
 assert.equal(await tour.js('document.querySelectorAll(".agent-options input:checked").length'),0,'Detected agents require opt-in');
 await tour.click('#client-codex');await tour.click('#client-claude');await tour.capture('link');
 await step('alerts');await tour.capture('alerts');
 const label=()=>tour.js('document.getElementById("continue").innerText.trim()');
 await tour.click('#instructions-only');assert.equal(await label(),'Review setup');
 await step('review');await step('alerts','#back');
 assert.equal(await tour.js('document.getElementById("instructions-only").getAttribute("aria-pressed")'),'true');
 await step('agents','#back');assert.equal(await label(),'Continue');
 // The command alone has no alerts question, so agents leads straight to review.
 await tour.click('#cli-only');assert.equal(await label(),'Review setup');
 await step('review');await step('agents','#back');
 await tour.click('#client-codex');await tour.click('#client-claude');await step('alerts');
 await step('review');await checkOrbit();await tour.capture('review');
 assert.deepEqual(await tour.js('[...document.querySelectorAll(".review button")].map(b=>b.id)'),
  ['edit-providers','edit-pace','edit-hours','edit-week','edit-peek','edit-toggle','edit-agents','edit-alerts']);
 assert.equal(saves.length,2);
 await step('agents','#edit-agents');await step('alerts');assert.equal(await label(),'Return to review');await step('review');
 await step('alerts','#edit-alerts');await step('review','#back');
 await step('hours','#edit-hours');await edit(tour.js,'#end',21);await step('review');
 assert.match(await tour.js('document.querySelector("#edit-hours").innerText'),/9:00 PM/);
 locked=true;await tour.click('#save');assert.match(await tour.js('document.getElementById("notice").innerText'),/permissions/);
 locked=false;await tour.click('#save');
 const final=fromApp('settings/setup.cjs').validate(saves.at(-1));
 assert.deepEqual(final.providers,['Codex','Claude']);
 assert.deepEqual(final.agents.clients,['codex','claude']);assert.equal(final.agents.alerts,false);
 assert.deepEqual(final.shortcuts,{peek:'',toggle:'F9'});assert.equal(final.schedule.endHour,21);
 tour.w.destroy();
 answers={Codex:'missing',Claude:'unavailable',Gemini:'signin'};
 const empty=await create(940,760);
 assert.equal(await empty.js('document.getElementById("continue").disabled'),true);
 await empty.click('#gemini-login');assert.deepEqual(actions.at(-1),['login','Gemini']);
 await empty.click('#Gemini-check');await pause(150);
 await empty.click('#continue');await empty.click('#guide-custom');await empty.click('#continue');await empty.click('#continue');await empty.click('#customize-days');
 for(const day of ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'])await edit(empty.js,'#day-'+day,0);
 assert.ok(await empty.js('document.getElementById("continue").disabled'));
 await empty.click('#even');await empty.click('#continue');
 for(const id of ['peek','toggle','agents']){
  assert.equal(await empty.js('document.querySelector("#settings").dataset.step'),id);
  assert.match(await empty.js('document.getElementById("continue").innerText'),/skip/i);
  await empty.click('#continue');
 }
 await checkProgress(empty.js,'review');
 await empty.click('#back');assert.equal(await empty.js('document.querySelector("#settings").dataset.step'),'agents');
 await empty.click('#continue');
 await empty.click('#save');
 assert.deepEqual(saves.at(-1).shortcuts,{peek:'',toggle:''});assert.equal(saves.at(-1).agents.enabled,false);
 assert.deepEqual(saves.at(-1).providers,['Gemini']);
 empty.w.destroy();
 const pending=Promise.withResolvers();
 answers={Codex:pending.promise,Claude:'missing',Gemini:'detected'};
 const late=await create(900,750);
 await late.click('#Claude');pending.resolve('connected');await pause(120);
 assert.equal(await late.js('document.getElementById("Codex").checked'),false);
 await late.click('#use-defaults');
 assert.equal(await late.js('document.querySelector("#settings").dataset.step'),'review');
 assert.equal(await late.js('!!document.getElementById("edit-hours")'),false);
 await checkProgress(late.js,'review');
 await late.click('#save');
 assert.deepEqual(saves.at(-1).providers,['Claude']);
 assert.equal(saves.at(-1).schedule.startHour,0);assert.equal(saves.at(-1).schedule.endHour,24);
 const smooth=await create(960,760);
 await smooth.click('#Claude');await smooth.click('#continue');await smooth.click('#guide-workdays');
 await smooth.click('#continue');assert.equal(await smooth.js('document.querySelector("#settings").dataset.step'),'peek');
 for(let i=0;i<3;i++)await smooth.click('#continue');
 await smooth.click('#save');
 assert.deepEqual(saves.at(-1).schedule.weekdayWeights,[0,1,1,1,1,1,0]);
 assert.equal(saves.at(-1).schedule.startHour,0);smooth.w.destroy();
 late.w.destroy();ipcMain.removeHandler('pacer-setup');
 console.log('Welcome pass');
}
app.on('window-all-closed',()=>{});
setTimeout(()=>{console.error('Desktop check timed out in '+mode);app.exit(2)},85000).unref();
app.whenReady().then(async()=>{
 if(['orbit','all'].includes(mode))await orbit();
 if(['inline','all'].includes(mode))await inline();
 if(['welcome','all'].includes(mode))await welcome();
 if(mode==='duet')await duetLayout();
 if(mode==='access')await access();
 if(mode==='recorder')await require('./shortcut-recorder-qa.cjs')({makeWindow,fromApp,root,out,pause,ipcMain});
 if(mode==='live')await live();
 if(mode==='journey')await journey();
 assert.deepEqual(viewErrors,[]);
 fs.writeFileSync(process.env.QA_RESULT,'passed');app.exit(0);
}).catch(err=>{console.error(err,viewErrors);app.exit(1)});

async function journey(){
 const folder=app.getPath('userData'),file=path.join(folder,'setup.json');
 const Setup=fromApp('settings/setup.cjs');
 let saved=Setup.load(file),persisted=0;
 const hotkeys=fromApp('settings/shortcuts.cjs').controller({os:require('electron').globalShortcut,watch:()=>()=>{},show(){},hide(){},toggle(){}});
 // Team mode through the real save path: the setup window's IPC, then the app's team sharer, with every team
 // file in a temporary home inside this test's own profile and a made-up token. No request leaves the test.
 const teamHome=path.join(folder,'team-home'),sends=[];
 const share=fromApp('team/team-share.cjs').sharer({home:teamHome,settle:0,fetch:async(url,init)=>{sends.push({url,init});return new Response('{"ok":true}',{status:200})}});
 const command={node:process.execPath,cli:path.join(root,'agents','agent-cli.cjs')};
 const wizard=fromApp('setup-window.cjs')({
  hotkeys,resumeKeys:()=>hotkeys.resume(),
  getSettings:()=>({...saved,agentInfo:{detected:[],connected:[]},team:share.view(),theme:'dark'}),
  apply:share.applying(value=>{hotkeys.set(value.shortcuts);saved=Setup.save(file,value);persisted++},command),
  check:async name=>name==='Codex'?'connected':name==='Gemini'?'unavailable':'signin'
 });
 async function open(page='usage'){
  const result=wizard.open(undefined,page);
  const w=BrowserWindow.getAllWindows()[0],wc=w.webContents;
  const js=text=>wc.executeJavaScript(text);
  const click=async selector=>{await js('document.querySelector('+JSON.stringify(selector)+').click()');await pause(70)};
  for(let i=0;i<60;i++){await pause(60);if(await js('document.querySelectorAll("#save,#continue").length===1 && (document.querySelector("#Codex-status")?.dataset.state==="connected" || !!document.querySelector("#record-peek"))'))return {result,w,wc,js,click}}
  throw Error('The real setup window did not finish loading.');
 }
 const initial=await open();
 assert.equal(await initial.js('document.querySelector("#Codex").checked'),true);
 assert.equal(await initial.js('document.querySelector("#Claude").checked'),false);
 await initial.click('#Claude');
 await initial.click('#continue');await initial.click('#guide-custom');await initial.click('#continue');await initial.click('#continue');
 await initial.click('#lighter');await initial.click('#continue');
 assert.equal(await initial.js('document.querySelectorAll(".record kbd").length'),0);
 await initial.click('#record-peek');initial.wc.sendInputEvent({type:'keyDown',keyCode:'F8'});
 initial.wc.sendInputEvent({type:'keyUp',keyCode:'F8'});await pause(250);
 assert.equal(await initial.js('document.querySelector("#record-peek").textContent'),'F8');
 await initial.click('#clear-peek');
 await initial.click('#continue');await initial.click('#continue');await initial.click('#continue');
 assert.equal(await initial.js('document.querySelector("#settings").dataset.step'),'review');
 await initial.click('#save');assert.equal(await initial.result,true);
 assert.equal(persisted,1);
 saved=Setup.load(file);
 assert.deepEqual(saved.providers,['Codex','Claude']);
 assert.deepEqual(saved.schedule.weekdayWeights,[.5,1,1,1,1,1,.5]);
 assert.deepEqual(saved.shortcuts,{peek:'',toggle:''});
 const reopened=await open('shortcuts');
 assert.ok(await reopened.js('!!document.querySelector("#record-toggle")'));
 await reopened.click('#usage-page');
 assert.equal(await reopened.js('document.querySelector("#day-Sun").value'),'0.5');
 await reopened.click('#even');
 await reopened.click('#cancel');assert.equal(await reopened.result,false);
 assert.equal(persisted,1);assert.deepEqual(Setup.load(file),saved);
 // Team page: turn team mode on and save through the real IPC path.
 const token='made-up-member-token-journey01';
 const result=wizard.open(undefined,'team');
 const w=BrowserWindow.getAllWindows()[0],js=text=>w.webContents.executeJavaScript(text);
 for(let i=0;i<60&&!await js('!!document.querySelector("#team-enabled")').catch(()=>false);i++)await pause(60);
 const type=async(selector,value)=>{await js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,'+JSON.stringify(value)+');el.dispatchEvent(new Event("input",{bubbles:true}))})()');await pause(40)};
 await js('document.querySelector("#team-enabled").click()');await pause(70);
 await type('#team-server','https://team.example');await type('#team-member','alice');await type('#team-token',token);
 await js('document.querySelector("#save").click()');
 assert.equal(await result,true,'the window closes after a saved team change');
 assert.equal(persisted,2,'the other settings were saved too');
 assert.deepEqual(share.view(),{enabled:true,server:'https://team.example',member:'alice',hasToken:true,problem:''});
 const files=fs.readdirSync(teamHome,{recursive:true}).map(f=>path.join(teamHome,f)).filter(f=>fs.statSync(f).isFile());
 assert.ok(files.some(f=>f.endsWith('pacer.cmd')),'saving team mode installs the pacer command');
 for(const f of [...files,file])assert.ok(!fs.readFileSync(f,'latin1').includes(token),'no plain-text token in '+f);
 assert.equal(await fromApp('team/team.cjs').team({home:teamHome}).token.readAsync(),token);
 assert.equal(sends.length,0,'saving sends nothing');
 hotkeys.dispose();
 console.log('PASS actual setup IPC, OS keyboard event, save, restart from disk, cancel with intact schedule, team settings through the real save path');
}
async function live(){
 const {w,js,until,wc}=makeWindow('preload.cjs');
 const names=['Codex','Claude'];
 const {Store}=fromApp('providers/provider-readings.cjs');
 const data=new Store({weekdayWeights:true,schedule});
 const summary=[],values=[];
 for(const [i,name] of names.entries()){
  const raw=await fromApp('providers/local-status.cjs').read(4317+i);
  const pair=data.update(name,raw),original=pair.dashboard.windows.find(row=>row.slot==='seven_day'||row.limitId==='codex'&&Date.parse(row.resetAt)-Date.parse(row.startAt)>=6*86400000);
  const source=raw&&fromApp('settings/setup.cjs').classify(name,raw);
  summary.push({name,source:source||'missing',current:pair.model.collection.state==='connected',weekly:!!original?.numeric});
  if(name==='Codex'&&original?.numeric){
   assert.equal(raw.lastSuccess,original.observedAt);
   assert.equal(raw.snapshot?.observedAt,original.observedAt);
  }
  values.push(pair.dashboard);
 }
 const ready=new Promise(r=>ipcMain.once('strip-ready',r));
 await w.loadFile(path.join(root,'fullscreen.html'));
 await Promise.race([ready,pause(1800)]);
 wc.send('strip-state',{dashboard:values,fullscreen:{theme:'dark'},schedule,now:Date.now(),checks:{}});
 await until('document.querySelectorAll(".account").length===2','Missing live dashboard cards');
 const actual=await js('[...document.querySelectorAll(".account")].map(e=>({name:e.dataset.provider,current:e.dataset.state==="ready",balance:e.querySelector("[data-week]").dataset.week}))');
 const agentData=fromApp('agents/agent-export.cjs').report(values,{enabled:true});
 for(const [i,row] of summary.entries()){
  const value=actual[i],account=agentData.accounts[i];
  assert.equal(value.name,row.name);assert.equal(value.current,row.current&&row.weekly&&row.source==='connected');
  if(value.current){
   assert.equal(Number(value.balance),account.weekLeft);
   assert.equal(Number(value.balance),data.view(row.name).model.weeklyRemaining);
  }else assert.equal(value.balance,'');
 }
 console.log('Read-only provider match',summary);
 w.destroy();
}

async function access(){
 const {w,wc,js,capture,until,click,key}=makeWindow('setup-preload.cjs',940,680);
 const defaults={...fromApp('settings/setup.cjs').load(path.join(out,'absent')),completed:true};
 ipcMain.handle('pacer-setup',(_,name)=>name==='init'?{...defaults,theme:'dark',page:'shortcuts',platform:'win32',
  providers:['Codex','Claude'],shortcuts:{peek:'Control+Alt+P',toggle:'F9'},agentInfo:{detected:[]},
  team:{enabled:false,server:'',member:'',hasToken:false}}:'connected');
 await w.loadFile(path.join(root,'setup.html'));
 await until('!!document.querySelector("#try-keys")','Keyboard settings unavailable');
 await js('document.fonts.ready.then(()=>true)');
 const fonts=await js(`[...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family)`);
 assert.ok(fonts.includes('DM'),'Bundled DM Sans must load');
 await click('#try-keys');await capture('idle');
 wc.debugger.attach('1.3');
 await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
 const media=features=>wc.debugger.sendCommand('Emulation.setEmulatedMedia',{features:Object.entries(features).map(([name,value])=>({name,value}))});
 async function inspect(name){
  const result=await js(`(()=>{
   const elements=[...document.querySelectorAll('button,input,select,summary')].filter(e=>e.getClientRects().length);
   const unlabeled=elements.filter(el=>!(el.getAttribute('aria-label')||el.innerText?.trim()||el.labels?.length||el.title)).length;
   const small=elements.filter(el=>!el.matches('input')&&(el.offsetWidth<24||el.offsetHeight<24)).map(el=>[el.id||el.className,el.offsetWidth,el.offsetHeight]);
   const over=[...document.querySelectorAll('header,button,label,section,footer,main,.provider-row,.key-row')].filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+2).map(el=>[el.id||el.className,el.scrollWidth-el.clientWidth]);
   const nav=[...document.querySelectorAll('nav button')].map(el=>el.getAttribute('aria-pressed'));
   return {controls:elements.length,unlabeled,small,over,selected:nav.filter(x=>x==='true').length}
  })()`);
  console.log(name,result);assert.equal(result.unlabeled,0);assert.deepEqual(result.small,[]);assert.equal(result.selected,1);assert.deepEqual(result.over,[]);
 }
 const stroke=async type=>js('window.dispatchEvent(new KeyboardEvent("'+type+'",{code:"KeyP",ctrlKey:true,altKey:true,key:"p",bubbles:true,cancelable:true}))');
 const state=()=>js(`(()=>{let el=document.querySelector('.pacer-art'),s=getComputedStyle(el);return {value:Number(s.opacity),duration:s.transitionDuration,state:document.querySelector('[data-try]').dataset.try}})()`);
 await inspect('new keys');
 await stroke('keydown');await pause(25);
 const mid=await state();
 await stroke('keyup');await pause(270);
 const reversed=await state();assert.equal(reversed.state,'idle');
 await stroke('keydown');await capture('held');
 const held=await state();assert.equal(held.state,'peek');assert.equal(held.value,1);
 await stroke('keyup');await capture('released');assert.equal((await state()).value,0);
 await media({'prefers-reduced-motion':'reduce'});
 await stroke('keydown');await pause(50);const reduced=await state();
 assert.equal(reduced.duration,'0s');assert.equal(reduced.state,'peek');assert.equal(reduced.value,1);
 await stroke('keyup');await pause(50);assert.equal((await state()).value,0);
 console.log('motion',mid,reversed,held,reduced);
 await key('Escape');
 await click('#usage-page');await inspect('providers');
 await js('document.querySelector("#Codex").focus()');
 await key('Tab');console.log('focus',await js('({active:document.activeElement.id,hasFocus:document.hasFocus(),focusVisible:document.activeElement.matches(\":focus-visible\"),outline:getComputedStyle(document.activeElement).outlineStyle})'));assert.ok(await js('document.activeElement!==document.body && getComputedStyle(document.activeElement).outlineStyle!=="none"'),'Keyboard focus ring missing');
 await media({'forced-colors':'active'});await capture('contrast');await inspect('forced colors');
 await media({});await click('#agents-page');await click('#agents-enabled');await inspect('agents');
 w.setContentSize(630,520);
 await js('document.documentElement.style.fontSize="17.5px"');
 await pause(160);await inspect('agents 125% text');
 await click('#shortcuts-page');await inspect('keys 125% text');
 await click('#usage-page');await inspect('usage 125% text');
 await click('#team-page');await inspect('team off 125% text');
 await click('#team-enabled');await inspect('team 125% text');
 wc.debugger.detach();w.destroy();ipcMain.removeHandler('pacer-setup');
 const dash=makeWindow('preload.cjs',1280,720);
 const ready=new Promise(resolve=>ipcMain.once('strip-ready',resolve));
 await dash.w.loadFile(path.join(root,'fullscreen.html'));await Promise.race([ready,pause(1400)]);
 console.log('Dashboard loaded');dash.wc.debugger.attach('1.3');
 await dash.wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
 const data=samples();
 const update=(theme='dark')=>dash.wc.send('strip-state',{dashboard:data,schedule,now,fullscreen:{theme},checks:{}});
 update();await dash.until('!!document.querySelector(".limit-orbit")','Dial missing');
 await dash.js('document.querySelector("[aria-label=\\"Codex details\\"]").focus()');
 console.log('Open provider via keyboard');await dash.key('Enter');await dash.until('!!document.querySelector("dialog[open]")','Keyboard should open details');
 assert.ok(await dash.js('!!document.activeElement.closest("dialog")'));
 await dash.key('Escape');await pause(80);
 assert.equal(await dash.js('document.activeElement.getAttribute("aria-label")'),'Codex details');
 await dash.js('document.querySelector(".graph svg").focus()');
 await dash.key('Right');await dash.until('!!document.querySelector(".inspector")','Chart should be keyboard-readable');
 await dash.key('Escape');await pause(80);
 assert.equal(await dash.js('!!document.querySelector(".inspector")'),false);
 for(const theme of ['dark','light']){
  update(theme);await pause(180);
  const contrast=await dash.js(`(()=>{
   function rgb(css){const c=document.createElement('canvas').getContext('2d');c.fillStyle=css;c.fillRect(0,0,1,1);return [...c.getImageData(0,0,1,1).data].slice(0,3)}
   function lum(color){const v=rgb(color).map(k=>k/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2]}
   const ratio=(x,y)=>(Math.max(lum(x),lum(y))+.05)/(Math.min(lum(x),lum(y))+.05);
   const vars=getComputedStyle(document.documentElement);
   const card=vars.getPropertyValue('--card').trim();
   const keys=['--blue','--purple','--orange','--mut','--text','--error'];
   return Object.fromEntries(keys.map(k=>[k,Number(ratio(vars.getPropertyValue(k).trim(),card).toFixed(2))]))
  })()`);
  console.log('contrast on card',theme,contrast);
  assert.ok(Object.values(contrast).every(v=>v>=4.5));
 }
 dash.wc.debugger.detach();dash.w.destroy();console.log('PASS focus restoration, chart inspection, type and interaction checks');
}

async function inline(){
 const {w,wc,js,until,click,capture,key}=makeWindow('preload.cjs');
 const setup=fromApp('settings/setup.cjs'),defaults=setup.defaults();
 const data=samples().slice(0,2),actions=[];
 let saves=0,paused=0,probes=0,fail=false;
 let saved=setup.validate({...defaults,schedule,providers:['Codex','Claude'],shortcuts:{peek:'F7',toggle:'F9'},
  agents:{enabled:true,allowed:['Codex','Claude'],clients:['codex','claude']}});
 const original=structuredClone(saved);
 const setupController=fromApp('setup-window.cjs')({
   dashboard:()=>w,hotkeys:{suspend(){paused++},available(){probes++;return true}},resumeKeys:()=>paused--,
   getSettings:()=>({...saved,theme:'dark',agentInfo:{connected:['codex','claude'],detected:['codex','claude']}}),
   apply(v){if(fail)throw Object.assign(Error(),{userMessage:'Cannot save test settings.'});saves++;saved=v},
   check:async(name,force)=>{actions.push([name,force]);return name==='Gemini'?'unavailable':'connected'}
 });
 const ready=new Promise(r=>ipcMain.once('strip-ready',r));
 await w.loadFile(path.join(root,'fullscreen.html'));await Promise.race([ready,pause(2000)]);
 const send=(theme='dark')=>wc.send('strip-state',{schedule,now,fullscreen:{theme,active:true},dashboard:data,checks:{}});
 send();await until('!!document.querySelector("#preview-onboarding")','Missing Preview onboarding on the dashboard');
 const text=s=>js('document.querySelector('+JSON.stringify(s)+')?.innerText');
 const exists=s=>js('!!document.querySelector('+JSON.stringify(s)+')');
 const shown=s=>until('document.querySelector('+JSON.stringify(s)+')?.getClientRects().length>0','Missing '+s);
 const focus=async selector=>js('document.querySelector('+JSON.stringify(selector)+').focus()');
 const refused=async method=>assert.ok(await js('window.pacerStrip.setup('+JSON.stringify(method)+',"Gemini").then(()=>false,()=>true)'),'Unexpected authorization for '+method);
 await refused('connect');
 await click('.chart-header .segments button:last-child');await click('.legend button');
 await click('#edit-budget');await shown('#guide-custom');
 assert.equal(await js('document.activeElement.id'),'guide-custom');
 await click('#guide-smooth');assert.equal(await exists('#start'),false);
 await click('#guide-workdays');assert.equal(await exists('#day-Sat'),false);
 assert.equal(await js('document.querySelectorAll(".pace-choices [aria-pressed]").length'),5);
 for(const preset of ['waking','workhours']){
  await click('#guide-'+preset);await shown('#change-hours');
  assert.equal(await exists('#start'),false);
  assert.equal(await js('document.querySelector(".pace-choices [aria-pressed=true]").id'),'guide-'+preset);
  assert.ok(await js('!!document.querySelector(".pace-example polyline")'),'Timed presets need the live preview');
 }
 await click('#guide-custom');await shown('#weekdays');
 assert.equal(await js('document.querySelector("#day-Sat").value'),'0.5');
 assert.ok(await js('document.querySelector("#usage-page").getAttribute("aria-pressed")==="true"'));
 await click('#cancel');await shown('#refresh-all');
 await focus('[aria-label="Local agents"]');await click('[aria-label="Local agents"]');
 await shown('#agents-enabled');assert.equal(BrowserWindow.getAllWindows().length,1);
 assert.equal(paused,1);assert.equal(await js('document.querySelector("#agents-enabled").checked'),true);
 assert.equal(await js('document.querySelector("#fullscreen-cards").getClientRects().length'),0);
 await capture('inline-agents');
 w.setContentSize(1920,1080);await pause(220);await capture('wide-agents');
 const roomy=await js(`(()=>{
  const rect=q=>document.querySelector(q).getBoundingClientRect();
  return {content:rect('#settings .agent-grid').width,sidebar:rect('.setup-bar nav').width,rows:rect('#agents-page').top-rect('#usage-page').top}
 })()`);
 assert.ok(roomy.content>1240&&roomy.sidebar>190&&roomy.sidebar<400&&roomy.rows>=44,'Wide settings need vertical navigation and room for the actual controls '+JSON.stringify(roomy));
 await click('#shortcuts-page');await capture('wide-keys');
 await click('#usage-page');await capture('wide-usage');
 await click('#agents-page');w.setContentSize(1366,768);await pause(120);
 await click('#agents-enabled');
 send();await pause(100);
 assert.equal(await js('document.querySelector("#agents-enabled").checked'),false);
 await key('Escape');await shown('#refresh-all');
 assert.equal(await js('document.activeElement.getAttribute("aria-label")'),'Local agents');
 assert.equal(saves,0);assert.equal(paused,0);
 const before=actions.length;
 for(const [width,height,theme] of [[1920,1080,'dark'],[1366,768,'dark'],[1120,720,'light'],[690,560,'light'],[420,760,'dark']]){
  w.setContentSize(width,height);send(theme);await pause(90);
  await click('#preview-onboarding');await shown('#settings[data-preview=true] #providers');
  assert.equal(paused,1);
  assert.match(await text('#settings'),/nothing is saved|won’t be saved/i);
  assert.equal(await js('document.getElementById("Codex").checked'),true);
  await pause(280);await capture('preview-'+width);
  await click('#Gemini-check');await until('document.getElementById("Gemini").checked','Preview connection did not work');
  for(const method of ['login','help','detect','connect','key-test','save','init'])await refused(method);
  for(const page of ['providers','pace','hours','week','peek','toggle','agents','alerts','review']){
   await shown('#settings[data-step='+page+'] h1');
   if(page==='pace')await click('#guide-custom');
   if(page==='week'){
    assert.equal(await js('document.getElementById("day-Sat").value'),'1');
    await click('#weekdays');await click('#customize-days');
   }
   if(page==='agents'){
    assert.equal(await js('document.querySelectorAll(".agent-options input:checked").length'),0);
    await click('#client-codex');
   }
   if(page==='peek'){
    assert.equal(await js('document.querySelectorAll(".record kbd").length'),0);
    await click('#record-peek');await key('F8');await pause(150);
    assert.equal(await text('#record-peek'),'F8');assert.equal(probes,0);
   }
   const fit=await js(`[...document.querySelectorAll('#settings,#settings header,#settings footer,#settings main,#settings button,#settings label,#settings section,.step-art,.step-content,.step-heading')].filter(e=>e.scrollWidth>e.clientWidth+3).map(e=>[e.id||e.className,e.clientWidth,e.scrollWidth])`);
   assert.deepEqual(fit,[],'Overflow at '+width+' '+page+' '+JSON.stringify(fit));
   if([1366,420].includes(width)&&['hours','week','peek','agents','review'].includes(page)){await pause(260);await capture('preview-'+width+'-'+page)}
   if(page!=='review')await click('#continue');
  }
  await click('#save');await shown('#refresh-all');
  assert.equal(paused,0);assert.equal(saves,0);assert.equal(actions.length,before);
  assert.deepEqual(saved,original);
  assert.match(await text('.chart-header'),/Daily usage/);
  assert.equal(await js('document.querySelectorAll(".legend button[aria-pressed=true]").length'),1);
 }
 w.setContentSize(1366,768);
 await click('#preview-onboarding');await shown('#settings');
 await click('#cancel');await shown('#refresh-all');assert.equal(paused,0);
 await click('[aria-label="Settings"]');await shown('#usage-page');
 await click('#shortcuts-page');
 await click('#record-toggle');await key('F10');await pause(120);assert.equal(probes,1);
 await click('#usage-page');await click('#even');fail=true;await click('#save');
 assert.match(await text('#notice'),/Cannot save/);assert.equal(paused,1);
 fail=false;await click('#save');await shown('#refresh-all');
 assert.equal(saves,1);assert.equal(paused,0);
 assert.equal(saved.shortcuts.toggle,'F10');
 assert.deepEqual(saved.schedule.weekdayWeights,Array(7).fill(1));
 await click('[aria-label="Settings"]');await shown('#usage-page');
 assert.equal(await js('document.getElementById("day-Sun").value'),'1');
 await click('#shortcuts-page');await click('#record-peek');await key('Escape');
 assert.equal(await exists('#settings'),true);
 await key('Escape');await shown('#refresh-all');
 assert.equal(paused,0);assert.equal(saves,1);
 setupController.open(w,'agents');await shown('#agents-enabled');
 assert.equal(BrowserWindow.getAllWindows().length,1);
 w.destroy();await pause(80);
 assert.equal(paused,0);ipcMain.removeHandler('pacer-setup');
 console.log('PASS inline settings, one window, preview isolation, release, focus return and unsaved changes');
}

async function duetLayout(){
 const at=Date.parse('2026-12-16T22:00:00Z'),{w,wc,js,until,capture,click}=makeWindow('preload.cjs');
 const sample=samples(at);
 sample[1].duet=fromApp('providers/duet-credit.cjs').observe({limitCents:50000,usedCents:2603,observedAt:new Date(at-1000).toISOString(),resetAt:new Date(at+4*86400000).toISOString()},at);
 const failures=[];
 try{
  await w.loadFile(path.join(root,'fullscreen.html'));
  await js('Date.now=()=>'+at+';true');
  for(const n of [2,3]){
   wc.send('strip-state',{now:at,dashboard:sample.slice(0,n),schedule,checks:{},fullscreen:{theme:'dark'}});
   await until('!!document.querySelector(".duet-status")','No automatic Duet reading');
   for(const [width,height] of [[1366,768],[1120,720],[910,512],[1536,864],[1920,1080],[680,700],[420,780]]){
    w.setContentSize(width,height);await pause(200);
    const result=await js(`(()=>{
     const block=document.querySelector('.duet-status'),area=block.getBoundingClientRect(),root=document.documentElement;
     return {width:root.scrollWidth-innerWidth,height:root.scrollHeight-innerHeight,amount:block.innerText.includes('473.97'),
      reset:!!block.querySelector('time[datetime]'),dates:document.querySelectorAll('[data-limit] time[datetime]').length,
      shown:area.height>0&&area.bottom<=innerHeight+1&&area.right<=innerWidth+1,
      clipped:[...document.querySelectorAll('#fullscreen-cards button,.duet-status')].some(e=>e.scrollWidth>e.clientWidth+2)};
    })()`);
    if([1366,420,910].includes(width))await capture('duet-'+width+'-'+n);
    if(result.width>1||result.height>1||!result.shown||!result.amount||result.clipped||!result.reset||result.dates!==(n===3?7:5))failures.push([n,width,height,result]);
   }
  }
  await click('[aria-label="Claude details"]');
  assert.match(await js('document.querySelector("dialog").innerText'),/Claude Duet.*Claude Desktop/s);
  assert.deepEqual(failures,[],'The automatic credit and every reset must fit. '+JSON.stringify(failures));
  console.log('PASS two and three providers with automatic Duet, seven independent reset dates and a separate credit clock');
 }finally{w.destroy()}
}

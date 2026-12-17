'use strict';
const {app,BrowserWindow,ipcMain}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const crypto=require('node:crypto');
const {fixture}=require('../fixtures/weighted-fixtures.cjs');
const {STRIP_DAILY_DIR:output,STRIP_DAILY_MODE:mode}=process.env;
const profile=app.commandLine.getSwitchValue('user-data-dir');
if(!output||!path.basename(profile).startsWith('strip-daily-profile-'))throw Error('Run via strip-daily-run.cjs for isolation');
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.setPath('crashDumps',profile);
app.setAppLogsPath(profile);
app.disableHardwareAcceleration();
const base=Date.parse('2026-10-16T22:00:00Z'),iso=t=>new Date(t).toISOString(),minute=60000;
const all=['Codex','Claude','Gemini'];
const groups=Array.from({length:7},(_,i)=>all.filter((_,n)=>(i+1)&(1<<n)));
const report={version:require('../../package.json').version,electron:process.versions.electron,platform:process.platform,
  scale:app.commandLine.getSwitchValue('force-device-scale-factor'),mode,files:{},cases:0,checks:0,failures:[],errors:[],captures:[]};
for(const file of ['index.html','strip/renderer.js','strip/compact.css','strip/popup-renderer.js','strip/popup.css','preload.cjs']){
  report.files[file]=crypto.createHash('sha256').update(fs.readFileSync(path.join(process.env.STRIP_APP,file))).digest('hex');
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function expect(ok,where,issue,actual){
  report.checks++;
  if(!ok)report.failures.push({where,issue,actual});
}
const fixtures=new Map();
function content(names=all){
  const dashboard=names.map(name=>{
    if(!fixtures.has(name))fixtures.set(name,fixture(name,'weighted',base));
    const provider=structuredClone(fixtures.get(name));
    provider.collection={state:'connected',sourceObservedAt:iso(base-minute),reason:''};
    provider.windows=provider.windows.filter(w=>name!=='Gemini'||w.slot!=='seven_day_fable');
    if(name==='Gemini')for(const w of provider.windows){
      w.limitId='gemini';w.key=JSON.stringify(['gemini',w.slot]);w.label='gemini '+w.slot;
    }
    for(const w of provider.windows)w.lastKnown=structuredClone(w);
    return provider;
  });
  const models=dashboard.map(p=>{
    const w=p.windows[0],b=w.budget,s=p.windows.find(w=>w.slot==='five_hour');
    const m={name:p.name,status:'ready',collection:p.collection,observedAt:w.observedAt,daily:b.today,usedToday:b.usedToday,
      dailyPeriodEnd:b.periodEnd,allocation:b.allocation,weeklyRemaining:w.remaining,resetAt:w.resetAt,wakePreferences:w.fixed.preferences,
      sessionRemaining:s?.remaining,sessionResetAt:s?.resetAt,manualResets:p.manualResets};
    return {...m,lastKnown:structuredClone(m)};
  });
  return {models,dashboard,alwaysOnTop:true,dashboardManual:true,checks:{}};
}
async function open(id){
  const w=new BrowserWindow({width:800,height:480,show:false,frame:false,thickFrame:true,resizable:true,skipTaskbar:true,
    webPreferences:{preload:path.join(process.env.STRIP_APP,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,
      backgroundThrottling:false,partition:'strip-daily-'+id}});
  const wc=w.webContents,actions=[];
  wc.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}));
  wc.on('console-message',e=>{if(e.level==='error')report.errors.push([id,e.message,e.lineNumber]);});
  wc.on('preload-error',(_,file,error)=>report.errors.push([id,file,error.message]));
  wc.on('render-process-gone',(_,detail)=>report.errors.push([id,detail.reason]));
  ipcMain.on('strip-action',(e,a)=>{if(e.sender===wc)actions.push(a);});
  const js=(fn,...args)=>wc.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')');
  await w.loadFile(path.join(process.env.STRIP_APP,'index.html'));
  expect(!w.isVisible()&&app.getPath('userData')===profile,id,'Hidden window and isolated userData');
  const density=await js(()=>devicePixelRatio);
  expect(Math.abs(density-Number(report.scale))<.01,id,'Requested device scale applied',density);
  wc.debugger.attach('1.3');
  const input=(cmd,args)=>wc.debugger.sendCommand(cmd,args);
  await input('Emulation.setFocusEmulationEnabled',{enabled:true});
  await js(now=>{window.testTime=now;Date.now=()=>window.testTime;window.received=0;window.pacerStrip.onState(()=>window.received++);},base);
  async function state(s,now=base){
    const received=await js(t=>{window.testTime=t;return window.received;},now);
    wc.send('strip-state',{orientation:'horizontal',detailsOpen:id==='details',expanded:id==='details',height:w.getContentSize()[1],...s});
    await js(async n=>{
      for(let i=0;i<100&&window.received===n;i++)await new Promise(r=>setTimeout(r,5));
      if(window.received!==n+1)throw Error('State did not arrive via preload');
    },received);
  }
  async function size(width,height){
    w.setContentSize(width,height);
    const measured=await js(async (width,height)=>{
      for(let i=0;i<200&&(Math.abs(innerWidth-width)>1||Math.abs(innerHeight-height)>1);i++)await new Promise(r=>setTimeout(r,10));
      return [innerWidth,innerHeight];
    },width,height);
    expect(Math.abs(measured[0]-width)<=1&&Math.abs(measured[1]-height)<=1,id+' '+width+'x'+height,'Actual content size',measured);
  }
  async function capture(name){
    await js(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))));
    const img=await wc.capturePage();
    expect(!img.isEmpty(),name,'Screenshot is empty');
    fs.writeFileSync(path.join(output,name+'.png'),img.toPNG());
    report.captures.push(name);
  }
  async function key(name,modifiers=0,repeat=false){
    const keys={' ':[32,'Space'],Escape:[27,'Escape'],Enter:[13,'Enter'],Tab:[9,'Tab'],d:[68,'KeyD'],F11:[122,'F11'],
      ArrowLeft:[37,'ArrowLeft'],ArrowRight:[39,'ArrowRight'],Home:[36,'Home'],End:[35,'End']};
    const [windowsVirtualKeyCode,code]=keys[name],data={key:name,code,modifiers,windowsVirtualKeyCode};
    await input('Input.dispatchKeyEvent',{...data,type:'rawKeyDown',autoRepeat:repeat});
    if(!modifiers&&[' ','Enter'].includes(name))await input('Input.dispatchKeyEvent',{...data,type:'char',text:name===' '?' ':'\r'});
    await input('Input.dispatchKeyEvent',{...data,type:'keyUp'});
  }
  async function point(selector){
    return js(async q=>{
      const el=document.querySelector(q);
      if(!el?.getClientRects().length)throw Error('Missing pointer target '+q);
      el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
      await new Promise(r=>requestAnimationFrame(()=>r()));
      const r=el.getBoundingClientRect();
      const x=Math.floor(r.x+r.width/2),y=Math.floor(r.y+r.height/2),hit=document.elementFromPoint(x,y);
      return {x,y,coveredBy:el.contains(hit)?null:hit?.parentElement.id||hit?.id||hit?.className||'outside viewport'};
    },selector);
  }
  async function click(selector,count=1){
    const {coveredBy,...position}=await point(selector);
    expect(!coveredBy,selector,'Pointer reaches this control',{...position,coveredBy});
    await input('Input.dispatchMouseEvent',{type:'mouseMoved',...position});
    for(let clickCount=1;clickCount<=count;clickCount++){
      const common={...position,button:'left',clickCount};
      await input('Input.dispatchMouseEvent',{type:'mousePressed',...common,buttons:1});
      await input('Input.dispatchMouseEvent',{type:'mouseReleased',...common,buttons:0});
    }
  }
  async function action(label,fn,expected){
    actions.length=0;
    await fn();
    await js(()=>true);
    const actual=actions.filter(a=>!['hover-enter','hover-leave','gesture-start','gesture-end','editing-start','editing-end','dashboard-keyboard'].includes(a));
    expect(actual.join()===expected.join(),label,'Expected IPC '+JSON.stringify(expected),actual);
  }
  return {w,wc,js,size,state,capture,actions,key,click,action,input,point};
}
function stripGeometry(){
  const visible=selector=>[...document.querySelectorAll(selector)].filter(e=>e.getClientRects().length);
  const issues=[],readings=document.querySelector('.readings'),horizontal=document.documentElement.dataset.orientation==='horizontal';
  const inside=(a,b)=>a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1;
  const overlap=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2;
  if(document.body.scrollWidth>innerWidth+1||document.body.scrollHeight>innerHeight+1)issues.push('window overflow');
  if(readings.scrollWidth>readings.clientWidth+1||horizontal&&readings.scrollHeight>readings.clientHeight+1)issues.push('readings overflow');
  if(readings.offsetHeight>readings.clientHeight)issues.push('horizontal scrollbar consumes '+(readings.offsetHeight-readings.clientHeight)+'px');
  for(const e of visible('.controls button')){
    const r=e.getBoundingClientRect();
    if(!inside(r,{left:0,top:0,right:innerWidth,bottom:innerHeight}))issues.push(e.id+' outside toolbar');
  }
  for(const p of visible('.pane')){
    const box=p.getBoundingClientRect();
    const fields=[...p.querySelectorAll('.brand-name span:not(.dot),.refresh-age,.balance .number,.balance .field-label,.week-value,.week .field-label')].filter(e=>e.getClientRects().length);
    const rects=[];
    for(const e of fields){
      const r=e.getBoundingClientRect(),k=p.id+' '+(e.className||e.innerText);
      if(!inside(r,box)||e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1)issues.push(k+' clipped/overflow '+[e.clientWidth,e.clientHeight]+' vs '+[e.scrollWidth,e.scrollHeight]);
      if(e.innerText&&e.getClientRects().length>1)issues.push(k+' wraps');
      for(const [other,prior] of rects)if(overlap(r,prior))issues.push(k+' overlaps '+other);
      rects.push([k,r]);
    }
  }
  return {issues,panes:visible('.pane').map(p=>p.id),buttons:visible('.controls button').map(b=>b.id),
    scroll:[readings.scrollWidth-readings.clientWidth,readings.scrollHeight-readings.clientHeight]};
}
async function layout(ui){
  const {size,state,capture,js}=ui;
  const sizes=[[560,40],[561,44],[615,48],[655,40],[656,40],[700,40],[701,40],[729,40],[730,48],[736,48],[740,40],[741,40],
    [800,48],[866,56],[879,40],[880,40],[881,44],[1200,80],[48,160],[48,210],[48,211],[54,280],[55,424],[56,424],[96,640]];
  for(const [width,height] of sizes){
    await size(width,height);
    const orientation=width<height?'vertical':'horizontal';
    for(const names of groups){
      report.cases++;
      const where=width+'x'+height+' '+names.join('+'),s=content(names);
      for(const m of s.models){
        m.daily=m.name==='Claude'?-12.75:100;m.weeklyRemaining=100;
      }
      await state({...s,orientation});
      const result=await js(stripGeometry);
      if(width===48&&height===160&&names.length===3){
        report.narrow=await js(()=>{
          const area=document.querySelector('.readings'),dims=[area.clientWidth,area.scrollWidth,area.offsetHeight,area.clientHeight];
          const nodes=[...area.querySelectorAll('*')].filter(e=>e.offsetWidth).map(e=>{
            const r=e.getBoundingClientRect();return [e.closest('.pane').id,e.className,r.left,r.right,r.width];
          }).filter(v=>v[2]<0||v[3]>area.clientWidth);
          return {dims,nodes};
        });
      }
      expect(!result.issues.length,where,'All labels and controls fit',result.issues);
      expect(result.panes.join()===names.join().toLowerCase(),where,'Only enabled providers appear',result.panes);
      expect(result.buttons.length===7&&result.buttons.includes('strip-refresh'),where,'All existing toolbar controls remain reachable',result.buttons);
      if(height===424)expect(result.scroll[1]<=1,where,'Default vertical readings fit',result.scroll);
      if(names.length===3&&[560,656,736,800,48,56].includes(width)||width===800&&names.join()==='Claude,Gemini')await capture(where.replace(' ','-'));
    }
  }
}
async function compactInput(ui){
  const {js,size,state,action,key,click,input,point,actions}=ui;
  await size(800,48);
  await state(content());
  const drag=await js(()=>['.grip','.provider-name','#strip-refresh','.pane-open'].map(q=>{
    const style=getComputedStyle(document.querySelector(q));
    return style.getPropertyValue('app-region')||style.getPropertyValue('-webkit-app-region');
  }));
  expect(drag.join()==='drag,drag,no-drag,no-drag','Drag regions','Grip and labels drag, actionable buttons remain clickable',drag);
  for(const [selector,command] of [['#open-dashboard','fullscreen'],['#pin','pin'],['#orientation','orientation'],['#phone','phone'],['#menu','menu'],['#close','hide']]){
    await action(selector+' click',()=>click(selector),[command]);
  }
  for(const name of all){
    const id='#'+name.toLowerCase(),check='#strip-refresh',expected='check-all';
    await state(content([name]));
    expect(await js(()=>document.querySelectorAll('.compact-check, [data-check-provider]').length===0),name,'One shared refresh action per strip');
    await action('Click '+name+' balance',()=>click(id+' .value'),['fullscreen']);
    await action('Click '+name+' check',()=>click(check),[expected]);
    await action('Double click '+name+' check',()=>click(check,2),[expected]);
    await js(q=>document.querySelector(q).focus(),check);
    await action(name+' check Enter',()=>key('Enter'),[expected]);
    await action(name+' check Space',()=>key(' '),[expected]);
    await js(q=>document.querySelector(q+' .pane-open,'+q+'[tabindex]').focus(),id);
    await action(name+' balance Enter',()=>key('Enter'),['fullscreen']);
    await action(name+' balance Space',()=>key(' '),['fullscreen']);
    report.cases++;
  }
  await state(content());
  await action('Open details',()=>key('d',2),['expand-dashboard']);
  await action('Open fullscreen',()=>key('F11'),['fullscreen']);
  await state({...content(),detailsOpen:true});
  await action('Close separate details from strip',()=>key('d',2),['collapse-dashboard']);
  await action('Escape separate details from strip',()=>key('Escape'),['collapse-dashboard']);
  await action('Hold Ctrl+D',()=>key('d',2,true),[]);
  await state({...content(),checks:{Codex:{state:'checking'}}});
  await action('Ignore duplicate refresh while busy',()=>click('#strip-refresh'),[]);
  await state(content());
  await action('All selected readers',()=>click('#strip-refresh'),['check-all']);
  await js(()=>document.querySelector('#claude .pane-open').focus());
  await state(content(['Gemini']));
  const focused=await js(()=>document.activeElement?.closest('.pane')?.id);
  expect(focused==='gemini','Remove focused provider','Focus moves to a visible provider',focused);
  await size(48,160);
  const vertical={...content(),orientation:'vertical'};
  vertical.models[1].daily=-12.75;
  await state(vertical);
  await js(()=>document.querySelector('.readings').scrollTop=0);
  const first=await js(()=>{
    const p=document.querySelector('.pane:not([hidden])').getBoundingClientRect(),area=document.querySelector('.readings'),a=area.getBoundingClientRect();
    return [p.height,a.height,area.offsetWidth-area.clientWidth,area.scrollHeight-area.clientHeight];
  });
  expect(first[0]<=first[1]+1,'48x160','One full reading fits above the toolbar',first);
  expect(first[2]>0&&first[3]>0,'48x160','Vertical overflow has a visible scroll affordance',first);
  await js(()=>document.querySelector('#close').focus());
  let capturedOverage=false;
  for(const target of ['codex','claude','gemini']){
    await key('Tab');
    const focused=await js(()=>{
      const p=document.activeElement.closest('.pane'),box=p?.getBoundingClientRect(),area=document.querySelector('.readings').getBoundingClientRect();
      return [p?.id,box?.top>=area.top-1&&box?.bottom<=area.bottom+1];
    });
    expect(focused[0]===target&&focused[1],'48x160 Tab through '+target,'The whole focused reading is on screen',focused);
    if(target==='claude'&&!capturedOverage){
      await ui.capture('keyboard-Claude-48x160');
      capturedOverage=true;
    }
  }
  for(const name of all){
    const q='#'+name.toLowerCase()+' .pane-open';
    await action('Scrolled '+name+' balance',()=>click(q),['fullscreen']);
    await action('Shared refresh remains reachable after scrolling to '+name,()=>click('#strip-refresh'),['check-all']);
  }
  const {x,y}=await point('#gemini .pane-open'),p={x,y};
  actions.length=0;
  await input('Input.dispatchMouseEvent',{type:'mousePressed',...p,button:'left',buttons:1,clickCount:1});
  await js(()=>document.body.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:1})));
  await js(()=>true);
  expect(actions.includes('gesture-start')&&actions.includes('gesture-end'),'Cancelled pointer','Gesture released on cancellation',[...actions]);
  await input('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',buttons:0,clickCount:1});
}
async function compactValues(ui){
  const {js,size,state,capture}=ui;
  const read=name=>js(name=>{
    const p=document.getElementById(name.toLowerCase()),text=q=>p.querySelector(q)?.textContent;
    return {status:p.dataset.status,historical:p.dataset.historical,age:text('.refresh-age'),title:p.querySelector('.refresh-age').title,
      day:text('.value'),label:text('.balance .field-label'),week:text('.week-value'),weekLabel:text('.week .field-label'),
      manual:text('.manual-reset-value'),aria:p.querySelector('.pane-open').getAttribute('aria-label')};
  },name);
  const s=content(),[codex,claude,gemini]=s.models;
  codex.manualResets={verified:true,source:'Fixture',remaining:2,status:'available',observedAt:iso(base),credits:[{expiresAt:(base+minute)/1000}]};
  Object.assign(claude,{daily:-12.75,allocation:0,usedToday:12.75});
  Object.assign(gemini,{daily:0.003,weeklyRemaining:76.123456});
  for(const m of s.models)m.lastKnown={...m,lastKnown:undefined};
  for(const [width,height,orientation] of [[560,40,'horizontal'],[48,160,'vertical'],[56,424,'vertical'],[800,48,'horizontal']]){
    report.cases++;
    const label=width+'x'+height;
    await size(width,height);
    await state({...s,orientation});
    const current=await read('Gemini'),negative=await read('Claude'),geometry=await js(stripGeometry);
    expect(current.day==='<0.01',label,'Nonzero room below display precision cannot read as zero',current.day);
    expect(current.week.endsWith('%')&&current.week.length<=6&&parseFloat(current.week)>=76&&parseFloat(current.week)<77,label,'Fractional percentages fit the strip',current.week);
    expect(!geometry.issues.length,label,'Fractional readings fit',geometry.issues);
    expect(negative.day==='12.75'&&/over/i.test(negative.label),label,'Daily overspend is labelled',negative);
    expect((await read('Codex')).manual==='2',label,'Current banked count available');
    await state({...s,orientation},base+14*minute);
    expect((await read('Claude')).historical==='false',label,'15-minute boundary stays current');
    await state({...s,orientation},base+14*minute+1);
    const old=await read('Claude');
    expect(old.historical==='true'&&/stale/i.test(old.age)&&/saved|last|was/i.test(old.label)&&/saved|last/i.test(old.weekLabel),label,'Saved reading is explicitly historical',old);
    expect(/over/i.test(old.label)||/[-−]/.test(old.day),label,'Historical overspend retains its sign',old);
    expect((await read('Codex')).manual==='?',label,'Expired banked credits never show a fresh count');
    if(width===560||width===56)await capture('stale-'+label);
    const rolled=structuredClone(s);
    rolled.models[0].dailyPeriodEnd=iso(base);
    rolled.models[1].resetAt=iso(base);
    rolled.models[2].weeklyRemaining=0.000002;
    await state({...rolled,orientation});
    const morning=await read('Codex'),ended=await read('Claude'),tiny=await read('Gemini');
    expect(morning.day==='-'&&morning.week==='64%'&&/baseline|budget period/i.test(morning.title),label,'Ended daily plan clears separately and explains why',morning);
    expect(ended.day==='-'&&ended.week==='-'&&/reset/i.test(ended.age)&&!ended.aria.includes('12.75'),label,'Ended weekly balance is cleared',ended);
    expect(/^<0\.0?1%$/.test(tiny.week),label,'Fractional weekly room does not read as zero',tiny.week);
    const offline=content();
    offline.models=all.map((name,i)=>({...require('../../build/app/usage/models.cjs').off(name,'offline','Waiting'),collection:{state:'offline',reason:'Meter unavailable',...(i===2?{actionRequired:'sign-in'}:{})}}));
    await state({...offline,orientation});
    const unavailable=await read('Gemini');
    expect(unavailable.day==='-'&&unavailable.week==='-'&&/sign/i.test(unavailable.age),label,'Sign-in needed is distinguishable from zero',unavailable);
    const live=content();
    live.checks={Claude:{state:'checking',message:'Checking usage'}};
    await state({...live,orientation});
    const back=await read('Claude'),busy=await js(stripGeometry);
    expect(back.week==='44%'&&/check/i.test(back.age)&&back.historical==='false',label,'Recovery after stale and missing states',back);
    expect(!busy.issues.length,label,'Checking state fits',busy.issues);
  }
  await size(800,48);
  const timed=content();
  timed.models[0].resetAt=iso(base+minute);
  timed.models[1].dailyPeriodEnd=iso(base+minute);
  await state(timed);
  await js(t=>window.testTime=t,base+minute);
  await delay(1300);
  expect((await read('Codex')).week==='-'&&(await read('Claude')).day==='-','Clock only','Resets refresh without a new IPC message');
}
function panelGeometry(){
  const list=q=>[...document.querySelectorAll(q)].filter(e=>e.getClientRects().length);
  const issues=[],area=document.querySelector('#dashboard-providers'),box=area.getBoundingClientRect();
  const name=e=>e.id||e.tagName+'.'+e.className;
  const inside=r=>r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1;
  for(const item of list('.dashboard-titlebar button,.provider-switch button')){
    const rect=item.getBoundingClientRect();
    if(!inside(rect))issues.push(name(item)+' outside window');
  }
  for(const e of list('.dashboard-root,.dashboard-titlebar,.dashboard-providers,.provider-panel,.provider-heading,.provider-body,.wake-summary,.allowance-summary,.plan-input,.explain-facts,table,.window-choice,.manual-reset-section,.provider-check,.reading-state')){
    if(e.scrollWidth>e.clientWidth+1)issues.push(name(e)+' horizontal clipping '+e.scrollWidth+'/'+e.clientWidth);
  }
  if(area.scrollWidth>area.clientWidth+1||box.height<100)issues.push('Unreadable viewport '+box.width+'x'+box.height);
  const panels=list('.provider-panel').map(e=>e.getBoundingClientRect());
  for(const [i,r] of panels.entries()){
    for(const other of panels.slice(i+1)){
      if(Math.min(r.right,other.right)-Math.max(r.left,other.left)>1&&Math.min(r.bottom,other.bottom)-Math.max(r.top,other.top)>1)
        issues.push('Provider panels overlap');
    }
  }
  if(innerWidth>=1200&&panels.some(r=>Math.abs(r.y-panels[0].y)>1))issues.push('Provider starts on another row');
  if(innerWidth>=1200&&panels.length===1&&panels[0].width<innerWidth*.6)issues.push('Single provider in a half-empty grid');
  return {issues,panels:list('.provider-panel').map(e=>e.dataset.provider),tabs:list('[data-provider-tab]').map(e=>e.dataset.providerTab),
    mounted:[...document.querySelectorAll('.provider-panel')].map(e=>e.dataset.provider),active:list('[aria-selected=true]').map(e=>e.dataset.providerTab),
    close:inside(document.getElementById('dash-back').getBoundingClientRect())};
}
async function panelLayout(ui){
  const {size,state,capture,js}=ui;
  for(const [width,height] of [[280,240],[320,480],[390,670],[500,540],[620,640],[621,360],[800,600],[1001,750],[1240,900]]){
    await size(width,height);
    for(const names of groups){
      const where=width+'x'+height+' '+names.join('+'),s=content(names);
      report.cases++;
      await state(s);
      const result=await js(panelGeometry);
      expect(!result.issues.length,where,'Details fit with reachable controls',result.issues);
      expect(result.mounted.join()===names.join(),where,'Details contain only enabled providers',result.mounted);
      expect(result.panels.join()===names.join()||result.panels.length===1&&result.tabs.join()===names.join()&&result.active.join()===result.panels.join(),where,'All providers visible or one tab away',result);
      expect(names.length>1||!result.tabs.length,where,'Single provider needs no switch',result.tabs);
      if(width>=1200)expect(result.panels.length===names.length,where,'Wide details expose every panel',result);
      if((width===280||width===390||width===1240)&&names.length===3||width===1240&&names.join()==='Gemini')
        await capture('details-'+where.replace(' ','-'));
    }
  }
  for(const width of [280,390,1240]){
    await size(width,560);
    const s=content();
    s.checks={Codex:{state:'error',message:'Check failed. Wait for the collector to reconnect before retrying.'}};
    s.dashboard[0].windows[0].fixed.preferences={};
    await state(s);
    await js(()=>{for(const e of document.querySelectorAll('.provider-panel details'))e.open=true;});
    const result=await js(panelGeometry);
    expect(!result.issues.length,'Expanded '+width,'Open controls, unavailable wake schedule and long messages fit',result.issues);
    report.cases++;
  }
}
async function panelInput(ui){
  const {size,state,js,key,action,click,capture}=ui;
  await size(390,670);
  await state(content(['Claude','Gemini']));
  const tabs=()=>js(()=>({focused:document.activeElement?.dataset.providerTab,
    active:document.querySelector('.provider-switch [aria-selected=true]')?.dataset.providerTab,
    visible:[...document.querySelectorAll('.provider-panel')].filter(e=>e.offsetWidth).map(e=>e.dataset.provider),
    stops:[...document.querySelectorAll('[data-provider-tab]')].filter(e=>e.tabIndex===0&&!e.hidden).map(e=>e.dataset.providerTab)}));
  await click('[data-provider-tab=Claude]');
  for(const [code,name] of [['ArrowRight','Gemini'],['ArrowRight','Claude'],['ArrowLeft','Gemini'],['Home','Claude'],['End','Gemini']]){
    await key(code);
    const r=await tabs();
    expect(r.active===name&&r.focused===name&&r.visible.join()===name&&r.stops.join()===name,code+' to '+name,'Keyboard selects a visible tab',r);
  }
  await click('[data-provider-tab=Gemini]');
  expect(await js(()=>!document.querySelector('#dashboard-providers [data-check-provider],.check-now')),'Single refresh','No check buttons in provider details');
  await action('Check all from Gemini tab',()=>click('#dash-refresh'),['check-all']);
  await action('Double click refresh from details',()=>click('#dash-refresh',2),['check-all']);
  await action('Escape popup',()=>key('Escape'),['collapse-dashboard']);
  await action('Ctrl+D popup',()=>key('d',2),['collapse-dashboard']);
  await state(content(['Claude','Codex']));
  const after=await tabs();
  expect(after.visible.length===1&&after.visible[0]!=='Gemini'&&after.active===after.visible[0],'Prune removed provider','Visible tab follows settings',after);
  await click('[data-provider-tab=Claude]');
  await js(()=>{
    const s=document.querySelector('#explain-Claude .plan-explore summary');
    s.parentElement.open=false;s.focus();s.click();
  });
  await state(content(['Claude','Codex']));
  const kept=await js(()=>document.activeElement===document.querySelector('#explain-Claude .plan-explore summary')&&document.querySelector('#explain-Claude .plan-explore').open);
  expect(kept,'Automatic update','Open disclosure keeps keyboard focus');
  await js(()=>{
    const input=document.querySelector('[data-plan-provider=Claude]');
    input.focus();input.value='9.2';input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  expect(await js(()=>document.activeElement.matches('[data-plan-provider=Claude]')),'Start edit','Planner input receives keyboard focus');
  const updated=content(['Claude','Codex']);
  updated.dashboard[0].observedAt=iso(base);
  updated.dashboard[0].collection.sourceObservedAt=iso(base);
  updated.dashboard[0].windows[0].observedAt=iso(base);
  updated.dashboard[0].windows[0].remaining=32;
  await state(updated);
  const editing=await js(()=>({value:document.activeElement.value,age:document.querySelector('#explain-Claude .reading-state').textContent,
    week:document.querySelector('#explain-Claude .wake-balance').innerText}));
  expect(editing.value==='9.2'&&/update ready/i.test(editing.age)&&/44%/.test(editing.week),'Edit during refresh','Displayed reading remains coherent until blur',editing);
  await js(()=>document.activeElement.blur());
  await delay(60);
  const applied=await js(()=>document.querySelector('#explain-Claude .wake-balance').innerText);
  expect(/32%/.test(applied),'Finish edit','Pending reading replaces prior values',applied);
  await js(()=>document.querySelector('[data-plan-provider=Claude]').focus());
  await state(content(['Gemini']));
  const pruned=await js(()=>({mounted:[...document.querySelectorAll('.provider-panel')].map(p=>p.dataset.provider),
    visible:[...document.querySelectorAll('.provider-panel')].filter(p=>p.offsetWidth).map(p=>p.dataset.provider)}));
  expect(pruned.mounted.join()==='Gemini'&&pruned.visible.join()==='Gemini','Provider removed while editing','Unavailable provider disappears immediately',pruned);
  await js(()=>document.activeElement.blur());
  await delay(30);
  await size(280,240);
  await state(content());
  await action('Smallest close',()=>click('#dash-back'),['collapse-dashboard']);
  await size(1240,900);
  await state(content());
  const metrics=await js(()=>[...document.querySelectorAll('.provider-panel')].map(p=>({
    name:p.dataset.provider,text:p.innerText.slice(0,360),
    banked:p.querySelector('[data-manual-reset-provider]')?.textContent,week:p.querySelector('.wake-balance')?.innerText
  })));
  for(const {name,text,banked,week} of metrics){
    expect(/used today/i.test(text)&&/6(\.00)?\b/.test(text)&&/left today/i.test(text),name,'Daily remaining and observed use visible together',text);
    expect(banked==='Not reported'&&week?.includes(name==='Codex'?'64%':'44%'),name,'Weekly balance and unavailable banked count',week);
    if(name!=='Codex')expect(/70%/.test(text)&&/5.?h|five-hour/i.test(text),name,'Five-hour balance and reset remain accessible',text);
    if(name==='Claude')expect(/fable/i.test(text)&&/100%/.test(text),name,'Separate Fable budget visible',text);
  }
  await state(content(),base+16*minute);
  const stale=await js(()=>({plans:document.querySelectorAll('[data-plan-provider]').length,historical:document.querySelectorAll('[data-historical=true]').length}));
  expect(!stale.plans&&stale.historical===3,'Stale popup','Saved values carry no scenario guidance',stale);
  await capture('details-stale');
  const boundary=content(['Claude']);
  boundary.dashboard[0].windows[0].resetAt=iso(base+minute);
  boundary.dashboard[0].windows[0].lastKnown.resetAt=iso(base+minute);
  await state(boundary);
  await js(t=>window.testTime=t,base+minute);
  await delay(1350);
  const ended=await js(()=>({plans:document.querySelectorAll('[data-plan-provider]').length,content:document.querySelector('.provider-panel').innerText.slice(0,720)}));
  expect(!ended.plans&&/ended|reset reached/i.test(ended.content),'Weekly reset','Popup clears current guidance on the clock',ended);
  await state(content(['Claude']));
  expect(await js(()=>!!document.querySelector('[data-plan-provider=Claude]')),'Fresh reading','Guidance returns after reset');
  report.cases+=10;
}
async function popupUpdates(ui){
  const {js,state,size,capture,point,input,action,actions,click}=ui;
  await size(390,670);
  await state({...content(),dashboardManual:false});
  await click('[data-provider-tab=Gemini]');
  await size(1240,900);
  await js(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(true))));
  const focusWide=await js(()=>[document.activeElement.closest('.provider-panel')?.dataset.provider,document.activeElement.id]);
  expect(focusWide[0]==='Gemini','Narrow to wide','Focus follows the active provider when tabs disappear',focusWide);
  await js(()=>document.querySelector('#explain-Claude summary').focus());
  await size(390,670);
  await js(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(true))));
  const focusNarrow=await js(()=>[document.activeElement.closest('.provider-panel')?.dataset.provider,
    document.querySelector('[data-provider-tab][aria-selected=true]')?.dataset.providerTab,document.activeElement.getClientRects().length]);
  expect(focusNarrow[0]==='Claude'&&focusNarrow[1]==='Claude'&&focusNarrow[2]>0,'Wide to narrow','Focus follows the provider whose panel had focus',focusNarrow);
  await js(()=>document.getElementById('dash-keep').focus());
  actions.length=0;
  await ui.key('Enter');
  await js(()=>true);
  expect(actions.filter(a=>['keep-dashboard-open','dashboard-keyboard'].includes(a)).join()==='keep-dashboard-open',
    'Keyboard Keep open','One gesture changes the keep-open setting once',[...actions]);
  await size(1240,900);
  await state(content());
  const hold=async(q,after)=>{
    const {x,y}=await point(q),common={x,y,button:'left',clickCount:1};
    await input('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
    await input('Input.dispatchMouseEvent',{...common,type:'mousePressed',buttons:1});
    await state(after);
    await input('Input.dispatchMouseEvent',{...common,type:'mouseReleased',buttons:0});
  };
  const changed=content();
  changed.dashboard[1].windows[0].remaining=23;
  await action('Refresh arriving between press and release',()=>hold('#dash-refresh',changed),['check-all']);
  await delay(100);
  expect(await js(()=>document.querySelector('#explain-Claude .wake-balance').innerText.includes('23%')),'Release','Pending reading appears after the click');
  const busy=content();
  busy.checks={Claude:{state:'checking',message:'Checking…'}};
  await action('Busy check while pressing',()=>hold('#dash-refresh',busy),[]);
  await state(content());
  await action('Removed provider while pressing',()=>hold('#dash-refresh',content(['Codex','Gemini'])),[]);
  await state(content());
  const edit=()=>js(()=>{
    const input=document.querySelector('[data-plan-provider=Claude]');
    input.closest('details').open=true;
    input.focus();input.value='11.5';input.dispatchEvent(new Event('input',{bubbles:true}));
    return document.activeElement===input;
  });
  expect(await edit(),'Open planner','Editable planner receives focus');
  const next=content();
  next.dashboard[1].windows[0].remaining=21;
  next.dashboard[0].windows[0].remaining=52;
  next.dashboard[2].windows[0].remaining=8;
  await state(next);
  const snapshot=await js(()=>[document.activeElement.value,...[...document.querySelectorAll('.wake-balance b')].map(e=>e.textContent)]);
  expect(snapshot.join()==='11.5,52%,44%,8%','One edit, three provider updates','Only the edited provider is deferred',snapshot);
  await js(t=>window.testTime=t,base+16*minute);
  await delay(1350);
  expect(await js(()=>document.querySelectorAll('[data-historical=true]').length===3&&!document.querySelector('[data-plan-provider]')),'Reading expires while editing','No live scenarios survive stale data');
  await state(content());
  expect(await edit(),'Reopen planner','Planner recovers');
  await state({...content(),detailsOpen:false});
  expect(await js(()=>!document.activeElement.matches('input,select')),'Hide details','Editor releases its hold when the independent popup hides');
  await state(changed);
  expect(await js(()=>document.querySelector('#explain-Claude .wake-balance').innerText.includes('23%')),'Reopen details','No hidden stale edit blocks a new reading');
  await js(()=>{
    const select=document.querySelector('[data-window-provider=Claude]');
    select.closest('details').open=true;
    select.focus();select.selectedIndex=1;select.dispatchEvent(new Event('change',{bubbles:true}));
  });
  const session=await js(()=>({focused:document.activeElement.dataset.windowProvider,
    text:document.querySelector('#explain-Claude .provider-scope').textContent,
    week:!!document.querySelector('#explain-Claude .wake-balance')}));
  expect(session.focused==='Claude'&&/five-hour/i.test(session.text)&&!session.week,'Switch quota window','Focus and active window agree',session);
  await js(()=>document.activeElement.blur());
  await state(content(['Codex']));
  const credits=content(['Codex']);
  credits.dashboard[0].manualResets={status:'available',verified:true,source:'Fixture',remaining:1,observedAt:iso(base),
    credits:[{title:'Test weekly reset',description:'<b>Exact supplied text</b>',expiresAt:(base+minute)/1000}]};
  await state(credits);
  await js(()=>{document.querySelector('.manual-reset-section').open=true;});
  const banked=await js(()=>document.querySelector('.manual-reset-section').innerText);
  expect(/1/.test(banked)&&/Test weekly reset/.test(banked)&&/Expires/.test(banked)&&banked.includes('<b>Exact supplied text</b>'),'Reported banked credits','Expiry and escaped description retained',banked);
  await js(t=>window.testTime=t,base+minute);
  await delay(1350);
  const expired=await js(()=>document.querySelector('.manual-reset-section').innerText);
  expect(/stale/i.test(expired)&&/expired/i.test(expired)&&!expired.includes('Test weekly reset'),'Banked reset expires','Expired banked count and details are cleared',expired);
  const failed=all.map(name=>require('../../build/app/usage/dashboard-model.cjs').build(name,null,base));
  for(const p of failed)p.collection={state:'offline',reason:'Test source disconnected'};
  await state({...content(),dashboard:failed});
  const unknown=await js(()=>[...document.querySelectorAll('.provider-panel')].map(p=>[p.dataset.provider,
    !!document.querySelector('#dash-refresh:not(:disabled)')&&!p.querySelector('.check-now'),!!p.querySelector('.allowance-summary,.wake-summary,[data-plan-provider]')]));
  expect(unknown.length===3&&unknown.every(([,check,numeric])=>check&&!numeric),'Offline from first launch','Check action available without invented values',unknown);
  await capture('details-offline');
  for(const name of all){
    await js(name=>{document.querySelector('#explain-'+name+' .source-detail').open=true;},name);
    await action(name+' source controls',()=>click('#explain-'+name+' [data-open-source]'),[name==='Gemini'?'settings':'open-'+name.toLowerCase()]);
  }
  await state(content());
  actions.length=0;
  for(let i=0;i<35;i++){
    const names=groups[i%groups.length];
    const next=content(names);
    await state(next,i%3===0?base+16*minute:base);
    const r=await js(panelGeometry);
    expect(r.mounted.join()===names.join()&&r.panels.join()===names.join()&&!r.issues.length,'Provider changes '+i,'Latest enabled set visible',r);
    report.cases++;
  }
  expect(!actions.some(a=>a.startsWith('check-')||a.startsWith('open-')),'Automatic update loop','No spontaneous checks or source opens',actions);
  report.cases+=12;
}
// A real provider adapter and Store, with a synthetic command response. No CLI is launched.
async function pipeline(strip,details){
  const store=new(require('../../build/app/providers/provider-readings.cjs').Store)({weekdayWeights:true,
    schedule:{timezone:'America/New_York',startHour:7,endHour:23,weekdayWeights:[1,1,.5,1,1,1,1]}});
  let now=base,last=base+minute,left=.76123456;
  const gemini=require('../../build/app/providers/gemini.cjs').create({now:()=>now,run:async()=>({
    status:'SUCCESS',command:{name:'usage',data:{groups:[{name:'Gemini Models',buckets:[
      {window:'weekly',remaining_fraction:left,reset_time:iso(last)},
      {window:'5h',remaining_fraction:.35,reset_time:iso(now+2*60*minute)}
    ]}]}}
  })});
  const update=async pair=>{
    report.cases++;
    const state={models:[pair.model],dashboard:[pair.dashboard],dashboardManual:true,detailsOpen:true,schedule:{timezone:'America/New_York',startHour:7,endHour:23}};
    await strip.state(state,now);
    await details.state(state,now);
    return {
      strip:await strip.js(()=>({text:document.querySelector('#gemini').innerText,week:document.querySelector('#gemini .week-value').textContent,
        status:document.querySelector('#gemini .refresh-age').textContent,historical:document.querySelector('#gemini').dataset.historical})),
      popup:await details.js(()=>({text:document.querySelector('#explain-Gemini').innerText.slice(0,1100),
        plan:!!document.querySelector('#explain-Gemini .allowance-summary'),
        settings:[...document.querySelectorAll('[data-open-source=gemini]')].some(b=>!b.closest('details:not([open])')&&!!b.getClientRects().length)}))
    };
  };
  await strip.size(560,40);await details.size(390,640);
  const signedOut={actionRequired:'sign-in',error:'Sign in to Google through Antigravity in Settings.'};
  const initial=await update(store.update('Gemini',signedOut,now));
  expect(initial.strip.week==='-'&&/sign in/i.test(initial.strip.status)&&initial.popup.settings&&!initial.popup.plan,
    'First launch without sign-in','Sign-in state offers a reachable Settings action and no balance',initial);
  if(initial.popup.settings)await details.action('Sign in action',()=>details.click('.model-warning [data-open-source=gemini]'),['settings']);
  const ready=await update(store.update('Gemini',await gemini.read(),now));
  expect(ready.strip.week==='76.1%'&&ready.popup.text.includes('76.12%')&&ready.popup.text.includes('35%')&&
    (ready.popup.text.match(/Resets [^\n]*EDT/g)||[]).length===2,
    'Synthetic command result','Fractional weekly and five-hour balances, configured time zone',ready);
  await details.capture('details-gemini-pipeline');
  now+=1000;
  const offline=await update(store.update('Gemini',signedOut,now));
  expect(offline.strip.historical==='true'&&/sign in/i.test(offline.strip.status)&&!offline.popup.plan&&offline.popup.settings,
    'Sign-in expires','Saved reading with visible recovery action',offline);
  await details.capture('details-sign-in');
  now=last;
  const boundary=await update(store.begin('Gemini',now));
  expect(boundary.strip.week==='-'&&/sign in/i.test(boundary.strip.status)&&!boundary.popup.plan&&boundary.popup.settings,
    'Sign-in required across weekly reset','Old balances clear without hiding the required sign-in',boundary);
  now+=1000;last=now+6*86400000;left=.87;
  const fresh=await update(store.update('Gemini',await gemini.read(true),now));
  expect(fresh.strip.historical==='false'&&fresh.strip.week==='87%'&&fresh.popup.plan&&!fresh.popup.settings&&!/sign.in required/i.test(fresh.popup.text),
    'Fresh reading after sign-in','New cycle arrives atomically in both views',fresh);
}
async function main(){
  const compact=['details','panels','updates'].includes(mode)?null:await open('compact');
  if(['all','compact','layout'].includes(mode))await layout(compact);
  if(['all','compact','input'].includes(mode))await compactInput(compact);
  if(['all','compact','values'].includes(mode))await compactValues(compact);
  if(['all','details','panels','updates','pipeline'].includes(mode)){
    const details=await open('details');
    if(!['updates','pipeline'].includes(mode))await panelLayout(details);
    if(['all','details'].includes(mode))await panelInput(details);
    if(['all','details','updates'].includes(mode))await popupUpdates(details);
    if(['all','pipeline'].includes(mode))await pipeline(compact,details);
  }
}
app.whenReady().then(main).catch(e=>report.errors.push(e.stack||String(e))).finally(()=>{
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({version:report.version,electron:report.electron,mode,scale:report.scale,cases:report.cases,checks:report.checks,
    failures:report.failures.length,errors:report.errors.slice(0,3),examples:report.failures.slice(0,5)},null,2));
  app.exit(report.errors.length?2:report.failures.length?1:0);
});

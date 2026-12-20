'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {app,BrowserWindow,Menu,ipcMain,screen,shell}=require('electron');
const {QA_APP:root,QA_OUT:out,QA_PHASE:phase,QA_DONE:done}=process.env,from=file=>require(path.join(root,file));
const data=path.join(root,'preview-data'),prefs=()=>JSON.parse(fs.readFileSync(path.join(data,'placement.json'),'utf8'));
// Keep painting while another window covers this one. Pacer itself keeps Chromium's default.
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
for(const name of ['disable-backgrounding-occluded-windows','disable-renderer-backgrounding'])app.commandLine.appendSwitch(name);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label,ms=8000){for(const end=Date.now()+ms;Date.now()<end;await pause(40))if(await check())return;throw Error('Timed out: '+label);}

// Made-up readings replace every provider reader before the app loads.
const {fixture}=require('../fixtures/weighted-fixtures.cjs'),iso=at=>new Date(at).toISOString(),start=Date.now();
function readings(now=start){
 const codex=fixture('Codex','weighted',now),claude=fixture('Claude','weighted',now),gemini=structuredClone(claude);
 gemini.name='Gemini';gemini.windows=gemini.windows.slice(0,2);gemini.windows[0].remaining=48;
 codex.windows.push(Object.assign(structuredClone(claude.windows[1]),{key:'codex-primary',limitId:'codex',slot:'secondary',startAt:iso(now-4*3600000),resetAt:iso(now+3600000)}));
 codex.manualResets={verified:true,source:'example',status:'available',observedAt:iso(now-1000),remaining:2,credits:[]};
 Object.assign(claude.windows[2],{remaining:18,used:82,resetAt:iso(now+36*3600000)});
 return [codex,claude,gemini];
}
const accounts=readings(),names=accounts.map(a=>a.name),M=from('usage/models.cjs');
const pair=name=>({model:{...M.off(name,'connecting','Example'),collection:{state:'connected',sourceObservedAt:iso(Date.now())}},dashboard:accounts.find(a=>a.name===name)});
from('providers/provider-readings.cjs').Store=class{begin(name){return pair(name)}update(name){return pair(name)}view(name){return pair(name)}};
Object.assign(from('providers/local-status.cjs'),{read:async()=>({}),refresh:async()=>null});
Object.assign(from('providers/gemini.cjs'),{binary:()=>null,login:async()=>false,create:()=>({read:async()=>({})})});
from('providers/duet-reader.cjs').create=()=>({view:()=>null,poll:async()=>{},dispose(){}});
shell.openExternal=async()=>{throw Error('Nothing may open during this check')};
const menus=[];Menu.prototype.popup=function(options){menus.push(this);options?.callback?.()};
if(phase!=='restart'){
 fs.mkdirSync(data,{recursive:true});
 fs.rmSync(path.join(data,'placement.json'),{force:true});
 from('settings/setup.cjs').save(path.join(data,'setup.json'),{...from('settings/setup.cjs').defaults(),providers:names});
}
const problems=[];
process.on('unhandledRejection',error=>problems.push(String(error?.stack||error)));
app.on('web-contents-created',(_e,wc)=>{
 wc.on('render-process-gone',(_event,detail)=>{if(detail.reason!=='clean-exit')problems.push('Page stopped: '+detail.reason)});
 wc.on('console-message',event=>{if(event.level==='error')problems.push(event.message)});
});
let dashboardEvent;const on=ipcMain.on.bind(ipcMain);
ipcMain.on=(channel,fn)=>on(channel,(event,...args)=>{if(channel==='strip-ready'&&event.senderFrame?.url.endsWith('/fullscreen.html'))dashboardEvent=event;return fn(event,...args)});

const pages=name=>BrowserWindow.getAllWindows().filter(w=>w.webContents.getURL().endsWith('/'+name));
const shown=()=>pages('fullscreen.html').find(w=>w.isVisible()||w.isMinimized()),strip=()=>pages('index.html').find(w=>w.getTitle()==='Pacer Preview')||pages('index.html')[0];
const js=source=>shown().webContents.executeJavaScript(source);
const click=async selector=>{await until(()=>js('!!document.querySelector('+JSON.stringify(selector)+')'),selector);await js('document.querySelector('+JSON.stringify(selector)+').click()')};
const press=keyCode=>{for(const type of ['keyDown','keyUp'])shown().webContents.sendInputEvent({type,keyCode})};
const windowed=async()=>{await until(()=>shown()&&!shown().isFullScreen()&&shown().getContentBounds().height<shown().getBounds().height&&pages('fullscreen.html').length===1&&prefs().fullscreen.mode==='window'&&prefs().fullscreen.active,'window mode');await until(()=>js('document.querySelector("#switch-view")?.innerText.trim()==="Fullscreen"||document.querySelector("#switch-view")?.getAttribute("aria-label")==="Switch to fullscreen"'),'window page');await pause(100)};
const full=()=>until(()=>shown()?.isFullScreen()&&pages('fullscreen.html').length===1&&prefs().fullscreen.active,'fullscreen');
const compact=()=>until(()=>!shown()&&strip().isVisible()&&!prefs().fullscreen.active,'compact strip');
const near=(a,b,by=2)=>['x','y','width','height'].every(key=>Math.abs(a[key]-b[key])<=by);
// Wait until Pacer has saved where the window is now.
const kept=(bounds=shown().getBounds(),maximized=false)=>until(()=>{const saved=prefs().fullscreen.window;return near(saved.bounds,bounds)&&saved.maximized===maximized},'saved place '+JSON.stringify(bounds));
const item=(menu,...labels)=>labels.reduce((items,label)=>{const found=items.find(i=>i.label===label);assert.ok(found,'Missing menu item '+label);return found.submenu?.items||found},menu.items);
const photo=async name=>fs.writeFileSync(path.join(out,name+'.png'),(await shown().webContents.capturePage()).toPNG());
const step=async(name,run)=>{await run();console.log('PASS '+name)};

async function modes(){
 await step('An existing profile still starts in fullscreen and saves no window settings',async()=>{
  await full();await until(()=>js('!!document.querySelector(".account")'),'dashboard');await pause(400);
  assert.equal(prefs().fullscreen.mode,undefined);assert.equal(prefs().fullscreen.window,undefined);
  assert.equal(await js('document.querySelector("#switch-view").innerText.trim()'),'Window');await photo('fullscreen');
 });
 await step('The dashboard control opens an ordinary window and hides the strip',async()=>{
  await click('#switch-view');await windowed();const w=shown();
  assert.ok(w.isResizable()&&w.isMovable()&&w.isMinimizable()&&w.isMaximizable()&&w.isClosable());
  assert.equal(w.isAlwaysOnTop(),false);assert.equal(strip().isVisible(),false);
  await until(()=>js('document.querySelector("#switch-view")?.innerText.trim()==="Fullscreen"'),'window label');
 });
 await step('Maximize, restore, minimize and resize behave and are saved',async()=>{
  const w=shown(),before=w.getBounds();w.maximize();await until(()=>w.isMaximized(),'maximized');await kept(before,true);
  w.unmaximize();await until(()=>!w.isMaximized(),'restored');await kept(before);assert.ok(near(w.getBounds(),before));
  // Minimizing straight after a resize must not lose the new size.
  const next={...before,width:before.width-60,height:before.height-40};w.setBounds(next);w.minimize();await until(()=>w.isMinimized(),'minimized');await kept(next);
  app.emit('second-instance',{},[]);await until(()=>!w.isMinimized()&&w.isVisible(),'opening Pacer again restores it');
  w.setSize(100,100);const [width,height]=w.getSize(),min=from('desktop/fullscreen-placement.cjs').MINIMUM;
  assert.ok(Math.abs(width-min.width)<=2&&Math.abs(height-min.height)<=2,'Minimum size '+width+'x'+height);await kept();
 });
 await step('Minimizing while settings are open keeps them usable',async()=>{
  await click('[aria-label="Settings"]');await until(()=>js('!!document.querySelector("#usage-page")'),'settings');
  const w=shown();w.minimize();await until(()=>w.isMinimized(),'minimized');w.restore();await until(()=>!w.isMinimized()&&w.isVisible(),'restored');
  assert.equal(await js('!!document.querySelector("#usage-page")'),true);
  assert.equal(await js('window.pacerStrip.setup("key-test","F8").then(()=>true,()=>false)'),true,'The settings session must survive');
  press('Escape');await until(()=>js('!document.querySelector("#usage-page")'),'settings closed');assert.ok(shown());
 });
 await step('F11 and the control switch to fullscreen and back',async()=>{
  const place=prefs().fullscreen.window.bounds;press('F11');await full();await photo('fullscreen-from-window');
  await click('#switch-view');await windowed();assert.ok(near(shown().getBounds(),place));
 });
 await step('Closing the window returns to the strip and keeps Pacer running',async()=>{
  shown().close();await compact();assert.equal(prefs().fullscreen.mode,'window');
 });
 await step('The strip opens the last view, and its menu offers both',async()=>{
  await until(()=>strip().webContents.executeJavaScript('document.getElementById("open-dashboard").title==="Open dashboard window"'),'strip label');
  await strip().webContents.executeJavaScript('document.getElementById("open-dashboard").click()');await windowed();
  press('Escape');await compact();
  await strip().webContents.executeJavaScript('document.getElementById("menu").click()');await until(()=>menus.length,'strip menu');
  const menu=menus.pop();item(menu,'View','Window').click();await windowed();shown().close();await compact();
  item(menu,'View','Fullscreen').click();await full();
  item(await popup(),'Switch to window').click();await windowed();
  assert.ok(item(await popup(),'Switch to fullscreen')&&item(await popup(),'Close window')&&item(await popup(),'Move window to display'));
 });
 await step('Pacer quits straight after a resize, before its timed save',async()=>{
  const {x,y}=screen.getPrimaryDisplay().workArea;shown().setBounds({x:x+40,y:y+30,width:700,height:500});
  assert.notEqual(prefs().fullscreen.window.bounds.width,700);
 });
}
async function popup(){
 // "Strip options" in the tray opens this menu. The page itself has no menu button.
 await until(()=>dashboardEvent?.sender===shown()?.webContents,'dashboard page ready');menus.length=0;ipcMain.emit('strip-action',dashboardEvent,'menu');await until(()=>menus.length,'dashboard menu');return menus.pop();
}
async function restart(){
 await step('A restart reopens the window where it was',async()=>{
  await windowed();const {x,y}=screen.getPrimaryDisplay().workArea;
  assert.ok(near(shown().getBounds(),{x:x+40,y:y+30,width:700,height:500}),JSON.stringify(shown().getBounds()));
  assert.equal(strip().isVisible(),false);
 });
}

// Real clicks while the next view is still loading. Each case starts in fullscreen with a known saved place.
async function switching(){
 const {x,y}=screen.getPrimaryDisplay().workArea,place={x:x+60,y:y+50,width:760,height:560};
 const send=action=>shown().webContents.executeJavaScript('window.pacerStrip.action('+JSON.stringify(action)+')');
 const clickSwitch=async()=>{
  const at=await js('(()=>{const r=document.querySelector("#switch-view").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()'),wc=shown().webContents;
  return ()=>{if(wc.isDestroyed())return false;for(const type of ['mouseDown','mouseUp'])wc.sendInputEvent({type,button:'left',clickCount:1,...at});return true};
 };
 const start=async maximized=>{
  if(!shown()||shown().isFullScreen()){await send('window');await windowed()}
  const w=shown();if(w.isMaximized()){w.unmaximize();await until(()=>!w.isMaximized(),'restored')}
  w.setBounds(place);await kept(place);if(maximized){w.maximize();await kept(place,true)}
  await send('fullscreen');await full();await until(()=>js('document.querySelector("#switch-view")?.innerText.trim()==="Window"'),'fullscreen page');
 };
 const check=async maximized=>{await kept(place,maximized);assert.equal(shown().isMaximized(),maximized);assert.ok(near(shown().getNormalBounds(),place),JSON.stringify(shown().getNormalBounds()))};
 await full();
 for(const maximized of [false,true]){
  const kind=maximized?'maximized':'ordinary';
  await step('Two clicks on Window keep the '+kind+' place',async()=>{
   const mid=[];
   for(const delay of [0,40,80,150,250,400]){
    await start(maximized);const press=await clickSwitch();press();await pause(delay);if(press())mid.push(delay);
    await windowed();await check(maximized);
   }
   assert.ok(mid.includes(0));console.log('  second click reached the old view at '+mid.join(', ')+' ms');
  });
  await step('Leaving while the window loads keeps the '+kind+' place for the next open',async()=>{
   for(const delay of [0,40,80,150]){
    await start(maximized);const press=await clickSwitch();press();await pause(delay);await send('exit-fullscreen');await compact();
    const saved=prefs().fullscreen.window;assert.ok(near(saved.bounds,place)&&saved.maximized===maximized,JSON.stringify(saved));
    await strip().webContents.executeJavaScript('window.pacerStrip.action("window")');await windowed();await check(maximized);
   }
  });
  await step('Fullscreen chosen while the window loads keeps the '+kind+' place',async()=>{
   for(const delay of [0,40,80,150]){
    await start(maximized);const press=await clickSwitch();press();await pause(delay);await send('fullscreen');await full();
    await until(()=>js('document.querySelector("#switch-view")?.innerText.trim()==="Window"'),'fullscreen page');
    const saved=prefs().fullscreen.window;assert.ok(near(saved.bounds,place)&&saved.maximized===maximized,JSON.stringify(saved));
    await send('window');await windowed();await check(maximized);
   }
  });
 }
 assert.equal(fs.existsSync(path.join(data,'fullscreen-error.txt')),false);
}

const audit=`(()=>{
 const box=r=>({l:r.left,t:r.top+scrollY,r:r.right,b:r.bottom+scrollY}),texts=[],walk=document.createTreeWalker(document.querySelector('.shell'),NodeFilter.SHOW_TEXT);
 for(let n;n=walk.nextNode();){
  if(!n.data.trim()||!n.parentElement.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
  if(getComputedStyle(n.parentElement).fontSize==='0px')continue;
  const range=document.createRange();range.selectNodeContents(n);
  for(const r of range.getClientRects())if(r.width>1&&r.height>1)texts.push({s:n.data.trim().slice(0,30),size:parseFloat(getComputedStyle(n.parentElement).fontSize),p:n.parentElement,...box(r)});
 }
 const overlap=[];
 texts.forEach((a,i)=>{for(const b of texts.slice(i+1))if(a.p!==b.p&&Math.min(a.r,b.r)-Math.max(a.l,b.l)>2&&Math.min(a.b,b.b)-Math.max(a.t,b.t)>4)overlap.push(a.s+' / '+b.s)});
 const controls=[...document.querySelectorAll('.shell button')].filter(e=>e.checkVisibility()).map(e=>({name:e.getAttribute('aria-label')||e.innerText.trim(),...box(e.getBoundingClientRect()),clip:e.scrollWidth>e.clientWidth+2}));
 const end=document.documentElement.scrollHeight;
 return {wide:document.documentElement.scrollWidth-innerWidth,width:innerWidth,height:innerHeight,tall:end-innerHeight,
  outside:[...texts.map(t=>({name:t.s,...t})),...controls].filter(t=>t.l<-1||t.r>innerWidth+1||t.t<0||t.b>end+1).map(t=>t.name),
  clipped:controls.filter(c=>c.clip).map(c=>c.name),small:controls.filter(c=>c.r-c.l<24||c.b-c.t<20).map(c=>c.name),overlap,
  graph:document.querySelector('.graph').getBoundingClientRect().height,least:Math.min(...texts.map(t=>t.size)),cards:document.querySelectorAll('.account').length};
})()`;
async function layout(){
 await full();await click('#switch-view');await windowed();
 const w=shown(),wc=w.webContents,send=wc.send.bind(wc),min=from('desktop/fullscreen-placement.cjs').MINIMUM;
 let mix=accounts;wc.send=(channel,state)=>send(channel,channel==='strip-state'?{...state,dashboard:mix}:state);
 const {x,y}=screen.getPrimaryDisplay().workArea,issues=[];
 const sizes=[[min.width,min.height],[560,600],[640,480],[760,560],[900,600],[1024,700],[1280,720],'maximized'];
 for(const size of sizes)for(const theme of ['dark','light'])for(const count of [1,2,3]){
  const label=(size==='maximized'?size:size.join('x'))+' '+theme+' '+count;
  if(size==='maximized')w.maximize();else{w.unmaximize();w.setBounds({x,y,width:size[0],height:size[1]})}
  if(await js('document.documentElement.dataset.theme')!==theme)await click('[aria-label="'+(theme==='dark'?'Dark':'Light')+' mode"]');
  // One provider means Claude, which reports the most limits.
  mix=count===1?[accounts[1]]:accounts.slice(0,count);strip().emit('resized');
  await until(()=>js('document.documentElement.dataset.theme==='+JSON.stringify(theme)+'&&document.querySelectorAll(".account").length==='+count),label);
  // Measure once the layout has painted and stopped changing.
  let report,last;await until(async()=>{await js('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(1))))');last=report;report=await js(audit);return last&&JSON.stringify(last)===JSON.stringify(report)},label+' to settle');
  if(report.wide>0||report.outside.length||report.clipped.length||report.small.length||report.overlap.length||report.graph<130||report.least<9)issues.push([label,report]);
  console.log(label.padEnd(22),report.width+'x'+report.height,'scroll '+Math.max(0,report.tall),'graph '+Math.round(report.graph),'type '+report.least);
  if(count===3||size[0]===min.width||size[0]===900)await photo(label.replaceAll(' ','-'));
 }
 for(const [label,report] of issues)console.error('ISSUE',label,JSON.stringify(report));
 assert.equal(issues.length,0,issues.length+' window layouts need work');
 console.log('PASS '+sizes.length*6+' window layouts');
}
let failed=true;
from('main.cjs');
app.whenReady().then(async()=>{
 try{
  await until(()=>pages('fullscreen.html').length&&strip(),'Pacer started',20000);
  await ({modes,restart,switching,layout})[phase]();assert.deepEqual(problems,[]);failed=false;
 }catch(error){console.error(error);if(shown())await photo('failure-'+phase).catch(()=>{});console.error(problems.join('\n'))}
 if(!failed)app.once('will-quit',()=>fs.writeFileSync(done,'passed'));
 else app.once('will-quit',()=>{process.exitCode=1});
 app.quit();
});

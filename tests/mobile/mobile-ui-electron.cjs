'use strict';
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const mode=process.env.MOBILE_TEST_MODE,root=process.env.MOBILE_TEST_ROOT,out=process.env.MOBILE_TEST_OUTPUT;
const fromApp=file=>require(path.join(root,file));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const fixtureNet={name:'Lab',address:'127.0.0.1',netmask:'255.0.0.0'};
const errors=[];
function surface(width=390,height=844,manager=false){
 const win=new BrowserWindow({width,height,frame:false,show:false,useContentSize:true,
  webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,
   ...(manager?{preload:path.join(root,'preload.cjs')}:{})}});
 const wc=win.webContents;
 wc.on('console-message',event=>{if(event.level==='error'&&!/Failed to load resource/.test(event.message))errors.push(event.message.slice(0,130))});
 const js=source=>wc.executeJavaScript(source);
 const show=async()=>{await js('Object.defineProperty(document,"hidden",{configurable:true,get:()=>false});document.dispatchEvent(new Event("visibilitychange"));true')};
 const ready=async(source,label,ms=5200)=>{const until=Date.now()+ms;while(Date.now()<until){if(await js(source))return;await wait(60)}throw Error(label+' '+errors.join(' '))};
 const click=async selector=>{await js('document.querySelector('+JSON.stringify(selector)+').click()');await wait(110)};
 const capture=async name=>{
  const [w,h]=win.getContentSize();
  win.setContentSize(w+1,h);await wait(75);win.setContentSize(w,h);
  await js('document.fonts.ready.then(()=>true)');await wait(275);
  const img=await wc.capturePage(undefined,{stayHidden:true,stayAwake:true});
  fs.writeFileSync(path.join(out,name+'.png'),img.toPNG());
 };
 return {win,wc,js,show,ready,click,capture};
}
function sample(){
 const now=Date.now(),iso=t=>new Date(t).toISOString();
 const make=require('../fixtures/weighted-fixtures.cjs').fixture;
 const codex=make('Codex','weighted',now);
 const claude=make('Claude','weighted',now);
 const gemini=structuredClone(claude);gemini.name='Gemini';gemini.windows=gemini.windows.slice(0,2);

 const session=structuredClone(claude.windows[1]);
 Object.assign(session,{key:'codex-primary',limitId:'codex',slot:'secondary',startAt:iso(now-4*3600000),resetAt:iso(now+3600000)});
 codex.windows.push(session);
 codex.manualResets={verified:true,source:'test receipt',status:'available',observedAt:iso(now-1000),remaining:2,
 credits:[{title:'Codex usage reset',expiresAt:Math.floor(now/1000)+3000,description:'Weekly and 5-hour limits'}]};
 Object.assign(claude.windows[2],{remaining:18,used:82,resetAt:iso(now+36*3600000)});
 gemini.windows[1].resetAt=iso(now+10800000);
 gemini.windows[0].remaining=48;

 claude.windows[1].remaining=38;claude.windows[1].used=62;
 return [codex,claude,gemini];
}
async function display(){
 const original=sample();let data=original.slice(0,2);
 const share=fromApp('mobile/mobile-share.cjs').create({dashboard:()=>data,getNetworks:()=>[fixtureNet],heartbeat:600});
 const s=await share.start(fixtureNet.address,{pair:true});
 const page=surface(),{win,wc,js,click,ready,capture,show}=page;
 try{
  await win.loadURL(s.url);await show();
  await ready('location.hash==="" && !!document.querySelector("[data-provider=Claude]")','Phone pairing did not load the selected providers');
  await capture('phone');
  if(mode==='baseline')return;
  assert.equal(await js('document.querySelectorAll("[data-limit]").length'),5,'The phone must show all five independent limits.');
  assert.equal(await js('document.querySelector("[data-limit=fable]").dataset.left'),'18','The phone must show the verified Fable percentage.');
  assert.equal(await js('document.querySelector("[data-provider=Claude] [data-limit=session]").dataset.left'),'38');
  assert.ok(await js('document.querySelector(".chart-box").getBoundingClientRect().top < document.getElementById("providers").getBoundingClientRect().top'),'Weekly pace must be above the first provider on phones');
  assert.equal(await js('document.querySelectorAll("[data-limit] time[datetime]").length'),5);
  assert.equal(await js('document.querySelectorAll("#upcoming,.phone-ledger").length'),0,'A second schedule would separate each reset from its limit.');
  assert.equal(await js('document.querySelectorAll("[data-limit] time[datetime]").length'),5);
  assert.ok(await js('Array.from(document.querySelectorAll("[data-limit]")).every(el=>el.querySelector("time")?.innerText&&el.querySelector(".limit-time")?.innerText)'));
  await click('[data-limit=week] time');assert.match(await js('document.querySelector("dialog").innerText'),/Resets in/);
  await click('dialog button[aria-label=Close]');
  assert.equal(share.state().devices.length,1);
  data=[original[0],require('../fixtures/reset-fixtures.cjs').refilledClaude(Date.now())];
  share.notify();
  await ready('document.querySelector(".chart-caption").innerText.includes("guide restarts at the refill")','Missing revised weekly guide on phone');
  await click('[data-provider=Claude] [data-limit=week]');
  assert.match(await js('document.querySelector("dialog").innerText'),/69% left.*Refill first seen .* with 70% left/s);
  await capture('refill');
  await click('dialog button[aria-label=Close]');
  data=original.slice(0,2);share.notify();
  await ready('document.querySelector("[data-limit=fable]")?.dataset.left==="18"','Original readings did not return');
  await click('.view-buttons button:nth-child(2)');await capture('dials');
  assert.equal(await js('document.querySelectorAll(".limit-orbit").length'),2);
  await click('#next-account');
  assert.equal(await js('document.querySelectorAll(".limit-orbit").length'),3);
  assert.equal(await js('document.querySelectorAll(".limit-figure time[datetime]").length'),3);
  await capture('dials-claude');
  assert.equal(await js('document.querySelector("[data-limit=fable]").dataset.left'),'18');
  await js(`(()=>{const p=document.querySelector(".pager");
    p.dispatchEvent(new PointerEvent("pointerdown",{pointerId:3,bubbles:true,clientX:21,clientY:20}));
    p.dispatchEvent(new PointerEvent("pointerup",{pointerId:3,bubbles:true,clientX:282,clientY:25}));
   })()`);await wait(200);
  assert.ok(await js('!!document.querySelector("[data-provider=Codex]")'),'Swipe to prior provider');
  assert.ok(await js('document.documentElement.scrollHeight<=innerHeight+1'));
  await win.loadURL(s.origin);await show();
  await ready('!!document.querySelector("[data-view=Pages] .pager")','After reload the paired browser must remember Pages.');
  assert.equal(share.state().devices.length,1);
  await click('.view-buttons button:first-child');
  data=original;share.notify();await ready('document.querySelectorAll("[data-limit]").length===7','Seven clocks did not load.');
  const crowd=[];
  for(const [width,height,top=0,side=0,bottom=0] of [[320,568],[375,667],[390,844],[430,932],[844,390],[768,1024],[1024,768],[1194,834],
   [390,844,47,0,34],[375,812,44,0,34],[393,852,59,0,34],[844,390,0,47,21],[812,375,0,44,21],[667,375],[568,320],[375,550],[360,640],[390,660]]){
   win.setContentSize(width,height);
   await js(`(()=>{const s=document.getElementById('companion').style;s.paddingTop='${top?top+'px':''}';s.paddingInline='${side?side+'px':''}';s.paddingBottom='${bottom?bottom+'px':''}'})()`);await wait(140);
   await capture('limits-'+width+(top||side||bottom?'-inset':height===550||height===660?'-short':''));
   const issues=await js(`[...document.querySelectorAll('button, h1, h2, .phone-account, .chart-box, .mobile-grid')].filter(e=>e.getClientRects().length&&(e.scrollWidth>e.clientWidth+2||e.tagName==='BUTTON'&&e.clientHeight<(e.matches('.usage-meter,.legend button')?22:34))).map(e=>[e.className,e.scrollWidth,e.clientWidth,e.clientHeight])`);
   if(issues.length)crowd.push([width,height,issues]);
   assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'),true,'Page overflow '+width);
   const fit=await js(`({height:innerHeight,scroll:document.documentElement.scrollHeight,rows:document.querySelectorAll('[data-limit] time[datetime]').length,providers:document.querySelectorAll('[data-provider]').length,last:document.querySelector('[data-provider=Gemini]').getBoundingClientRect().bottom})`);
   console.log(width,fit);
   const details=await js(`({
    fable:document.querySelector('[data-limit=fable] .limit-title').innerText.replace(/\\s+/g,' '),
    fableRule:document.querySelector('.fable-rule').getBoundingClientRect().height>0,
    resets:[...document.querySelectorAll('[data-limit]')].every(el=>el.querySelector('time')?.getBoundingClientRect().height>0&&el.querySelector('.limit-time')?.getBoundingClientRect().height>0),
    overlaps:[...document.querySelectorAll('.usage-meter')].filter(row=>[...row.children].some((item,j,children)=>j&&children[j-1].getBoundingClientRect().right>item.getBoundingClientRect().left+1||item.scrollWidth>item.clientWidth+1)).map(row=>row.innerText)
   })`);
   if(details.fable!=='Fable weekly'||!details.fableRule||!details.resets||details.overlaps.length)crowd.push([width,height,details]);
   if(fit.scroll>fit.height+1||fit.last>fit.height-bottom+1||fit.rows!==7||fit.providers!==3)crowd.push([width,height,fit]);
  }
  assert.equal(crowd.length,0,'Fit all reset information, including around the camera and home indicator. '+JSON.stringify(crowd));
  win.setContentSize(320,568);await wait(200);
  await click('.legend button[data-brand=Claude]');
  assert.equal(await js('document.querySelectorAll(".graph [data-source]").length'),1);
  assert.ok(await js('document.documentElement.scrollHeight<=innerHeight+1'),'Selecting a provider must not wrap the legend');
  await click('.chart-header .segments button:last-child');
  await ready('!!document.querySelector(".graph [data-day]")','The phone must show the same daily chart as the desktop.');
  assert.ok(await js('document.documentElement.scrollHeight<=innerHeight+1'),'The Days chart must fit on a small phone.');
  await click('.legend button[data-brand=Claude]');await click('.chart-header .segments button:first-child');
  win.setContentSize(390,844);await wait(200);
  await js('document.querySelector("[data-limit=fable]").focus()');
  await click('[data-limit=fable]');await capture('fable');
  assert.ok(await js('document.querySelector("dialog").innerText.includes("18% left")'));
  await click('dialog button[aria-label=Close]');
  assert.equal(await js('document.activeElement.dataset.limit'),'fable');
  await click('#connection-menu');await capture('options');
  await click('dialog [aria-label=Theme] button:nth-child(2)');
  await click('dialog button[aria-label=Close]');await capture('light');
  const staleAt=new Date(Date.now()-16*60000).toISOString();
  data=structuredClone(original);
  for(const p of data){
   p.observedAt=staleAt;if(p.collection)p.collection.sourceObservedAt=staleAt;
   for(const w of p.windows)w.observedAt=staleAt;
  }
  share.notify();
  await ready('document.querySelectorAll("[data-state=stale]").length===3','A stale reading must be identified even with an open connection.');
  assert.ok(await js('Array.from(document.querySelectorAll("[data-limit]")).every(e=>e.dataset.left==="")'),'Never offer a stale reading as current capacity');
  await capture('stale');
  for(const provider of original){
   data=[provider];share.notify();
   await ready('document.querySelectorAll("[data-provider]").length===1&&!!document.querySelector("[data-provider='+provider.name+'][data-state=ready]")','Single-provider recovery failed for '+provider.name);
   assert.equal(await js('document.querySelectorAll("[data-limit]").length'),provider.windows.length);
   assert.ok(await js('document.documentElement.scrollHeight<=innerHeight+1'));
  }
  data=original;share.notify();await ready('document.querySelectorAll("[data-limit]").length===7','Refresh lost subscriptions');
  await click('#connection-menu');await click('#forget-device');
  assert.equal(share.state().devices.length,1,'Confirm before forgetting this phone.');
  await click('#forget-device');await ready('document.querySelector(".start-mobile h1")?.textContent==="Device removed"','Removed device must return to the pairing screen.');
  assert.equal(share.state().devices.length,0);
  assert.equal(share.state().connected,false);
  assert.equal(await js('document.querySelectorAll("[data-provider],dialog").length'),0);
  assert.equal(await js('location.hash'),"");
  console.log('PASS single use, independent clocks, saved layout, weekly and daily charts, all single-provider configurations, stale recovery, self-revocation');
 }finally{win.destroy();await share.stop()}
}
// Reads what is drawn, in viewport pixels, from the open Usage history dialog.
function measureHistory(){
 const box=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}};
 const dialog=document.querySelector('dialog'),frame=box(dialog),issues=[],round=Math.round,pen=document.createElement('canvas').getContext('2d');
 const inner={left:frame.left+dialog.clientLeft,right:frame.left+dialog.clientLeft+dialog.clientWidth};
 const providers=[...document.querySelectorAll('.solo-trends')].map(section=>{
  const name=section.dataset.brand,charts=[...section.querySelectorAll('.chart-box')];
  const stack=[['provider',section.querySelector('h2')]];
  for(const chart of charts){const kind=chart.querySelector('h2').textContent;
   stack.push([kind+' title',chart.querySelector('h2')],[kind+' caption',chart.querySelector('.chart-caption')],[kind+' graph',chart.querySelector('.graph')]);}
  if(charts.map(c=>c.querySelector('h2').textContent).join()!=='Weekly pace,Daily usage')issues.push(name+' needs a weekly chart, then a daily chart');
  // The third sample provider has no weekly history, so its weekly chart must show the waiting message.
  ['[data-source]','[data-day]'].forEach((mark,i)=>{if(!charts[i]?.querySelector(name==='Gemini'&&!i?'.no-chart strong':mark))issues.push(name+' chart '+(i+1)+' has no content')});
  const rows=stack.map(([label,el])=>({label,el,...box(el)}));
  rows.forEach((row,i)=>{
   if(row.bottom-row.top<(row.label.endsWith('graph')?120:8)||row.right-row.left<(row.label.endsWith('graph')?200:20))issues.push(name+' '+row.label+' is too small');
   if(i&&row.top<rows[i-1].bottom-1)issues.push(name+' '+row.label+' starts '+round(rows[i-1].bottom-row.top)+'px above the end of '+rows[i-1].label);
  });
  // Compare every label with every other label, including the chart scales.
  const words=[...section.querySelectorAll('h2,.chart-caption,.graph text,.no-chart strong,.no-chart span')].map(el=>{
   if(el.matches('.graph text')){ // Drawn glyphs, not the taller line box around them.
    const b=box(el),style=getComputedStyle(el),base=el.ownerSVGElement.getBoundingClientRect().top+Number(el.getAttribute('y'));
    pen.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;const ink=pen.measureText(el.textContent);
    return {text:el.textContent,left:b.left,right:b.right,top:base-ink.actualBoundingBoxAscent,bottom:base+ink.actualBoundingBoxDescent};
   }
   const range=document.createRange();range.selectNodeContents(el);
   return {text:el.textContent.slice(0,24),...box(range)};
  });
  words.forEach((a,i)=>{
   if(a.left<inner.left-1||a.right>inner.right+1)issues.push(name+' text is cut off: '+a.text);
   for(const b of words.slice(i+1))if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)issues.push(name+' text overlap: '+a.text+' / '+b.text+' by '+[Math.min(a.right,b.right)-Math.max(a.left,b.left),Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)].map(n=>n.toFixed(1)).join('x')+'px');
  });
  return {name,rows:rows.map(r=>r.label+' '+round(r.top-rows[0].top)+'-'+round(r.bottom-rows[0].top)),bottom:box(section).bottom,top:box(section).top,end:rows.at(-1).bottom};
 });
 providers.forEach((p,i)=>{if(i&&p.top<providers[i-1].end-1)issues.push(p.name+' starts inside '+providers[i-1].name)});
 if(dialog.scrollWidth>dialog.clientWidth+1)issues.push('The dialog scrolls sideways');
 if(frame.left<-1||frame.top<-1||frame.right>innerWidth+1||frame.bottom>innerHeight+1)issues.push('The dialog leaves the screen');
 return {issues,providers:providers.map(({name,rows})=>({name,rows})),scroll:dialog.scrollHeight,client:dialog.clientHeight};
}
// Scrolls to the end, then checks that the last graph is really on screen and uncovered.
function reachLastChart(){
 const dialog=document.querySelector('dialog');dialog.scrollTop=dialog.scrollHeight;
 const graph=[...dialog.querySelectorAll('.graph')].at(-1),r=graph.getBoundingClientRect(),d=dialog.getBoundingClientRect();
 const head=dialog.querySelector('.modal-heading').getBoundingClientRect(),issues=[];
 if(!/auto|scroll/.test(getComputedStyle(dialog).overflowY))issues.push('The dialog cannot scroll');
 if(r.bottom>d.bottom+1)issues.push('The last graph ends below the dialog');
 if(r.top<head.bottom-1)issues.push('The last graph does not fit under the dialog heading');
 for(const part of [.1,.5,.9]){const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height*part);if(!graph.contains(hit))issues.push('The last graph is covered at '+part)}
 return issues;
}
async function history(){
 const original=sample();let data=original.slice(0,2);
 const share=fromApp('mobile/mobile-share.cjs').create({dashboard:()=>data,getNetworks:()=>[fixtureNet],heartbeat:600});
 const s=await share.start(fixtureNet.address,{pair:true});
 const {win,js,click,ready,capture,show}=surface();
 const failures=[];
 try{
  await win.loadURL(s.url);await show();
  await ready('location.hash==="" && document.querySelectorAll("[data-provider]").length===2','The phone did not load two providers');
  for(const count of [2,3]){
   if(count===3){data=original;share.notify();await ready('document.querySelectorAll("[data-provider]").length===3','The third provider did not load')}
   for(const theme of ['Light','Dark']){
    await click('#connection-menu');
    await js(`[...document.querySelectorAll('dialog [aria-label=Theme] button')].find(b=>b.textContent.trim()==='${theme}').click()`);
    assert.equal(await js(`(()=>{const b=[...document.querySelectorAll('dialog button')].find(b=>b.textContent.trim()==='Detailed charts by provider');b?.click();return !!b})()`),true,'No detailed charts button in the options');
    await ready('document.querySelectorAll(".solo-trends").length==='+count+'&&document.querySelectorAll(".solo-trends .graph").length==='+count*2,'Usage history did not open');
    assert.equal(await js('document.documentElement.dataset.theme'),theme.toLowerCase());
    for(const [width,height] of [[390,844],[320,568],[430,932],[844,390],[568,320]]){
     win.setContentSize(width,height);await ready('innerWidth==='+width+'&&innerHeight==='+height,'Window size');await wait(180);
     await ready('[...document.querySelectorAll(".solo-trends .graph > svg")].every(e=>Math.abs(e.viewBox.baseVal.height-e.clientHeight)<=1&&Math.abs(e.viewBox.baseVal.width-e.clientWidth)<=1)','Charts did not redraw for '+width+'x'+height);
     await js('document.querySelector("dialog").scrollTop=0');
     const name=[count+'-providers',theme.toLowerCase(),width+'x'+height].join('-');
     const result=await js('('+measureHistory+')()');
     const shot=count===2&&[390,844].includes(width)||width===320&&theme==='Light';
     if(shot)await capture(name+'-top');
     const end=await js('('+reachLastChart+')()');
     if(shot)await capture(name+'-end');
     const issues=[...result.issues,...end];
     if(issues.length)failures.push({name,count:issues.length,first:issues.slice(0,6)});
     console.log(name,'issues',issues.length,'dialog',result.client+'/'+result.scroll,theme==='Light'?JSON.stringify(result.providers[0].rows):'');
    }
    win.setContentSize(390,844);await wait(120);
    await click('dialog button[aria-label=Close]');
   }
  }
  assert.equal(failures.length,0,'Usage history must stack each provider\'s charts without overlap. '+JSON.stringify(failures.slice(0,10)));
  console.log('PASS Usage history order, bounds, labels and scrolling for two and three providers');
 }finally{win.destroy();await share.stop()}
}
async function manager(){
 const c=fromApp('mobile/mobile-controller.cjs').controller({dashboard:()=>sample(),controls:{},getNetworks:()=>[fixtureNet],
  gateway:{async inspect(tls){return {origin:tls?'https://pc.example.ts.net:8443':'http://pc.example.ts.net:8787'}},
   async open(){return async()=>{}}},onChange:()=>{if(wc&&!wc.isDestroyed())wc.send('phone-state',c.state())}});
 const {win,wc,js,click,capture,ready}=surface(610,770,true);
 const handlers={'phone-state':()=>c.state(),'phone-start':(_,name)=>c.start(name),'phone-stop':()=>c.stop(),'phone-pair':()=>c.newPairing(),'phone-control':(_,id,value)=>c.setControl(id,value),'phone-forget':(_,id)=>c.forget(id)};
 for(const [name,handler]of Object.entries(handlers))ipcMain.handle(name,handler);
 try{
  await win.loadFile(path.join(root,'phone.html'));
  await ready('!!document.getElementById("use-tailscale")','No Tailscale choice on the pairing screen.');
  await capture('choose');
  await click('#use-tailscale-https');
  assert.match(await js('document.body.innerText'),/public.*(log|record|list)/i);
  assert.equal(c.state().active,false,'Choosing HTTPS must explain the certificate before starting');
  await capture('certificate');
  await click('#start');await ready('document.getElementById("qr")?.naturalWidth>0','The mock private HTTPS mode did not render a QR.');
  assert.equal(c.state().transport,'tailscale-https');
  await click('#stop');await ready('!!document.getElementById("use-tailscale")','Stop did not return to choices');
  await click('#use-tailscale');await click('#start');
  await ready('document.getElementById("qr")?.naturalWidth>0','The private Tailscale mode did not render a QR.');
  assert.equal(c.state().transport,'tailscale');
  await capture('ready');
  assert.ok(!await js('document.body.innerText.includes("#")'),'Keep the pairing token out of normal page text');
  await click('#reveal-code');
  assert.equal(await js('document.getElementById("manual-code").textContent.replace(/\\s/g,"").length'),22);
  const before=c.state().url;await click('#pair');
  assert.ok(c.state().url!==before);
  await ready('!document.getElementById("manual-code")','Hide the old code after renewal');
  const d=c.pairings.pair('Phone');wc.send('phone-state',c.state());await wait(150);
  assert.equal(c.state().devices[0].control,false);
  assert.ok(await js('!!document.querySelector("#devices .grant")'),'The PC must be able to approve an existing pairing.');
  await click('#devices .grant');assert.equal(c.state().devices[0].control,false);
  assert.match(await js('document.querySelector(".confirmation").innerText'),/hooks/i);
  await click('#confirm-control');assert.equal(c.state().devices[0].control,true);
  await click('#devices .revoke-control');assert.equal(c.state().devices[0].control,false);
  await click('.home-guide>summary');assert.equal(await js('document.querySelector(".home-guide select").options.length'),5);
  await click('#devices button');assert.equal(c.state().devices.length,1,'Ask before revoking a device.');
  await click('#confirm-forget');assert.equal(c.state().devices.length,0);
  await click('#stop');await click('#use-wifi');await click('#start');
  assert.equal(c.state().transport,'wifi');assert.equal(c.active,true);
  await click('#stop');assert.equal(c.active,false);
  console.log('PASS pairing choices, HTTPS notice, QR, renewal, manual code, forget confirmation, Wi-Fi and stop');
 }finally{
  win.destroy();await c.dispose();
  for(const name of Object.keys(handlers))ipcMain.removeHandler(name);
 }
}
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 if(['all','baseline','display'].includes(mode))await display();
 if(['all','history'].includes(mode))await history();
 if(['all','manager'].includes(mode))await manager();
 if(['all','controls'].includes(mode))await require('./mobile-ui-controls.cjs')({surface,fromApp,sample,fixtureNet,wait});
 assert.deepEqual(errors,[]);
 fs.writeFileSync(process.env.MOBILE_TEST_RESULT,'ok');
 app.exit(0);
}).catch(e=>{console.error((e.stack||e.message).replace(/#[\w-]{22}/g,'#redacted').slice(0,1300));app.exit(1)});

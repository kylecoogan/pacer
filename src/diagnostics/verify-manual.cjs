'use strict';
module.exports=async({fullScreen,checks,poll,prefs,win,data,fs,path})=>{
 const L=require('../providers/local-status.cjs'),M=require('../providers/manual-refresh.cjs'),wait=ms=>new Promise(r=>setTimeout(r,ms)),report={at:new Date().toISOString(),version:require('../package.json').version,checks:[]},saved=JSON.stringify(prefs),bounds=win.getBounds();
 const add=(name,passed,evidence)=>report.checks.push({name,passed:!!passed,evidence});
 try{
  if(!fullScreen.active)throw Error('Manual live verification expects the existing fullscreen view.');
  await poll();await wait(300);const window=fullScreen.window,ui=script=>window.webContents.executeJavaScript(script),before=await Promise.all([L.read(4317),L.read(4318)]);
  const controls=await ui(`(()=>{
   const visible=e=>e?.getClientRects().length>0;
   const buttons=[...document.querySelectorAll('button[aria-label^=Refresh]')].filter(visible);
   return {count:buttons.length,ready:buttons[0]?.id==='refresh-all'&&!buttons[0].disabled,agents:visible(document.querySelector('[aria-label="Local agents"]')),preview:visible(document.querySelector('#preview-onboarding')),providers:[...document.querySelectorAll('.account')].map(el=>el.dataset.provider),resets:[...document.querySelectorAll('.event time')].filter(visible).length}
  })()`);
  add('One Refresh control, inline Local agents and preview onboarding',controls.count===1&&controls.ready&&controls.agents&&controls.preview,controls);
  if(!controls.ready||controls.providers.join()!=='Codex,Claude')throw Error('This live check requires the Codex and Claude dashboard.');
  await ui("document.getElementById('refresh-all').click()");
  await wait(100);const pending=JSON.parse(JSON.stringify(checks.states));add('Independent provider jobs start without discarding the fullscreen cards',['Codex','Claude'].every(n=>['checking','success'].includes(pending[n]?.state)),pending);
  const deadline=Date.now()+52000;while((checks.busy('Codex')||checks.busy('Claude'))&&Date.now()<deadline)await wait(200);
  await poll();await wait(500);const after=await Promise.all([L.read(4317),L.read(4318)]);
  for(const [index,name]of ['Codex','Claude'].entries()){
   const state=checks.states[name],previous=M.stamp(name,before[index]),latest=M.stamp(name,after[index]);
   add(name+' check completes with a genuinely newer official reading',state?.state==='success'&&M.fresh(name,after[index],previous),{state,previous,latest});
  }
  add('Claude supplied a completed usage reading',after[1]?.access?.numeric===true&&!after[1]?.reader?.sessionRunning);
  const result=await ui(`[...document.querySelectorAll('.account')].map(c=>({name:c.dataset.provider,at:c.dataset.observedAt,current:c.dataset.state==='ready',disabled:document.getElementById('refresh-all').disabled,overflow:c.scrollWidth>c.clientWidth+1}))`);
  add('Both accounts display the new receipt and release the button',result.length===2&&result.every((r,i)=>Date.parse(r.at)===Date.parse(M.stamp(r.name,after[i]))&&r.current&&!r.disabled&&!r.overflow),result);
  add('Manual checks preserve fullscreen, compact bounds, saved layouts and pin',fullScreen.active&&JSON.stringify(prefs)===saved&&JSON.stringify(win.getBounds())===JSON.stringify(bounds));
 }catch(e){report.error=e.message;add('Live verification completed',false,e.message);}
 report.finishedAt=new Date().toISOString();report.passed=report.checks.every(c=>c.passed);fs.writeFileSync(path.join(data,'MANUAL-CHECK-VERIFICATION.json'),JSON.stringify(report,null,2));
};

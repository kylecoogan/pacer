'use strict';
module.exports=async function({win,prefs,O,P,F,display,displays,setOrientation,top,retrieve,persist,send,poll,models,trace,data,fs,path}){
 const original=JSON.parse(JSON.stringify({...prefs,bounds:win.getBounds()})),checks=[],snapshots=[];
 const wait=()=>new Promise(r=>setTimeout(r,350));
 function check(name,passed,details){checks.push({name,passed:!!passed,details});}
 async function snapshot(label){
  await poll();await wait();const ui=await require('./render-probe.cjs')(win);
  const current=models().map(m=>require('../usage/display-state.js').current(m,ui.now));
  check(label+' metric values match current source models',ui.today.every((v,i)=>v===(current[i].daily===null?'-':(Math.abs(current[i].daily)<.005?0:current[i].daily).toFixed(2)))&&ui.used.every((v,i)=>v===F.used(current[i].usedToday))&&ui.weeks.every((v,i)=>v===(Number.isFinite(current[i].weeklyRemaining)?current[i].weeklyRemaining+'%':'-'))&&ui.resets.every((v,i)=>v===(current[i].resetAt?F.countdown(current[i].resetAt,ui.now):'-'))&&ui.sessions[0]===(Number.isFinite(current[1].sessionRemaining)?current[1].sessionRemaining+'%':'-')&&ui.sessionResets[0]===(current[1].sessionResetAt?F.countdown(current[1].sessionResetAt,ui.now):'-'),ui);
  check(label+' every field and control fits',ui.scrollWidth<=ui.width&&ui.scrollHeight<=ui.height&&ui.allFieldsAccessible&&ui.controlsVisible,ui);
  const expected=O.size(prefs.orientation,win.getBounds().height,win.getBounds());check(label+' native size matches selected mode',win.getBounds().width===expected.width&&win.getBounds().height===expected.height,{expected,actual:win.getBounds()});
  const image=await win.webContents.capturePage();fs.writeFileSync(path.join(data,'orientation-'+label+'.png'),image.toPNG());snapshots.push({label,bounds:win.getBounds(),orientation:prefs.orientation,ui,models:current});
 }
 async function clickToggle(){const point=await win.webContents.executeJavaScript('(()=>{const r=document.getElementById("orientation").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()');win.webContents.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1});win.webContents.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});await wait();}
 try{
  setOrientation('horizontal');await wait();await snapshot('horizontal');const horizontal=win.getBounds();trace.length=0;
  for(let n=0;n<6;n++){const before=prefs.orientation;await clickToggle();check('actual orientation button toggle '+(n+1),prefs.orientation!==before&&win.isVisible()&&trace[trace.length-1]==='orientation',{orientation:prefs.orientation,trace:[...trace]});if(n===0)await snapshot('vertical');}
  check('repeated toggles restore horizontal placement',P.same(horizontal,win.getBounds()),{expected:horizontal,actual:win.getBounds()});
  setOrientation('vertical');await wait();const vertical=win.getBounds();top(false);check('vertical pin off remains inside work area',P.same(win.getBounds(),P.accessible(win.getBounds(),display(),false))&&!win.isAlwaysOnTop(),win.getBounds());top(true);check('vertical pin on preserves column size and placement',win.isAlwaysOnTop()&&P.same(vertical,win.getBounds()),win.getBounds());
  for(const mode of ['vertical','horizontal'])for(const pin of [false,true]){setOrientation(mode);top(pin);const d=display();for(const corner of [[d.bounds.x-500,d.bounds.y-500],[d.bounds.x+d.bounds.width+500,d.bounds.y+d.bounds.height+500]]){win.setBounds({...win.getBounds(),x:corner[0],y:corner[1]});retrieve();await wait();const area=O.overlay(mode,pin)?display().bounds:display().workArea,b=win.getBounds();check(mode+' '+(pin?'pinned':'unpinned')+' edge remains reachable',b.x>=area.x&&b.y>=area.y&&b.x+b.width<=area.x+area.width&&b.y+b.height<=area.y+area.height,b);}}
  setOrientation('vertical');await snapshot('vertical-edges');setOrientation('horizontal');await snapshot('horizontal-edges');
 }finally{
  Object.assign(prefs,original);win.setMinimumSize(O.minimum(prefs.orientation).width,O.minimum(prefs.orientation).height);win.setAlwaysOnTop(prefs.alwaysOnTop,prefs.alwaysOnTop?'pop-up-menu':'normal');win.setBounds(O.restore(original.bounds,displays(),original.bounds.height,prefs.alwaysOnTop,prefs.orientation));persist();send();
 }
 const result={at:new Date().toISOString(),checks,snapshots,passed:checks.every(c=>c.passed)};fs.writeFileSync(path.join(data,'ORIENTATION-VERIFICATION.json'),JSON.stringify(result,null,2));return result;
};

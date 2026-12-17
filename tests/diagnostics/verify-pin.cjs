'use strict';
module.exports=async function({win,prefs,P,display,top,place,retrieve,persist,send,probe,trace,data,fs,path}){
 const wait=()=>new Promise(r=>setTimeout(r,450)),checks=[],original=JSON.parse(JSON.stringify({...prefs,bounds:win.getBounds()}));let hidden=0;
 const onHide=()=>hidden++;win.on('hide',onHide);
 function check(name,passed,details){checks.push({name,passed:!!passed,details});}
 const commands=()=>trace.filter(action=>!['hover-enter','hover-leave','gesture-start','gesture-end'].includes(action));
 function accessible(){const b=win.getBounds();return P.same(b,P.accessible(b,display(),false));}
 async function clickPin(){const point=await win.webContents.executeJavaScript('(()=>{const r=document.getElementById("pin").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()');win.webContents.sendInputEvent({type:'mouseMove',...point});win.webContents.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1});win.webContents.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});await wait();}
 try{
  top(true);place('over');await wait();const overlay=win.getBounds();trace.length=0;hidden=0;
  await clickPin();const nativeOff=await probe(win.getNativeWindowHandle().readBigUInt64LE().toString());
  check('exact pin-button mouse click switches off without Hide',!prefs.alwaysOnTop&&!win.isAlwaysOnTop()&&win.isVisible()&&hidden===0&&commands().join(',')==='pin',{trace:[...trace],hidden,bounds:win.getBounds()});
  check('pin-off is fully inside work area and no hit point belongs to taskbar',accessible()&&nativeOff.inspection.visible&&nativeOff.inspection.hitTests.every(h=>!h.taskbarOwnsHit),nativeOff.inspection);
  await clickPin();check('exact second pin click restores topmost and intended overlay',prefs.alwaysOnTop&&win.isAlwaysOnTop()&&win.isVisible()&&hidden===0&&commands().join(',')==='pin,pin'&&P.same(win.getBounds(),overlay),{trace:[...trace],hidden,expected:overlay,bounds:win.getBounds()});
  top(false);win.hide();retrieve();await wait();check('hide and retrieve while off produces accessible visible window',win.isVisible()&&!win.isAlwaysOnTop()&&accessible(),win.getBounds());
  win.setBounds(overlay);retrieve();await wait();check('second-instance retrieval repairs a legacy off-and-overlay position',win.isVisible()&&!win.isAlwaysOnTop()&&accessible(),win.getBounds());
 }finally{
  win.removeListener('hide',onHide);Object.assign(prefs,original);win.setAlwaysOnTop(prefs.alwaysOnTop,prefs.alwaysOnTop?'pop-up-menu':'normal');win.setBounds(P.accessible(original.bounds,display(),prefs.alwaysOnTop));win.show();win.moveTop();persist();send();
 }
 const result={verifiedAt:new Date().toISOString(),checks,passed:checks.every(c=>c.passed)};fs.writeFileSync(path.join(data,'PIN-REGRESSION-VERIFICATION.json'),JSON.stringify(result,null,2));return result;
};

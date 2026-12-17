'use strict';
const {pathToFileURL}=require('node:url'),path=require('node:path');
module.exports=function({BrowserWindow,root,screen,owner,share}){
 let win=null,timer=null;
 const url=pathToFileURL(path.join(root,'phone.html')).href;
 function trusted(e){return !!win&&!win.isDestroyed()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame&&e.senderFrame?.url===url;}
 function send(){if(win&&!win.isDestroyed()&&win.isVisible()&&!win.isMinimized())win.webContents.send('phone-state',share.state());}
 async function open(){
  if(win&&!win.isDestroyed()){win.show();win.focus();send();return win;}
  const parent=owner(),display=parent&&!parent.isDestroyed()?screen.getDisplayMatching(parent.getBounds()):screen.getPrimaryDisplay(),width=Math.min(630,display.workArea.width),height=Math.min(844,display.workArea.height);
  win=new BrowserWindow({width,height,x:display.workArea.x+Math.round((display.workArea.width-width)/2),y:display.workArea.y+Math.round((display.workArea.height-height)/2),title:'Pacer · Phone',show:false,autoHideMenuBar:true,backgroundColor:'#10151d',webPreferences:{preload:path.join(root,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,partition:'pacer-phone-memory'}});
  win.removeMenu();win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',(e,next)=>{if(next!==url)e.preventDefault();});win.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
  win.setTitle('Pacer · Mobile view');win.on('closed',()=>{clearInterval(timer);timer=null;win=null;});await win.loadFile(path.join(root,'phone.html'));win.show();win.focus();send();timer=setInterval(send,10000);return win;
 }
 return {open,send,trusted,get window(){return win;}};
};

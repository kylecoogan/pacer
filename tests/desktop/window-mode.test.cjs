'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),path=require('node:path');
const P=require('../../build/app/desktop/fullscreen-placement.cjs'),create=require('../../build/app/desktop/fullscreen-window.cjs');
const root=path.resolve(__dirname,'../../build/app');
const primary={id:1,label:'Primary',bounds:{x:0,y:0,width:1920,height:1080},workArea:{x:0,y:0,width:1920,height:1032},scaleFactor:1};
const second={id:2,label:'Second',bounds:{x:-1536,y:0,width:1536,height:864},workArea:{x:-1536,y:0,width:1536,height:816},scaleFactor:1.25};
const inside=(b,{workArea:a})=>b.x>=a.x&&b.y>=a.y&&b.x+b.width<=a.x+a.width&&b.y+b.height<=a.y+a.height;

test('a saved window place is kept, including a snapped one whose invisible border crosses the edge',()=>{
 for(const bounds of [{x:300,y:120,width:900,height:600},{x:-1400,y:40,width:800,height:560},{x:-7,y:0,width:974,height:1039}])
  assert.deepEqual(P.windowBounds([primary,second],1,bounds),bounds);
});
test('a window whose display is gone opens whole and centered on the primary display',()=>{
 const b=P.windowBounds([primary],1,{x:-1400,y:40,width:800,height:560});
 assert.deepEqual(b,{x:560,y:236,width:800,height:560});
});
test('a place that is mostly off screen, or larger than the display, is brought back to fit',()=>{
 for(const bounds of [{x:1700,y:900,width:900,height:600},{x:200,y:-400,width:900,height:600},{x:0,y:0,width:2600,height:1400}]){
  const b=P.windowBounds([primary],1,bounds);
  assert.ok(inside(b,primary),JSON.stringify(b));
  assert.ok(b.width>=Math.min(bounds.width,1920)&&b.height>=Math.min(bounds.height,1032));
 }
});
test('missing or damaged places use a default size that fits a small scaled display',()=>{
 const small={...primary,bounds:{x:0,y:0,width:911,height:512},workArea:{x:0,y:0,width:911,height:464}};
 for(const saved of [null,{},{x:1,y:2,width:'900',height:600},{x:0,y:0,width:NaN,height:500},{x:0,y:0,width:20,height:-4}])for(const d of [primary,small]){
  const b=P.windowBounds([d],1,saved);
  assert.ok(inside(b,d),JSON.stringify(b));
  assert.ok(b.width>=P.MINIMUM.width&&b.height>=P.MINIMUM.height);
 }
});
test('a chosen display receives the window at its current size',()=>{
 const b=P.windowBounds([primary,second],1,{x:300,y:120,width:900,height:600},2);
 assert.ok(inside(b,second));assert.equal(b.width,900);assert.equal(b.height,600);
});

function harness({fullscreen,displays=[primary],strip=true}={}){
 const made=[],log=[];
 class Window extends EventEmitter{
  constructor(options){
   super();this.options=options;this.sent=[];this.visible=false;this.full=false;this.max=false;this.min=false;this.top=false;this.gone=false;this.focused=false;
   this.bounds={x:0,y:0,width:options.width,height:options.height};
   const frame={url:require('node:url').pathToFileURL(path.join(root,'fullscreen.html')).href};
   this.webContents=Object.assign(new EventEmitter(),{mainFrame:frame,setWindowOpenHandler(){},send:(name,state)=>this.sent.push(state),
    session:{setPermissionRequestHandler(){},webRequest:{onBeforeRequest(){}}}});
   made.push(this);
  }
  isDestroyed(){return this.gone}destroy(){this.gone=true;this.visible=false}
  setAppDetails(){}removeMenu(){}async loadFile(){}
  setFullScreen(v){this.full=v}isFullScreen(){return this.full}
  isVisible(){return this.visible}show(){this.visible=true}showInactive(){this.visible=true}hide(){this.visible=false;this.emit('hide')}
  maximize(){this.max=true;this.visible=true}unmaximize(){this.max=false}isMaximized(){return this.max}
  minimize(){this.min=true}restore(){this.min=false;this.visible=true}isMinimized(){return this.min}
  setBounds(b){this.bounds={...b}}getBounds(){return {...this.bounds}}getNormalBounds(){return {...this.bounds}}
  setAlwaysOnTop(v){this.top=v}setIgnoreMouseEvents(){}setFocusable(){}setVisibleOnAllWorkspaces(){}
  moveTop(){}focus(){this.focused=true}isFocused(){return this.focused}
  close(){const e={stopped:false,preventDefault(){this.stopped=true}};this.emit('close',e);if(!e.stopped)this.destroy()}
 }
 const prefs={orientation:'horizontal',alwaysOnTop:true,fullscreen},saved=[],nativeTheme={themeSource:'system'};
 const compact={visible:strip,hide(){this.visible=false}};let quitting=false,connected=displays;
 const pane=create({BrowserWindow:Window,Menu:{buildFromTemplate:items=>({items,popup(){}})},nativeTheme,
  screen:{getAllDisplays:()=>connected,getPrimaryDisplay:()=>primary},root,path,fs:{writeFileSync:(_f,text)=>log.push(text)},data:root,prefs,
  iconPath:'icon',identity:{details:()=>({})},compact:()=>compact,collapse(){},persist:()=>saved.push(structuredClone(prefs)),
  send:()=>pane?.broadcast({now:1}),poll(){},retrieveCompact:()=>{compact.visible=true},quitting:()=>quitting});
 return {pane,prefs,saved,made,compact,nativeTheme,log,live:()=>made.filter(w=>!w.gone),shown:()=>made.filter(w=>!w.gone&&w.visible),
  quit:()=>{quitting=true},connect:list=>{connected=list}};
}

test('existing preferences still open fullscreen and gain nothing until window mode is chosen',async()=>{
 const h=harness({fullscreen:{active:true,theme:'dark',displayId:1}});
 assert.equal(h.pane.state().mode,'fullscreen');
 await h.pane.enter();
 const [w]=h.made;assert.equal(h.made.length,1);assert.equal(w.options.frame,false);assert.equal(w.full,true);
 assert.equal(h.nativeTheme.themeSource,'system');
 h.pane.exit();
 assert.deepEqual(Object.keys(h.prefs.fullscreen).sort(),['active','displayId','lastBounds','theme']);
 assert.equal(h.compact.visible,true);
});
test('window mode is an ordinary framed window and reports itself to the same page',async()=>{
 const h=harness({fullscreen:{theme:'light'}});
 await h.pane.enter(null,'window');
 const [w]=h.made,o=w.options;
 assert.notEqual(o.frame,false);assert.notEqual(o.skipTaskbar,true);assert.notEqual(o.alwaysOnTop,true);
 for(const key of ['resizable','minimizable','maximizable'])assert.notEqual(o[key],false);
 assert.equal(o.minWidth,P.MINIMUM.width);assert.equal(o.minHeight,P.MINIMUM.height);
 assert.equal(w.full,false);assert.equal(w.visible,true);assert.equal(h.compact.visible,false);assert.equal(w.top,false);
 assert.equal(w.sent.at(-1).fullscreen.mode,'window');assert.equal(w.sent.at(-1).fullscreen.active,true);
 assert.equal(h.nativeTheme.themeSource,'light');h.pane.toggleTheme();assert.equal(h.nativeTheme.themeSource,'dark');
 assert.equal(h.prefs.fullscreen.mode,'window');assert.equal(h.prefs.fullscreen.active,true);
});
test('switching modes leaves one dashboard, keeps the strip hidden and stays on the display in use',async()=>{
 const h=harness({fullscreen:{displayId:1},displays:[primary,second]});
 await h.pane.enter();await h.pane.enter(null,'window');
 assert.equal(h.live().length,1);assert.equal(h.shown().length,1);assert.equal(h.compact.visible,false);
 const w=h.pane.window;w.setBounds({x:-1400,y:40,width:800,height:560});
 await h.pane.enter(null,'fullscreen');
 assert.equal(h.live().length,1);assert.equal(h.pane.window.full,true);assert.deepEqual(h.pane.window.getBounds(),second.bounds);
 assert.equal(h.prefs.fullscreen.mode,'fullscreen');
 assert.deepEqual(h.prefs.fullscreen.window.bounds,{x:-1400,y:40,width:800,height:560},'The window place survives a switch');
 await h.pane.enter(null,'window');assert.deepEqual(h.pane.window.getBounds(),{x:-1400,y:40,width:800,height:560});
});
test('closing the window returns to the strip without quitting, and the next open uses the last mode',async()=>{
 const h=harness({fullscreen:{}});await h.pane.enter(null,'window');
 const w=h.pane.window;w.close();
 assert.equal(w.gone,false);assert.equal(h.pane.active,false);assert.equal(w.visible,false);assert.equal(h.compact.visible,true);
 assert.equal(h.prefs.fullscreen.active,false);assert.equal(h.prefs.fullscreen.mode,'window');assert.equal(h.nativeTheme.themeSource,'system');
 await h.pane.toggle();assert.equal(h.pane.state().mode,'window');assert.equal(w.visible,true);assert.equal(w.full,false);
});
test('size, position and maximized state survive a restart',async()=>{
 const h=harness({fullscreen:{}});await h.pane.enter(null,'window');
 const w=h.pane.window;w.setBounds({x:210,y:90,width:700,height:520});w.maximize();h.quit();w.close();
 const saved=JSON.parse(JSON.stringify(h.saved.at(-1).fullscreen));
 assert.deepEqual(saved.window,{bounds:{x:210,y:90,width:700,height:520},maximized:true});assert.equal(saved.active,true);
 const next=harness({fullscreen:saved});await next.pane.enter();
 assert.equal(next.pane.state().mode,'window');assert.equal(next.pane.window.max,true);assert.deepEqual(next.pane.window.getBounds(),saved.window.bounds);
});
test('moving or resizing is saved without waiting for the window to close',async t=>{
 const h=harness({fullscreen:{}});await h.pane.enter(null,'window');
 t.mock.timers.enable({apis:['setTimeout']});
 const w=h.pane.window;w.setBounds({x:33,y:44,width:810,height:590});w.emit('move');w.emit('resize');t.mock.timers.tick(1000);
 assert.deepEqual(h.saved.at(-1).fullscreen.window.bounds,{x:33,y:44,width:810,height:590});
 w.minimize();w.bounds={x:-32000,y:-32000,width:160,height:28};w.emit('resize');t.mock.timers.tick(1000);
 assert.deepEqual(h.prefs.fullscreen.window.bounds,{x:33,y:44,width:810,height:590},'A minimized window has no useful place');
});
test('a disconnected display brings the open window back, and a reachable one is never moved',async()=>{
 const h=harness({fullscreen:{window:{bounds:{x:-1400,y:40,width:800,height:560}}},displays:[primary,second]});
 await h.pane.enter(null,'window');const w=h.pane.window;
 w.setBounds({x:-1100,y:300,width:900,height:600});assert.equal(await h.pane.reconcile(),false);assert.equal(w.bounds.x,-1100);
 h.connect([primary]);assert.equal(await h.pane.reconcile(),true);assert.ok(inside(w.bounds,primary));
});
test('the shortcut raises a covered or minimized window and closes it only when it is in front',async()=>{
 const h=harness({fullscreen:{}});await h.pane.enter(null,'window');const w=h.pane.window;
 w.focused=false;h.pane.toggle();assert.equal(h.pane.active,true);assert.equal(w.focused,true);
 w.minimize();h.pane.toggle();assert.equal(h.pane.active,true);assert.equal(w.min,false);
 h.pane.toggle();assert.equal(h.pane.active,false);assert.equal(h.compact.visible,true);
});
test('the shortcut still closes fullscreen whether or not it has focus',async()=>{
 const h=harness({fullscreen:{}});await h.pane.toggle();assert.equal(h.pane.window.full,true);
 h.pane.window.focused=false;h.pane.toggle();assert.equal(h.pane.active,false);
});
test('peek works over an open window and leaves it as it was',async()=>{
 const h=harness({fullscreen:{}});await h.pane.enter(null,'window');
 const w=h.pane.window,before=w.getBounds(),prefs=structuredClone(h.prefs);
 assert.equal(await h.pane.peek(),true);
 const overlay=h.made.find(x=>x!==w);assert.equal(overlay.options.frame,false);assert.equal(overlay.visible,true);assert.equal(overlay.top,true);
 assert.equal(overlay.sent.at(-1).fullscreen.peeking,true);assert.equal(w.sent.at(-1).fullscreen.peeking,false);
 h.pane.unpeek();assert.equal(overlay.visible,false);assert.equal(w.visible,true);assert.equal(h.pane.active,true);
 assert.deepEqual(w.getBounds(),before);assert.deepEqual(h.prefs,prefs);assert.equal(h.compact.visible,false);
});
test('choosing a display moves the dashboard in its current mode',async()=>{
 const h=harness({fullscreen:{},displays:[primary,second]});await h.pane.enter(null,'window');
 const menu=h.pane.displayMenu();assert.deepEqual(menu.items.map(i=>i.checked),[true,false]);
 menu.items[1].click();await new Promise(setImmediate);
 assert.equal(h.pane.state().mode,'window');assert.ok(inside(h.pane.window.getBounds(),second));assert.equal(h.pane.state().display.id,2);
});
test('leaving while the window is still opening cancels it',async()=>{
 const h=harness({fullscreen:{}});const pending=h.pane.enter(null,'window');h.pane.exit();await pending;
 assert.equal(h.pane.active,false);assert.equal(h.shown().length,0);assert.equal(h.compact.visible,true);
});
test('damaged window preferences fall back to fullscreen and a default place',async()=>{
 const h=harness({fullscreen:{mode:'popup',window:'wide'}});assert.equal(h.pane.state().mode,'fullscreen');
 await h.pane.enter(null,'window');assert.ok(inside(h.pane.window.getBounds(),primary));assert.deepEqual(h.log,[]);
});

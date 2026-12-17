'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const Setup=require('../../build/app/settings/setup.cjs');
const {fromKey,validate,controller,label}=require('../../build/app/settings/shortcuts.cjs');
const {codes}=require('../../build/app/settings/shortcut-native.cjs');
const bindings={peek:'Control+Alt+P',toggle:'F9'};
function fixture({mac=false}={}){
 const registered=new Map(),busy=new Set(),events=[],release=new Map(),notices=[];
 const os={
  register(key,fn){if(busy.has(key)||registered.has(key))return false;registered.set(key,fn);return true},
  unregister(key){registered.delete(key)}
 };
 const action=controller({os,watch(key,up){release.set(key,up);return ()=>release.delete(key)},
  show:()=>events.push('show'),hide:()=>events.push('hide'),toggle:()=>events.push('toggle'),
  mac,onConflict:message=>notices.push(message)});
 return {action,events,busy,registered,notices,press:key=>registered.get(key)?.(),up:key=>release.get(key)?.()};
}
test('shortcuts start blank and only persist an intentional per-user recording',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer Keys ')),file=path.join(dir,'setup.json');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const empty=Setup.load(file);assert.deepEqual(empty.shortcuts,{peek:'',toggle:''});
 assert.equal(fromKey({code:'KeyP',ctrlKey:true,altKey:true}),'Control+Alt+P');
 assert.equal(fromKey({code:'KeyP',metaKey:true,shiftKey:true},true),'Command+Shift+P');
 assert.equal(fromKey({code:'F8'}),'F8');
 for(const code of ['Escape','KeyA','Digit4','Backspace','Space'])assert.throws(()=>fromKey({code}));
 for(const value of ['Alt+F4','Control+A','Command+Q','Control+C','nope','Control+Control+P','F40','Shift+X'])assert.throws(()=>validate({peek:value}));
 assert.throws(()=>validate({peek:'F8',toggle:'F8'}));
 Setup.save(file,{...empty,providers:['Codex'],shortcuts:bindings});
 assert.deepEqual(Setup.load(file).shortcuts,bindings);
});
test('hold shows once, release restores, toggling during a peek pins it until toggled again',()=>{
 const {action,press,up,events,registered}=fixture();
 action.set(bindings);
 press(bindings.peek);press(bindings.peek);up(bindings.peek);
 assert.deepEqual(events,['show','hide']);
 press(bindings.peek);press('F9');press('F9');up('F9');up(bindings.peek);
 assert.deepEqual(events.slice(-3),['show','hide','toggle']);
 assert.equal(events.length,5);
 press('F9');up('F9');assert.equal(events.length,6);
 action.set({});assert.equal(registered.size,0);
});
test('conflicts, probing, swapping keys and cancelled changes preserve the previous assignments',()=>{
 const {action,busy,registered}=fixture();action.set(bindings);
 busy.add('F10');
 assert.equal(action.available('F10'),false);
 assert.equal(action.available('F11'),true);
 assert.throws(()=>action.set({peek:'F11',toggle:'F10'}),/unavailable|in use/i);
 assert.deepEqual([...registered.keys()].sort(),[bindings.peek,'F9'].sort());
 const undo=action.set({peek:'F9',toggle:bindings.peek});undo();
 assert.deepEqual([...registered.keys()].sort(),[bindings.peek,'F9'].sort());
});
test('suspending settings capture releases a pending hold and removes global bindings until resumed',()=>{
 const {action,press,up,registered,events}=fixture();action.set(bindings);press(bindings.peek);
 action.suspend();up(bindings.peek);
 assert.deepEqual(events,['show','hide']);assert.equal(registered.size,0);
 assert.equal(action.available(bindings.peek),true);
 action.resume();press('F9');up('F9');
 assert.equal(events.at(-1),'toggle');
 action.dispose();assert.equal(registered.size,0);
});

test('recorder names the attempted print command and suggests an alternative that leaves Print available',()=>{
 assert.throws(()=>fromKey({code:'KeyP',key:'p',ctrlKey:true}),/Ctrl\+P.*print.*Ctrl\+Alt\+P/i);
 assert.throws(()=>fromKey({code:'KeyP',key:'p',metaKey:true},true),/Command\+P.*print.*Command\+Shift\+P/i);
 assert.equal(fromKey({code:'KeyP',key:'p',altKey:true,ctrlKey:true}),'Control+Alt+P');
});

test('recorder distinguishes typing, unsupported keys, Windows and Mac-specific keys without broadening the allowed set',()=>{
 for(const [event,expected] of [
  [{code:'KeyQ'},/Q.*typ.*Ctrl\+Alt\+Q/i],
  [{code:'Digit1',shiftKey:true},/Shift\+1.*typ.*Ctrl/i],
  [{code:'KeyP',metaKey:true},/Windows\+P.*Windows key.*Ctrl/i],
  [{code:'Numpad3',ctrlKey:true},/Ctrl\+Numpad 3.*above the letters/i],
  [{code:'ArrowUp',ctrlKey:true,altKey:true},/Ctrl\+Alt\+Up.*arrow.*Ctrl\+Alt/i],
  [{code:'Semicolon',ctrlKey:true},/Ctrl\+;.*punctuation.*F8/i],
  [{code:'ControlLeft',key:'Control',ctrlKey:true},/hold Ctrl.*press/i],
  [{code:'F25'},/F25.*F1.*F24/],
  [{code:'Backspace',ctrlKey:true},/Ctrl\+Backspace.*Clear/i],
  [{code:'',key:'Unidentified'},/identify.*F8/i],
 ])assert.throws(()=>fromKey(event),expected);
 assert.throws(()=>fromKey({code:'F21'},true),/F21.*Mac.*F20/);
 assert.throws(()=>fromKey({code:'KeyA'},true),/Command\+Shift\+A/);
 assert.throws(()=>fromKey({code:'KeyA',altKey:true,ctrlKey:true,getModifierState:k=>k==='AltGraph'}),/AltGr.*Ctrl.*Alt/i);
 assert.throws(()=>validate({peek:'Alt+F4'}),/Alt\+F4.*clos.*F8/i);
 assert.throws(()=>validate({peek:'F8',toggle:'F8'}),/F8.*different/i);
 assert.equal(fromKey({code:'F24'}),'F24');
 assert.equal(fromKey({code:'F20'},true),'F20');
 assert.equal(fromKey({code:'Space',ctrlKey:true,altKey:true}),'Control+Alt+Space');
});

const marks=[['Backslash','\\','|',220,42],['BracketLeft','[','{',219,33],['BracketRight',']','}',221,30]];

test('backslash and brackets record alone or with Ctrl and Alt, and save as literal characters',t=>{
 for(const mac of [false,true])for(const [code,key,shifted] of marks){
  assert.equal(fromKey({code,key},mac),key);
  assert.equal(fromKey({code},mac),key);
  assert.equal(fromKey({code,key,ctrlKey:true},mac),'Control+'+key);
  assert.equal(fromKey({code,key,altKey:true},mac),'Alt+'+key);
  assert.equal(fromKey({code,key,ctrlKey:true,altKey:true},mac),'Control+Alt+'+key);
  assert.equal(fromKey({code,key:shifted,ctrlKey:true,shiftKey:true},mac),'Control+Shift+'+key);
  assert.equal(label('Control+Alt+'+key,mac),mac?'Ctrl+Option+'+key:'Ctrl+Alt+'+key);
 }
 assert.equal(fromKey({code:'BracketLeft',key:'“',altKey:true},true),'Alt+[');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer Keys ')),file=path.join(dir,'setup.json');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 for(const shortcuts of [{peek:'Control+Alt+[',toggle:'\\'},{peek:']',toggle:'['}]){
  Setup.save(file,{...Setup.load(file),providers:['Codex'],shortcuts});
  assert.deepEqual(Setup.load(file).shortcuts,shortcuts);
 }
});
test('Shift alone, AltGr, the Windows key and other punctuation stay available for typing',()=>{
 for(const [code,key,shifted] of marks){
  for(const mac of [false,true]){
   assert.throws(()=>fromKey({code,key:shifted,shiftKey:true},mac),/used for typing/);
   assert.throws(()=>validate({peek:'Shift+'+key},mac),/used for typing/);
   assert.throws(()=>validate({peek:shifted},mac));
   assert.throws(()=>validate({peek:key,toggle:key},mac),/both actions/);
  }
  assert.throws(()=>fromKey({code,key,metaKey:true}),/Windows key/);
  assert.throws(()=>fromKey({code,key,ctrlKey:true,altKey:true,getModifierState:k=>k==='AltGraph'}),/AltGr/);
 }
 for(const code of ['Semicolon','Comma','Period','Slash','Quote','Minus','Equal','Backquote'])
  for(const held of [{},{ctrlKey:true,altKey:true}])assert.throws(()=>fromKey({code,...held}),/punctuation/);
});
test('a Windows keyboard layout that types another character there is refused instead of claiming the wrong key',()=>{
 assert.throws(()=>fromKey({code:'BracketLeft',key:'ü'}),/keyboard layout.*ü.*F8/);
 assert.throws(()=>fromKey({code:'Backslash',key:'#',ctrlKey:true}),/keyboard layout.*#/);
 assert.throws(()=>fromKey({code:'BracketLeft',key:'Dead'}),/keyboard layout.*F8/);
});
test('release detection watches the same backslash and bracket keys that were registered',()=>{
 for(const [,key,,win,apple] of marks){
  assert.deepEqual(codes(key,false),[win]);
  assert.deepEqual(codes('Control+Alt+'+key,false),[17,18,win]);
  assert.deepEqual(codes(key,true),[[apple]]);
  assert.deepEqual(codes('Control+Alt+'+key,true),[[59,62],[58,61],[apple]]);
 }
 assert.deepEqual(codes('Control+Alt+P',false),[17,18,80]);
 assert.deepEqual(codes('F24',false),[135]);
});
test('plain and combined punctuation hold, release, toggle and unregister like other shortcuts',()=>{
 const {action,press,up,events,registered}=fixture();
 action.set({peek:'[',toggle:'Control+Alt+\\'});
 press('[');press('[');up('[');press('Control+Alt+\\');up('Control+Alt+\\');
 assert.deepEqual(events,['show','hide','toggle']);
 assert.equal(action.available(']'),true);
 assert.deepEqual([...registered.keys()],['[','Control+Alt+\\']);
 action.dispose();assert.equal(registered.size,0);
});

// main.cjs suspends, restores the saved pair, then resumes when the desktop opens.
function startup(saved,busyKeys,options){
 const f=fixture(options);
 for(const key of busyKeys)f.busy.add(key);
 f.action.suspend();f.action.restore(saved);
 assert.equal(f.registered.size,0,'Nothing is claimed while suspended');
 f.action.resume();
 return f;
}
for(const [blocked,working] of [['peek','toggle'],['toggle','peek']]){
 test('startup with '+blocked+' unavailable keeps the other shortcut and retries both on the next resume',()=>{
  const {action,busy,registered,notices,press,up,events}=startup(bindings,[bindings[blocked]]);
  assert.deepEqual([...registered.keys()],[bindings[working]]);
  press(bindings[working]);up(bindings[working]);
  assert.deepEqual(events,working==='peek'?['show','hide']:['toggle']);
  assert.equal(notices.length,1);
  assert.ok(notices[0].includes(label(bindings[blocked]))&&!notices[0].includes(label(bindings[working])));
  action.suspend();action.resume();
  assert.equal(notices.length,1,'An unchanged conflict is not announced again');
  busy.clear();action.suspend();action.resume();
  assert.deepEqual([...registered.keys()].sort(),Object.values(bindings).sort());
  assert.equal(notices.at(-1),'','A successful retry clears the conflict');
 });
}
test('a startup conflict names each key, action, possible reason and recovery',()=>{
 const pair={peek:'Control+Alt+[',toggle:'\\'};
 const {notices}=startup(pair,Object.values(pair));
 assert.equal(notices.length,1);
 assert.match(notices[0],/^Ctrl\+Alt\+\[ for “Hold to peek” and \\ for “Press to toggle” are unavailable\. Windows refused them/);
 assert.match(notices[0],/possibly because another app is using them/);assert.match(notices[0],/Settings/);
 assert.match(startup(pair,[pair.peek],{mac:true}).notices[0],/^Ctrl\+Option\+\[ .*macOS/);
});
test('startup still refuses an invalid saved pair',()=>{
 const {action,registered}=fixture();action.suspend();
 assert.throws(()=>action.restore({peek:'F8',toggle:'F8'}),/both actions/);
 assert.throws(()=>action.restore({peek:'Alt+F4',toggle:'F9'}),/reserved/);
 action.resume();assert.equal(registered.size,0);
});
test('a refused save names the action and key, carries a fixed code and changes nothing',()=>{
 for(const suspended of [false,true])for(const [id,title] of [['peek','Hold to peek'],['toggle','Press to toggle']]){
  const {action,busy,registered}=fixture();action.set(bindings);
  if(suspended)action.suspend();
  busy.add('Control+Alt+\\');
  assert.throws(()=>action.set({peek:'F10',toggle:'F11',[id]:'Control+Alt+\\'}),error=>{
   assert.equal(error.code,'shortcut_'+id);
   assert.ok(error.userMessage.includes('Ctrl+Alt+\\ for “'+title+'”'));
   assert.match(error.userMessage,/possibly because another app.*Close.*save again.*different shortcut/);
   return true;
  });
  if(suspended){assert.equal(registered.size,0);action.resume()}
  assert.deepEqual([...registered.keys()].sort(),Object.values(bindings).sort());
 }
});
test('a successful save clears a startup conflict, while a refused one leaves it showing',()=>{
 const {action,busy,notices,registered}=startup(bindings,['F9']);
 busy.add('F10');
 assert.throws(()=>action.set({...bindings,toggle:'F10'}));
 assert.equal(notices.length,1);assert.deepEqual([...registered.keys()],[bindings.peek]);
 action.set({...bindings,toggle:'F11'});
 assert.equal(notices.at(-1),'');
 assert.deepEqual([...registered.keys()].sort(),[bindings.peek,'F11'].sort());
});
test('undoing a save restores a pair that still has a conflict instead of hiding the save error',()=>{
 for(const suspended of [false,true]){
  const {action,busy,notices,registered}=startup(bindings,['F9']);
  if(suspended)action.suspend();
  const undo=action.set({peek:'F10',toggle:'F11'});
  assert.doesNotThrow(undo);
  if(suspended){assert.equal(registered.size,0);action.resume()}
  assert.deepEqual([...registered.keys()],[bindings.peek]);
  assert.match(notices.at(-1),/F9/);
  busy.clear();action.suspend();action.resume();
  assert.equal(registered.size,2);assert.equal(notices.at(-1),'');
 }
});
test('startup with every key available reports no conflict',()=>{
 const {notices,registered}=startup(bindings,[]);
 assert.deepEqual(notices,[]);assert.equal(registered.size,2);
});

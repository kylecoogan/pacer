'use strict';
const modifiers=['Command','Control','Alt','Shift'];
const fn=/^F(?:[1-9]|1\d|2[0-4])$/;
const common={
 A:'Select all',C:'Copy',X:'Cut',V:'Paste',Q:'Quit',S:'Save',W:'Close tab',T:'New tab',
 N:'New window',F:'Find',P:'Print',Z:'Undo',Y:'Redo',R:'Reload',O:'Open',L:'the address bar',Space:'input switching'
};
// Saved as the literal character. Each entry lists what the key types alone and with Shift.
const marks={Backslash:['\\','|'],BracketLeft:['[','{'],BracketRight:[']','}']};
const literals=Object.values(marks).map(([key])=>key);
function label(value,mac=false){
 return value.split('+').map(k=>k==='Control'?'Ctrl':k==='Alt'&&mac?'Option':k==='Command'&&!mac?'Windows':k).join('+');
}
function alternative(key,mac){
 return (mac?'Command+Shift+':'Ctrl+Alt+')+key;
}
function heldKeys(e){
 return [e.metaKey&&'Command',e.ctrlKey&&'Control',e.altKey&&'Alt',e.shiftKey&&'Shift'].filter(Boolean);
}
function modifierHint(parts,mac=false){
 const held=label(parts.join('+'),mac);
 if(!mac&&parts.includes('Command'))return 'Pacer can’t use the Windows key. Hold Ctrl or Alt instead, then press a letter.';
 if(parts.length===1&&parts[0]==='Shift')return 'Shift alone changes what you type. Add Ctrl and press a letter, or try F8.';
 return 'Hold '+held+' and press a letter, number, Space, backslash or bracket.';
}
const punctuation={Semicolon:';',Comma:',',Period:'.',Slash:'/',Quote:"'",Minus:'-',Equal:'=',Backquote:'`'};
function unsupported(key,parts,mac){
 const example=alternative('P',mac);
 if(!key||key==='Unidentified')return 'Pacer couldn’t identify that key. Try F8 or '+example+'.';
 const name=k=>label([...parts,k].join('+'),mac);
 if(/^Numpad\d$/.test(key))return name('Numpad '+key.at(-1))+' uses the number pad. Use '+key.at(-1)+' above the letters with '+(mac?'Option':'Alt')+'.';
 if(/^Arrow(Up|Left|Right|Down)$/.test(key))return name(key.slice(5))+' uses an arrow key, which Pacer doesn’t support. Try '+example+'.';
 if(Object.hasOwn(punctuation,key))return name(punctuation[key])+' is unsupported punctuation. Try F8, backslash or a bracket key.';
 if(key==='Backspace'||key==='Delete')return name(key)+' can’t be a shortcut. Use Clear to remove a shortcut, or try F8.';
 if(/^F\d+$/.test(key))return name(key)+' is outside the supported range. Use F1 to F'+(mac?'20':'24')+'.';
 if(key==='Fn'||key==='FnLock')return 'Your keyboard handles Fn. Try F8, or hold Fn while pressing F8.';
 const friendly=/^[a-zA-Z0-9]{1,24}$/.test(key)?key.replace(/([a-z])([A-Z])/g,'$1 $2'):'this key';
 return 'Pacer can’t use '+name(friendly)+'. Try F8 or '+example+'.';
}
function normalize(value,mac=false){
 if(value==null||value==='')return '';
 if(typeof value!=='string'||value.length>44)throw Error('Choose a keyboard shortcut.');
 const pieces=value.split('+'),key=pieces.pop();
 if(pieces.some((p,i)=>!modifiers.includes(p)||pieces.indexOf(p)!==i))throw Error('Use each modifier once. Try '+alternative('P',mac)+'.');
 if(!fn.test(key)&&!literals.includes(key)&&!/^(?:[A-Z0-9]|Space)$/.test(key))throw Error(unsupported(key,pieces,mac));
 if(!mac&&pieces.includes('Command'))throw Error(label(value,mac)+' uses the Windows key. Try '+alternative(key,mac)+' instead.');
 if(mac&&/^F2[1-4]$/.test(key))throw Error(key+' is unavailable in Pacer on Mac. Choose F1 through F20.');
 // The three literal keys may stand alone; the recorder asks for confirmation first.
 // With only Shift they would take over typing | { and }.
 const alone=fn.test(key)||literals.includes(key)&&!pieces.length;
 if(!alone&&!pieces.some(k=>k!=='Shift')){
  throw Error(label(value,mac)+' is used for typing. Try '+alternative(key,mac)+' or press F8 by itself.');
 }
 const combo=[...modifiers.filter(k=>pieces.includes(k)),key].join('+');
 if(combo==='Alt+F4')throw Error(mac?'Pacer reserves Option+F4. Try F8.':'Alt+F4 is reserved for closing windows. Try F8.');
 if(pieces.length===1&&['Control','Command'].includes(pieces[0])&&Object.hasOwn(common,key)){
  throw Error('Pacer keeps '+label(combo,mac)+' free for '+common[key]+'. Try '+alternative(key,mac)+'.');
 }
 return combo;
}
function fromKey(e,mac=false){
 const parts=heldKeys(e);
 if(e.key==='AltGraph'||e.getModifierState?.('AltGraph'))throw Error('AltGr types special characters. Try Ctrl and the left Alt key with P.');
 if(/^(?:Control|Alt|Shift|Meta)(?:Left|Right)$/.test(e.code)&&parts.length)throw Error(modifierHint(parts,mac));
 if(Object.hasOwn(marks,e.code)){
  // Windows registers these by US position. Refuse a layout that puts another
  // character here, or Pacer would claim a different key than the one pressed.
  const typed=e.key==='Dead'||[...(e.key||'')].length===1;
  if(!mac&&typed&&!marks[e.code].includes(e.key))throw Error('Your keyboard layout uses that key for '+(e.key==='Dead'?'an accent':e.key)+', which Pacer can’t use. Try F8 or '+alternative('P',mac)+'.');
  return normalize([...parts,marks[e.code][0]].join('+'),mac);
 }
 const key=e.code?.replace(/^(?:Key(?=[A-Z]$)|Digit(?=[0-9]$))/,'');
 if(!key)throw Error(unsupported('',parts,mac));
 return normalize([...parts,key].join('+'),mac);
}
function validate(value,mac=false){
 const peek=normalize(value?.peek,mac),toggle=normalize(value?.toggle,mac);
 if(peek&&peek===toggle)throw Error(label(peek,mac)+' is assigned to both actions. Choose a different shortcut for one of them.');
 return {peek,toggle};
}
const actionNames={peek:'Hold to peek',toggle:'Press to toggle'};
function refused(entries,mac,recovery){
 const list=entries.map(([action,key])=>label(key,mac)+' for “'+actionNames[action]+'”').join(' and ');
 const many=entries.length>1,them=many?'them':'it';
 return list+(many?' are':' is')+' unavailable. '+(mac?'macOS':'Windows')+' refused '+them+', possibly because another app is using '+them+'. '+recovery;
}
// onConflict receives the current problem with the saved keys, or '' once they all work.
function controller({os,watch,show,hide,toggle,mac=false,onError=()=>{},onConflict=()=>{}}){
 const registered=new Map(),pressed=new Map();
 let keys=validate({}),paused=false,showing=false,conflict='';
 function finish(){
  if(showing){showing=false;hide()}
 }
 function release(key){
  const cancel=pressed.get(key);
  pressed.delete(key);
  cancel?.();
  if(key===keys.peek)finish();
 }
 function down(key){
  if(paused||pressed.has(key)||!registered.has(key))return;
  try{
   pressed.set(key,watch(key,failed=>{
    release(key);
    if(failed)onError('Couldn’t detect key release. Check your shortcut settings.');
   }));
   if(key===keys.peek){showing=true;show()}
   else{finish();toggle()}
  }catch{release(key);onError('Unable to open Pacer. Try again.')}
 }
 function remove(){
  for(const key of [...pressed.keys()])release(key);
  for(const key of registered.keys())os.unregister(key);
  registered.clear();
 }
 function add(key){
  if(!key||registered.has(key))return true;
  try{
   if(!os.register(key,()=>down(key)))return false;
   registered.set(key,true);
   return true;
  }catch{return false}
 }
 function available(input){
  const key=normalize(input,mac);
  if(!key||registered.has(key))return true;
  if(!add(key))return false;
  os.unregister(key);registered.delete(key);return true;
 }
 function report(message){
  if(message===conflict)return;
  conflict=message;
  onConflict(message);
 }
 function resume(){
  paused=false;
  const failed=Object.entries(keys).filter(([,key])=>!add(key));
  report(failed.length?refused(failed,mac,'Close that app, then open and close Settings to try again, or choose a different shortcut there.'):'');
 }
 // Keeps both saved keys even if one is unavailable, so every resume retries
 // them. Only an invalid pair throws. New choices go through set instead.
 function restore(value){
  const next=validate(value,mac);
  for(const key of [...pressed.keys()])release(key);
  for(const key of [...registered.keys()]){
   if(!Object.values(next).includes(key)){os.unregister(key);registered.delete(key)}
  }
  keys=next;
  if(!paused)resume();
 }
 function suspend(){paused=true;remove()}
 function set(value){
  const next=validate(value,mac),before=keys;
  if(next.peek===before.peek&&next.toggle===before.toggle&&!paused&&Object.values(next).filter(Boolean).every(k=>registered.has(k)))return ()=>{};
  // Register new combinations before releasing existing ones. Failed saves
  // leave the user's previous keys in place.
  const acquired=[];
  for(const [action,key] of Object.entries(next)){
   if(!key||registered.has(key))continue;
   if(!add(key)){
    for(const temp of acquired){os.unregister(temp);registered.delete(temp)}
    const error=new Error(refused([[action,key]],mac,'Close that app and save again, or choose a different shortcut.'));
    error.userMessage=error.message;
    error.code='shortcut_'+action;
    throw error;
   }
   acquired.push(key);
  }
  for(const key of [...pressed.keys()])release(key);
  for(const key of registered.keys()){
   if(paused||!Object.values(next).includes(key)){os.unregister(key);registered.delete(key)}
  }
  keys=next;
  report('');
  return ()=>restore(before);
 }
 return {set,restore,available,suspend,resume,dispose:suspend,cancelPress(){for(const key of [...pressed.keys()])release(key)}};
}
module.exports={normalize,fromKey,validate,controller,label,heldKeys,modifierHint,literals};

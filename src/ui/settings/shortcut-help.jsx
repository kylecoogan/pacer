import React,{useRef,useLayoutEffect} from 'react';
import {label,literals} from '../../settings/shortcuts.cjs';

export const punctuation=literals;
export const alone=key=>punctuation.includes(key);
export const protectedCombo=(key,mac)=>(mac?'Command+Alt+':'Control+Alt+')+key;
const keyNames={'[':'Left bracket',']':'Right bracket','\\':'Backslash'};
export function keyName(key){
 return alone(key)?key+' · '+keyNames[key]:key;
}
export function allowed(mac){
 return 'Press F8 by itself, or hold '+(mac?'Command, Ctrl or Option':'Ctrl or Alt')+' and press a letter, number or Space. Backslash and brackets also work.';
}
export function typingNote(key){
 return 'Using '+key+' alone stops you from typing it in other apps while Pacer runs.';
}
export function SingleKeyPrompt({symbol,mac,choose,cancel,blocked}){
 const modified=protectedCombo(symbol,mac);
 const prompt=useRef(null);
 useLayoutEffect(()=>{prompt.current?.scrollIntoView({block:'nearest',inline:'nearest'})},[symbol]);
 return <div className="single-key-prompt" ref={prompt}>
  <p role="status" className="attention">{typingNote(symbol)} {modified===blocked?'Add Ctrl or '+(mac?'Option':'Alt')+' to keep typing it.':'Add '+label(modified,mac).split('+').slice(0,-1).join('+')+' to keep typing it.'}</p>
  <div className="key-decisions">
   {modified!==blocked&&<button type="button" className="secondary" data-use="modified" onClick={()=>choose(modified)}>Use {label(modified,mac)}</button>}
   <button type="button" className="secondary" data-use="alone" onClick={()=>choose(symbol)}>Use {symbol} alone</button>
   <button type="button" className="secondary" data-use="cancel" onClick={cancel}>Cancel</button>
  </div>
 </div>;
}

const modNames={Command:'Cmd',Control:'Ctrl',Alt:'Alt',Shift:'Shift'};
export function KeyChooser({id,title,binding,mac,update,phone=false}){
 const modifiers=Object.keys(modNames).filter(k=>mac||k!=='Command');
 const functions=Array.from({length:mac?20:24},(_,i)=>'F'+(i+1));
 const parts=binding.split('+'),key=parts.pop();
 const setKey=next=>update(next?[...parts,next].join('+'):'');
 const options=keys=>keys.map(k=><option value={k} key={k}>{keyName(k)}</option>);
 return <>
  <label>Key<select autoFocus={!phone} aria-label={title+' key'} value={key} id={id+'-key'} onChange={e=>setKey(e.target.value)}>
   <option value="">{phone?'Off':'Choose a key'}</option>
   <optgroup label="Symbols">{options(punctuation)}</optgroup>
   <optgroup label="Function keys">{options(functions)}</optgroup>
   <optgroup label="Letters, numbers and Space">{options([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789','Space'])}</optgroup>
  </select></label>
  {key&&<div className="key-modifiers" role="group" aria-label={title+' modifiers'}>
   {modifiers.map(mod=><button type="button" key={mod} id={id+'-'+mod} aria-pressed={parts.includes(mod)}
    onClick={()=>update([...modifiers.filter(m=>m===mod?!parts.includes(m):parts.includes(m)),key].join('+'))}>
    {mac&&mod==='Alt'?'Option':modNames[mod]}</button>)}
  </div>}
 </>;
}

import React,{useState,useRef,useEffect,useLayoutEffect} from 'react';
import {Eye,Keyboard,Maximize2,X,Check,MousePointerClick,ChevronRight} from 'lucide-react';
import {fromKey,label,heldKeys,modifierHint,normalize} from '../../settings/shortcuts.cjs';
import {allowed,alone,KeyChooser,SingleKeyPrompt,typingNote,keyName} from './shortcut-help.jsx';
import {Brand,IconButton} from '../shared/shared.jsx';
import './shortcuts.css';
const actions=[['peek','Hold to peek','Show the dashboard while you hold the keys. Release to return.',Eye],
 ['toggle','Press to toggle','Press once to open the dashboard. Press again to close it.',Maximize2]];
const spoken=(binding,mac)=>binding.split('+').map(k=>keyName(label(k,mac))).join(' ');
export function Keycaps({binding,mac}){
 const labels=mac?{Command:'⌘',Control:'⌃',Alt:'⌥',Shift:'⇧'}:{Control:'Ctrl'};
 return <span className="caps">{binding.split('+').map(k=><kbd key={k}>{labels[k]||k}</kbd>)}</span>;
}
function Demo({mode,testing,bindings,mac,only}){
 const active=mode!=='idle';
 const ready=only?!!bindings[only]:!!(bindings.peek||bindings.toggle);
 return <div className="key-demo" data-try={mode} data-testing={testing}>
  <div className="sample-desktop" aria-hidden="true">
   <div className="editor-art"><div/><div/><div/><div/><div/><div/><div/></div>
   <div className="pacer-art"><Brand/>
    <div className="art-dials">{['Codex','Claude','Gemini'].map((name,i)=><svg data-brand={name} key={name} viewBox="0 0 64 54">
     <path className="track" d="M14 48a25 25 0 1 1 36 0"/>
     <path className="fill" d="M14 48a25 25 0 1 1 36 0" pathLength="100" strokeDasharray={[76,46,62][i]+' 100'}/>
    </svg>)}</div>
    <div className="art-lines"/>
   </div>
  </div>
  <div className="try-copy" aria-live="polite">
   <strong>{active?mode==='peek'?'Peeking at Pacer':'Dashboard open':testing?(only?'Try your shortcut':'Try your shortcuts'):!ready?'See how it works':only?'Try it here':'Try them here'}</strong>
   <p>{mode==='peek'?'Release the keys to return to your work.':mode==='toggle'?'Press the shortcut again to close the dashboard.':testing?'Press a shortcut to see what it does. Escape ends the test.':!ready?'Record a shortcut, then test it here.':only?'Test it in this window before using it across your desktop.':'Test your shortcuts in this window before using them across your desktop.'}</p>
   {active&&bindings[mode]&&<Keycaps binding={bindings[mode]} mac={mac}/>}
  </div>
 </div>;
}
export function ShortcutSettings({value,change,mac,busy,call,preview,only}){
 const [record,setRecord]=useState(null),[message,announce]=useState(''),[failed,warn]=useState(false);
 const [testing,start]=useState(false),[mode,show]=useState('idle'),[modifiers,setMods]=useState([]);
 const [choice,setChoice]=useState(null);
 const picking=choice!==null;
 const [pending,confirm]=useState(null),[last,target]=useState(null);
 const ticket=useRef(0),pressed=useRef(null),progress=useRef('idle');
 const restoreFocus=useRef(null);
 useLayoutEffect(()=>{
  if(!restoreFocus.current||record)return;
  document.getElementById('record-'+restoreFocus.current)?.focus({preventScroll:true});
  restoreFocus.current=null;
 },[record]);
 const other=record==='peek'?'toggle':'peek';
 const titleFor=kind=>actions.find(a=>a[0]===kind)[1];
 const suggestion=(combo)=>['F8','F9',mac?'Command+Shift+P':'Control+Alt+P','F7'].find(k=>k!==combo&&k!==value[other]&&k!==value[record]);
 function reset(){
  ticket.current++;progress.current='idle';setRecord(null);busy(false);start(false);show('idle');pressed.current=null;setMods([]);confirm(null);setChoice(null);
 }
 function feedback(text,error=false){announce(text);warn(error)}
 function stop(){if(picking||pending)restoreFocus.current=record;reset();target(null);feedback('')}
 function focusAction(){document.getElementById('record-'+record)?.focus({preventScroll:true})}
 function capture(key){
  reset();target(key);feedback('');setRecord(key);busy(true);
 }
 function pick(key){
  capture(key);setChoice(value[key]||'');
 }
 function draft(next){
  ticket.current++;setChoice(next);feedback('');
  if(!next)return;
  try{normalize(next,mac)}catch(error){feedback(error.message,true)}
 }
 function submitChoice(){
  try{check(normalize(choice,mac))}catch(error){reject(error.message)}
 }
 function clear(key){
  reset();target(key);change({...value,[key]:''});feedback(preview?'Removed in this preview.':only?'Shortcut removed.':'Shortcut removed. Save changes to apply.');
 }
 function reject(text){
  ticket.current++;progress.current='retry';confirm(null);feedback(text,true);
 }
 function check(combo,accepted=false){
  if(combo===value[other]){
   reject(label(combo,mac)+' already runs “'+titleFor(other)+'”. Try '+label(suggestion(combo),mac)+' for this action.');
   return;
  }
  if(alone(combo)&&!accepted&&value[record]!==combo){
   ticket.current++;progress.current='confirm';setMods([]);feedback('');confirm(combo);return;
  }
  confirm(null);
  const request=++ticket.current,display=label(combo,mac);
  progress.current='checking';setMods([]);feedback('Checking '+display+'…');
  call('key-test',combo).then(ok=>{
   if(request!==ticket.current)return;
   if(!ok){
    reject(display+' is unavailable. '+(mac?'macOS':'Windows')+' or another app may be using it. Try '+label(suggestion(combo),mac)+'.');
    return;
   }
   if(picking)restoreFocus.current=record;
   reset();change({...value,[record]:combo});
   feedback(preview?'Ready to try here. Nothing will change outside this preview.':only?'Shortcut ready. Test it here or continue.':display+' is ready. Test it or save your changes.');
  }).catch(()=>{if(request===ticket.current)reject('Pacer couldn’t check '+display+'. Press the keys again to retry.')});
 }
 function tryBinding(combo,code){
  if(only&&combo!==value[only]){feedback('Press '+label(value[only],mac)+' to try this shortcut.',true);return}
  if(combo===value.toggle){feedback('');pressed.current=null;show(m=>m==='toggle'?'idle':'toggle')}
  else if(combo===value.peek&&mode!=='toggle'){feedback('');pressed.current=code;show('peek')}
  else if(combo!==value.peek){
   const choices=[...new Set(Object.values(value).filter(Boolean))].map(k=>label(k,mac)).join(' or ');
   feedback(label(combo,mac)+' isn’t assigned here. Try '+choices+'.',true);
  }
 }
 useEffect(()=>()=>{ticket.current++;busy(false)},[]);
 useEffect(()=>{
  if(!record&&!testing)return;
  function blurred(){
   if(picking)return;
   reset();target(record);
   feedback(record?'Recording stopped when Pacer lost focus. If another app opened, use Choose keys to check the shortcut.':'Test stopped when Pacer lost focus.');
  }
  function keydown(e){
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();stop();return}
   if(picking)return;
   if(pending&&(e.key==='Tab'||e.key==='Enter'||e.key===' '))return;
   if(e.key==='Tab'){stop();return}
   e.preventDefault();e.stopPropagation();
   if(e.repeat||e.isComposing)return;
   if(['Alt','Control','Shift','Meta'].includes(e.key)){
    if(!record)return;
    const parts=heldKeys(e);
    ticket.current++;confirm(null);setMods(parts);progress.current='holding';
    feedback(modifierHint(parts,mac),!mac&&e.metaKey);return;
   }
   let combo;
   try{combo=fromKey(e,mac)}catch(err){
    if(record)reject(err.message);else feedback(err.message,true);
    return;
   }
   if(testing)tryBinding(combo,e.code);
   else check(combo);
  }
  function keyup(e){
   if(record&&!picking){
    const parts=heldKeys(e);
    setMods(parts);
    if(progress.current==='holding'){
     if(parts.length)feedback(modifierHint(parts,mac),!mac&&e.metaKey);
     else {
      progress.current='retry';
      feedback('Pacer only received the key you held. Press another key before you let go. If you did, try Choose keys.',true);
     }
    }
   }
   if(testing&&pressed.current&&(e.code===pressed.current||['Alt','Control','Shift','Meta'].includes(e.key))){
    pressed.current=null;show('idle');
   }
  }
  window.addEventListener('keydown',keydown,true);window.addEventListener('keyup',keyup,true);window.addEventListener('blur',blurred);
  return ()=>{window.removeEventListener('keydown',keydown,true);window.removeEventListener('keyup',keyup,true);window.removeEventListener('blur',blurred)};
 },[record,testing,mode,value,pending,picking]);
 const buttons=(key,title)=>{
  const listening=record===key;
  if(listening&&picking&&!pending)return <div className="keyboard-chooser">
   <KeyChooser id={key} title={title} mac={mac} binding={choice} update={draft}/>
   <div className="key-decisions">
    <button type="button" className="secondary" id={'check-'+key} disabled={!choice} onClick={submitChoice}>
      {choice?'Check '+label(choice,mac):'Check shortcut'}
    </button>
    <button type="button" className="secondary" onClick={stop}>Cancel</button>
   </div>
  </div>;
  const name=value[key]&&!listening?'Change '+title.toLowerCase()+' shortcut, currently '+spoken(value[key],mac):'Record '+title.toLowerCase()+' shortcut';
  return <div className="key-buttons">
   <button type="button" id={'record-'+key} aria-label={name} aria-pressed={listening} aria-describedby={pending||last&&last!==key?undefined:'key-message'} className="secondary record" onClick={()=>capture(key)}>
    {listening?pending?<Keycaps binding={pending} mac={mac}/>:modifiers.length?<Keycaps binding={modifiers.join('+')} mac={mac}/>:<><i/>Press keys…</>:value[key]?<Keycaps binding={value[key]} mac={mac}/>:<><Keyboard/>Record shortcut</>}
   </button>
   {!listening&&value[key]&&<IconButton id={'clear-'+key} label={'Clear '+title.toLowerCase()+' shortcut'} icon={X} onClick={()=>clear(key)}/>}
   {!(listening&&pending)&&<button type="button" id={'choose-'+key} className="choose-keys secondary" aria-label={'Choose keys for '+title.toLowerCase()} onClick={()=>pick(key)}>Choose keys</button>}
   {listening&&!pending&&<button type="button" className="secondary stop-recording" onClick={()=>{focusAction();stop()}}>Stop</button>}
  </div>;
 };
 const status=pending?<SingleKeyPrompt symbol={pending} mac={mac} blocked={value[other]} choose={combo=>{focusAction();check(combo,true)}} cancel={()=>{focusAction();stop()}}/>:
  <div id="key-message" className={failed?'attention':'muted'} role="status" aria-atomic="true">
   {message||(picking?'Choose a key, add any other keys you’ll hold, then check availability.':record?allowed(mac)+' Esc cancels.':testing?'Try a recorded shortcut. Press Esc to finish.':allowed(mac))}
   {record&&!failed&&!message&&!picking&&<span className="retry-keys">Nothing appearing? Another app may have the shortcut. Try Choose keys.</span>}
   {record&&failed&&!picking&&<span className="retry-keys">Listening for another shortcut. Esc cancels.</span>}
  </div>;
 const note=key=>!record&&alone(value[key])&&<p className="key-typing-note">{typingNote(value[key])}</p>;
 const testButton=<button type="button" className="secondary" id="try-keys" disabled={!!record||(only?!value[only]:!value.peek&&!value.toggle)} aria-pressed={testing} onClick={()=>{stop();start(!testing)}}>
    {testing?<><Check/>Finish test</>:<><MousePointerClick/>{only?'Test shortcut':'Test shortcuts'}</>}
   </button>;
 if(only){
  const action=actions.find(([key])=>only===key);
  return <>
   <div className="step-content key-choice">
    {buttons(only,action[1])}{note(only)}
    {status}
    {value[only]&&testButton}
   </div>
   <div className="step-art shortcut-art">
    <Demo {...{mode,testing,bindings:value,mac,only}}/>
   </div>
  </>;
 }
 return <>
  <div className="setup-heading"><h1 tabIndex={-1}>Dashboard shortcuts</h1><p>Bring Pacer up from any app. Choose either shortcut, both, or leave them off.</p></div>
  <section className="shortcut-list">
   {actions.map(([key,title,description,Icon])=><div key={key} className="key-row" data-record={record===key} data-held={mode===key}>
    <div className="key-glyph"><Icon/></div>
    <div><h2>{title}</h2><p className="intro">{description}</p></div>
    {buttons(key,title)}{note(key)}
    {last===key&&status}
   </div>)}
   {!last&&status}
  </section>
  <section className="test-keys" aria-label="Try shortcuts">
   <Demo {...{mode,testing,bindings:value,mac}}/>
   {testButton}
  </section>
 </>;
}

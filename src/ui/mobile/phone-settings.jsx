import React,{useState,useEffect} from 'react';
import {LoaderCircle} from 'lucide-react';
import {Settings} from '../settings/settings.jsx';
import {BackToSettings} from '../shared/shared.jsx';
import {validate,normalize,label} from '../../settings/shortcuts.cjs';
import {alone,KeyChooser,SingleKeyPrompt,typingNote} from '../settings/shortcut-help.jsx';
import './phone-settings.css';

const messages={
 view:'Display settings changed. Reopen this view and try again.',
 offline:'Reconnect to your computer and try again.',
 unavailable:'Couldn’t reach Pacer. Check your computer before trying again.',
 readonly:'This browser has read-only access. Allow controls on your computer.',
 conflict:'Settings changed on another screen. Choose Cancel, then reopen Computer settings to load the latest version.',
 editing:'Close Settings on your computer, then save again.',
 shortcut:'Your computer couldn’t register the shortcut. Another app may be using it. Try a different key.',
 agent_links:'Couldn’t update agent links. Check the agent profiles on your computer.',
 busy:'Pacer is busy. Try again in a moment.',
 interrupted:'Your providers changed during the refresh. Try again.',
 invalid:'Check the provider, pace and agent choices and try again.',
 timeout:'Your computer hasn’t confirmed the change. Check Pacer before trying again.',
 save:'Couldn’t save. Check the settings on your computer and try again.',
 unpaired:'Pair this browser again on your computer.'
};
export const message=code=>messages[code]||messages.unavailable;
function TouchShortcuts({value,mac,change,warn,busy}){
 const [pending,confirm]=useState(null);
 useEffect(()=>()=>busy(false),[busy]);
 function finish(){busy(false);confirm(null)}
 function update(name,next,approved=false){
  if(!approved&&alone(next)&&value[name]!==next){busy(true);confirm({name,next});return}
  finish();
  const both={...value,[name]:next};
  change(both);
  try{validate(both,mac);warn('')}catch(error){warn(error.message)}
 }
 return <>
  <div className="setup-heading"><h1 tabIndex={-1}>Shortcuts</h1><p>Choose the keys you’ll press on your {mac?'Mac':'PC'}. Use a function key by itself. For letters, numbers or Space, add {mac?'Command, Ctrl or Option':'Ctrl or Alt'}.</p></div>
  {[['peek','Hold to peek','Release the keys to go back to your work.'],['toggle','Press to toggle','Press once to open the dashboard and again to close it.']].map(([id,title,description])=>{
   const asking=pending?.name===id;
   const binding=asking?pending.next:value[id],key=binding.split('+').at(-1);
   const other=id==='peek'?'toggle':'peek';
   let reason='';
   if(!asking&&key){
    try{normalize(value[id],mac)}catch(error){reason=error.message}
    if(value[id]===value[other])reason='This shortcut already belongs to the other action. Change either one.';
   }
   return <section key={id} className="phone-keys">
    <h2>{title}</h2><p className="intro">{description}</p>
    <KeyChooser id={id} title={title} mac={mac} binding={binding} phone update={next=>update(id,next)}/>
    {asking?<SingleKeyPrompt symbol={key} mac={mac} blocked={value[other]} choose={combo=>update(id,combo,true)} cancel={finish}/>:
     reason?<p role="status" className="attention">{reason}</p>:alone(value[id])&&<p className="key-typing-note">{typingNote(value[id])}</p>}
   </section>;
  })}
 </>;
}

// Stays mounted but inactive while the reader visits another settings page, so
// edits live only in memory. onBack gets null when there is no form to keep.
export function PhoneSettings({client,exit,onBack,active}){
 const [data,load]=useState(null),[attempt,retry]=useState(0);
 useEffect(()=>{
  let live=true;client.getSettings().then(result=>{if(live)load(result)});
  return ()=>{live=false};
 },[client,attempt]);
 if(!data||data.error)return <main className="fetch-settings">
  <header className="line"><BackToSettings onClick={()=>onBack(null)}/><button type="button" className="to-dashboard" onClick={()=>exit()}>Dashboard</button></header>
  <h1>Computer settings</h1>
  {!data?<p role="status"><LoaderCircle className="spin"/>Getting your settings…</p>:<>
   <p role="alert">{message(data.error)}</p>
   <button type="button" className="secondary" onClick={()=>{load(null);retry(n=>n+1)}}>Try again</button>
  </>}
 </main>;
 const initial={...data.settings,completed:true,agentInfo:data.agentInfo,platform:data.platform};
 async function call(method,input){
  if(method==='cancel'){exit();return}
  if(method==='check'||method==='connect'||method==='detect')return (await client.check(input,method==='connect')).state||'failed';
  if(method==='save'){
   const agents={...input.agents,allowed:input.agents.allowed.filter(n=>input.providers.includes(n))};
   const result=await client.save({...input,agents},data.revision);
   if(result.saved){exit('Saved on your computer.');return result}
   if(result.error==='shortcut_peek'||result.error==='shortcut_toggle'){
    const peek=result.error==='shortcut_peek',key=label(input.shortcuts[peek?'peek':'toggle'],initial.platform==='darwin');
    return {error:key+' is unavailable for '+(peek?'Hold to peek':'Press to toggle')+'. Another app may be using it. Choose a different shortcut.'};
   }
   return {error:message(result.error)};
  }
  throw Error('Unavailable on a phone.');
 }
 return <Settings {...{initial,call,onBack,active}} embedded phone shortcutEditor={TouchShortcuts}/>;
}

export function ComputerDisplay({client}){
 const [state,set]=useState(null),[busy,wait]=useState(false),[problem,warn]=useState('');
 const inflight=React.useRef(false);
 async function apply(edit){
  if(inflight.current)return;
  inflight.current=true;wait(true);warn('');
  try{
   const result=await client.windowControl(edit);
   if(result.error)warn(message(result.error));
   else set(result);
  }finally{wait(false);inflight.current=false}
 }
 useEffect(()=>{apply({})},[client]);
 const select=(key,id,label,options,decode=s=>s)=><label>{label}
  <select id={id} disabled={busy} value={state[key]??''} onChange={e=>apply({[key]:decode(e.target.value)})}>
   {options.map(([key,label])=><option value={key} key={key}>{label}</option>)}
  </select>
 </label>;
 return <div className="phone-display">
  <p>These controls change the Pacer window on your computer immediately. Your phone keeps its own layout and theme.</p>
  {state&&<>
   {select('mode','desktop-mode','View',[['fullscreen','Full screen'],['window','Window'],['horizontal','Horizontal strip'],['vertical','Vertical column']])}
   {state.count>1&&select('display','desktop-monitor','Monitor',Array.from({length:state.count},(_,i)=>[i+1,'Display '+(i+1)]),Number)}
   {select('theme','desktop-theme','Dashboard theme',[['light','Light'],['dark','Dark']])}
   {!['fullscreen','window'].includes(state.mode)&&<label className="line">Keep above other apps<input type="checkbox" checked={state.pin} disabled={busy} onChange={e=>apply({pin:e.target.checked})}/></label>}
   {state.mode==='horizontal'&&<>
    {select('height','desktop-height','Strip height',[['','Match taskbar'],...[40,44,48,56,64,72,80].map(n=>[n,n+' px'])],v=>v?Number(v):null)}
    <div className="line"><button className="secondary" type="button" disabled={busy} onClick={()=>apply({position:'above'})}>Above taskbar</button>
     {state.pin&&<button className="secondary" type="button" disabled={busy} onClick={()=>apply({position:'over'})}>Over taskbar</button>}</div>
   </>}
  </>}
  <p role="status">{busy?'Checking your computer…':problem}</p>
  {problem&&<button className="secondary" type="button" onClick={()=>apply({})}>Reload display settings</button>}
 </div>
}

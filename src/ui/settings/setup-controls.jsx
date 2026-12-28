import React,{useState} from 'react';
import {Check,CheckCircle2,CircleAlert,ExternalLink,LoaderCircle,Plug,SlidersVertical} from 'lucide-react';
import {Name,names} from '../shared/shared.jsx';
const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const tools={Codex:'Codex CLI',Claude:'Claude Code',Gemini:'Antigravity CLI'};
export const hour=h=>h===24?'Midnight':(h%12||12)+':00 '+(h<12?'AM':'PM');
const even=Array(7).fill(1),weekdays=[0,1,1,1,1,1,0],light=[.5,1,1,1,1,1,.5];
export const presets=[['even','Even split',even],['weekdays','Weekdays',weekdays],['lighter','Light weekends',light]];
const detectLabel=(name,status)=>{
 const tool=tools[name];
 return ({
  checking:'Looking for '+tool+'…',connecting:'Checking your account…',detected:tool+' found. Connect to verify usage.',
  connected:'Connected · Usage verified',missing:'Connect with your '+tool+' sign-in.',unavailable:'Install '+tool+', then sign in and retry.',
  signin:name==='Gemini'?'Sign in to Antigravity with Google.':name==='Claude'?'Open Claude Code and run /login.':'Sign in to Codex CLI and try again.',
  paused:'Resume collection in the tray and retry.',stale:'Last reading is out of date. Refresh to confirm.',
  waiting:name==='Gemini'?'No weekly limit reported. Check your Google sign-in.':'Waiting for usage. Check your '+tool+' sign-in.',
  setup:'Finish setup in Claude Code, then check again.',
  login:name==='Claude'?'Answer Claude Code in Terminal, then check again.':'Finish signing in with Google, then check again.',failed:'Connection check failed. Try again.'
 })[status]||'No current reading. Try again.';
};
function ProviderRow({name,selected,choose,state,detect,help,login,preview,phone,mac}){
 const verified=state==='connected';
 const busy=state==='checking'||state==='connecting';
 const missing=state==='unavailable',newConnection=['missing','detected'].includes(state);
 const icon=busy?<LoaderCircle className="spin"/>:verified?<CheckCircle2/>:newConnection?<Plug/>:<CircleAlert/>;
 const checkLabel=newConnection?'Connect':busy?'Checking':'Try again';
 return <div className="provider-row" data-active={selected} data-brand={name}>
  <label><input type="checkbox" aria-describedby={name+'-status'} id={name} checked={selected} onChange={e=>choose(name,e.target.checked)}/><Name name={name}/></label>
  <span role="status" id={name+'-status'} className="provider-status" data-state={state}>{icon}{preview?(verified?'Connected in preview':busy?'Checking…':'Try a connection'):detectLabel(name,state)}</span>
  <div className="connect-actions">
   {!phone&&!preview&&!verified&&!busy&&<button type="button" className="learn" onClick={()=>help(name)} aria-label={'Setup guide for '+name}>{missing?'Install guide':'Guide'}<ExternalLink/></button>}
   {!phone&&state==='signin'&&name==='Gemini'&&<button type="button" id="gemini-login" className="google secondary" onClick={()=>login(name)}>Sign in with Google</button>}
   {mac&&!phone&&!preview&&name==='Claude'&&['signin','setup'].includes(state)&&<button type="button" id="claude-login" className="secondary" onClick={()=>login(name)}>Open Claude Code</button>}
   {!verified&&<button type="button" className="secondary link-action" id={name+'-check'} disabled={busy} onClick={()=>detect(name,true)}
    aria-label={checkLabel+' '+name}>{checkLabel}</button>}
  </div>
 </div>;
}
export function Providers({providers,choose,states,detect,help,login,preview,mac=false,phone=false,guided=false}){
 return <section aria-labelledby={guided?"question":"providers-heading"} id="providers">
  {!guided&&<><div className="line"><h2 id="providers-heading">Which providers do you use?</h2>
   <span className="muted">{providers.length} selected</span></div>
  <p className="intro">{phone?'Choose what appears on both screens. Install tools or finish signing in on your computer.':'You can use one or more. Pacer reads usage locally using your existing sign-ins.'}</p></>}
  <div className="connection-list">
   {names.map(name=><ProviderRow key={name} name={name} selected={providers.includes(name)} state={states[name]} {...{choose,detect,help,login,preview,phone,mac}}/>)}
  </div>
 </section>;
}
export function Hours({schedule:s,revise,guided=false,zoneOnly=false}){
 const local=Intl.DateTimeFormat().resolvedOptions().timeZone;
 const zones=[...new Set([local,'UTC',s.timezone,...Intl.supportedValuesOf('timeZone')])];
 function change(e){revise({[e.target.name]:e.target.name==='timezone'?e.target.value:Number(e.target.value)})}
 return <section className="hours">
  {!zoneOnly&&!guided&&<><h2>When do you usually work?</h2>
  <p className="intro">Each day’s budget starts at the time you choose. Usage outside these hours still counts.</p></>}
  <div className="schedule">
   <label>Time zone<select id="zone" name="timezone" value={s.timezone} onChange={change}>{zones.map(z=><option value={z} key={z}>{z.replaceAll('_',' ')}{z===local?' (local)':''}</option>)}</select></label>
   {!zoneOnly&&['startHour','endHour'].map((key,index)=><label key={key}>{index?'End':'Start'}
    <select name={key} id={index?'end':'start'} value={s[key]} onChange={change}>{Array.from({length:24},(_,i)=><option key={i} value={i+index}>{hour(i+index)}</option>)}</select>
   </label>)}
  </div>
 </section>;
}
export function Distribution({weights,update,guided=false}){
 const [custom,expand]=useState(()=>!presets.some(([, ,values])=>weights.every((v,i)=>v===values[i])));
 const sum=weights.reduce((a,b)=>a+b,0);
 const options=[[0,'Off'],[.25,'¼ day'],[.5,'Half'],[.75,'¾ day'],[1,'Normal'],[1.25,'1¼ days'],[1.5,'1½ days'],[1.75,'1¾ days'],[2,'Double']];
 return <section className="week">
  <div className="line">{!guided&&<h2>Split your weekly budget</h2>}
   <div className={guided?'split-options':'segments'} aria-label="Budget presets" role="group">{presets.map(([id,text,values])=>
    <button type="button" key={id} id={id} aria-pressed={weights.every((w,i)=>w===values[i])} onClick={()=>{update([...values]);if(guided)expand(false)}}>{guided?<><span><strong>{id==='weekdays'?'Weekdays only':text}</strong><small>{({even:'All seven days get the same share.',weekdays:'Keep your budget for Monday to Friday.',lighter:'Give Saturday and Sunday half a share each.'})[id]}</small></span><Check aria-hidden="true"/></>:text}</button>)}</div>
  </div>
  <div className="week-actions line">{!guided&&<p className="intro">These shares adjust to what’s left before each provider resets.</p>}
   <button type="button" id="customize-days" aria-controls="days" aria-expanded={custom} onClick={()=>expand(!custom)}><SlidersVertical/>{custom?'Hide controls':'Customize days'}</button></div>
  <div className="day-row" id="days" hidden={guided&&!custom}>
   {[1,2,3,4,5,6,0].map(i=>{
    const d=days[i],share=sum?weights[i]*100/sum:0;
    return <label className="day" key={d} data-off={!weights[i]}>
     <span className="line">{d}<output id={'share-'+d}>{sum?Number(share.toFixed(1))+'%':'—'}</output></span>
     <span aria-hidden="true" className="day-track"><span style={{width:(sum?weights[i]*100/Math.max(...weights):0)+'%'}}/></span>
     <select hidden={!custom} id={'day-'+d} aria-label={d+' budget'} value={weights[i]} onChange={e=>update(weights.map((w,j)=>i===j?Number(e.target.value):w))}>
      {!options.some(([v])=>v===weights[i])&&<option value={weights[i]}>{weights[i]}×</option>}
      {options.map(([v,label])=><option key={v} value={v}>{label}</option>)}
     </select>
    </label>;
   })}
  </div>
 </section>;
}

import React,{useState,useMemo,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {Sun,Moon,Monitor,Settings2,Info,Smartphone,Minimize2,Maximize,AppWindow,RefreshCw,Bot,PlayCircle,Check,TriangleAlert} from 'lucide-react';
import {ScreenGuard,Brand,Modal,Name,IconButton} from '../shared/shared.jsx';
import {InlineSettings} from './inline-settings.jsx';
import {AccountCard,DailyPlan,BankedResets,paceNote} from './accounts.jsx';
import {HistoryChart} from './trends.jsx';
import {view,graphRows,percent,stamp,duration,refillNote} from '../orbit-model.cjs';
import ResetPanel from '../../usage/reset-panel.js';
import './orbit.css';
import {DuetDetails,DuetStatus} from './duet-status.jsx';
import './finish.css';

const action=name=>window.pacerStrip.action(name);
function Fact({label,value,note,start}){
 return <section className="fact" {...start}><div className="line"><h3>{label}</h3><b>{value}</b></div>{note&&<p>{note}</p>}</section>
}
// The model reports a rate per waking hour, or per scheduled day of N waking hours.
function steadyPace({amount,unit}){
 const day=/(normal )?(\d+) waking hours/.exec(unit);
 const span=!day?'an hour':(day[1]?'on a normal day':'a day')+(day[2]==='24'?'':' ('+day[2]+' hours)');
 return 'To use the rest by then, aim for about '+amount+'% of your weekly limit '+span+'.';
}
function Details({a,zone,check,settings,topic,now}){
 const m=a.model;
 const failed=check?.state==='error';
 // Open at whatever was selected on the dashboard.
 const start=key=>topic===key?{tabIndex:-1,'data-autofocus':true}:undefined;
 const resets=at=>'Resets '+stamp(at,zone)+(at>now?', in '+duration(at-now):'')+'.';
 const last=a.observed===null?'No successful reading':'Last successful reading '+stamp(a.observed,zone);
 const weekly=a.week!==null?percent(a.week)+' left':a.ended?'Reset pending':'Unavailable';
 const target=m.pace?.target;
 return <div className="detail-sheet" data-brand={a.name}>
  <p>{last}</p>
  {failed&&<p role="status" className="warning">{check.message}</p>}
  {(failed||!a.current)&&<div className="repair"><p>{a.current?'These are the last confirmed numbers. Check the connection, then refresh.':a.status==='signin'?'Sign in with the official app and check the connection again.':a.ended?'The old week is complete. The next reading will set the new balance.':'Current guidance is paused until a verified reading arrives.'}</p>
   <button type="button" className="secondary" onClick={()=>settings('usage')}>Connection settings</button></div>}
  {[a.session,{kind:'week'},a.fable].filter(Boolean).map(r=>r.kind==='week'?
   <Fact key="week" start={start('week')} label="Weekly limit" value={weekly} note={a.current?resets(a.expires)+' '+paceNote(a)+'.'+(a.graph.refill?' '+refillNote(a.graph.refill,zone):'')+(target?' '+steadyPace(target):''):a.previous!=null?'Last recorded balance was '+percent(a.previous)+'.':'Waiting for current usage.'}/>:
   <Fact key={r.kind} start={start(r.kind)} label={r.kind==='session'?'5-hour limit':'Fable weekly limit'} value={r.remaining===null?'Unavailable':percent(r.remaining)+' left'} note={r.remaining!=null?percent(100-r.remaining)+' used. '+resets(r.reset):r.expired?'Waiting for a new reading.':'No current reading.'}/>)}
  <Fact start={start('today')} label="Today’s budget" value={a.today==null?'Unavailable':a.allocated===0?'No time budgeted':percent(Math.abs(a.today))+(a.over?' over':' left')}
   note={a.allocated===0?'Usage outside your plan still counts against your week. You’ve used '+percent(a.used)+' of the week since the first reading.':a.today!==null?'Today’s share is '+percent(a.allocated)+' of your weekly limit. You’ve used '+percent(a.used)+(a.estimated?' since the first reading. This starting balance is estimated.':' today.')+(a.current&&m.dailyRate?' To stay within budget, aim for about '+m.dailyRate.amount+'% an hour.':''):a.graph.decreases?'Usage dropped without a new reset date. A new budget needs a verified starting point.':'The daily budget requires a current reading in this period.'}/>
  <DuetDetails account={a} now={now}/>
  {a.name!=='Gemini'&&<div className="bank-details" {...start('bank')}><h2>Banked resets</h2>
    <div dangerouslySetInnerHTML={{__html:ResetPanel.details(a.raw,m,zone)}}/></div>}
 </div>
}
function HowItWorks({schedule}){
 const hour=h=>h===24?'midnight':(h%12||12)+(h<12?' AM':' PM');
 return <><h3>Reading the dials and bars</h3><p>Each dial or bar shows how much of a separate limit is left. Pacer uses bars when there are many limits or the window is narrow. You may need room in both the five-hour and weekly limits. The Fable limit applies only to Fable.</p><h3>Today’s pace</h3><p>The daily pace bar shows how much of today’s budget is left. With a daily budget of 20% of your week, using 5% of the week leaves 75% of today’s budget. That’s 15% of the week.</p>
 <h3>What changes at reset?</h3><p>The next verified reading starts the new weekly budget. Until it arrives, Pacer keeps earlier readings as history. The five-hour and Fable limits have separate clocks.</p>
 <h3>Weekly pace</h3><p>Each line starts at the provider’s own weekly reset. Solid lines show recorded use. Dashed lines follow your pace guide. Choose an even week, weekdays only or your own schedule. Select a name below the chart to focus on one provider.</p>
 <h3>Daily usage</h3><p>Filled bars show usage. Outlines show daily budgets. Dashed outlines show the planned share when the starting balance is missing. Hover or use the arrow keys for exact amounts.</p>
 {schedule&&<><h3>Your schedule</h3><p>{hour(schedule.startHour)} to {hour(schedule.endHour)} · {schedule.timezone.replaceAll('_',' ')}. Usage outside these hours still counts.</p></>}</>;
}
function Refresh({state,accounts,time}){
 const pending=React.useRef(false);
 const [requested,setRequested]=useState(false);
 const checking=accounts.filter(a=>state.checks?.[a.name]?.state==='checking');
 const errors=accounts.filter(a=>state.checks?.[a.name]?.state==='error').map(a=>a.name);
 const busy=!!state.refresh?.busy||checking.length>0;
 useEffect(()=>{
  if(!requested)return;
  const release=()=>{pending.current=false;setRequested(false)};
  if(busy||state.refresh?.finishedAt){release();return}
  const timer=setTimeout(release,1500);
  return()=>clearTimeout(timer);
 },[requested,busy,state.refresh]);
 const working=busy||requested;
 const refreshed=state.refresh?.finishedAt&&time-state.refresh.finishedAt<7500;
 const recentErrors=refreshed&&!errors.length?state.refresh.failed:errors;
 const message=working?(checking.length&&checking.length<accounts.length?'Checking '+checking.map(a=>a.name).join(', ')+'…':'Checking usage…'):recentErrors.length?recentErrors.join(', ')+' couldn’t refresh':refreshed?'Usage updated':'';
 return <div className="refresh-group">
  <span className="refresh-report" role="status" data-failed={!working&&recentErrors.length>0}>{message&&(!working&&(recentErrors.length?<TriangleAlert/>:<Check/>))}{message}</span>
  <button type="button" id="refresh-all" className="secondary" aria-label="Refresh all providers" title="Refresh all selected providers" disabled={working} aria-busy={working}
   onClick={event=>{
    if(event.detail>1||pending.current||busy)return;
    pending.current=true;setRequested(true);action('check-all');
   }}><RefreshCw className={working?'spin':''}/>{working?'Refreshing':'Refresh'}</button>
 </div>
}
function Toolbar({state,now,open,settings}){
 const dark=state.fullscreen?.theme!=='light';
 const windowed=state.fullscreen?.mode==='window',zone=state.schedule?.timezone;
 return <header className="toolbar">
  <Brand/><time>{stamp(now,zone,{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'})}</time>
  {state.fullscreen?.peeking?<span className="peek-note">Release your shortcut to return</span>:<nav aria-label="Dashboard controls">
   <button type="button" className="nav-text" id="preview-onboarding" onClick={()=>settings('preview')}><PlayCircle/>Preview onboarding</button>
   <button type="button" className="nav-text" aria-label="Local agents" onClick={()=>settings('agents')}><Bot/>Local agents</button>
   <IconButton label="How it works" icon={Info} onClick={()=>open('guide')}/>
   <IconButton label="Mobile view" icon={Smartphone} onClick={()=>action('phone')}/>
   <IconButton label="Choose display" icon={Monitor} onClick={()=>action('fullscreen-display-menu')}/>
   <IconButton label={dark?'Light mode':'Dark mode'} icon={dark?Sun:Moon} onClick={()=>action('fullscreen-theme')}/>
   <button type="button" className="nav-text" aria-label="Settings" onClick={()=>settings('usage')}><Settings2/><span>Settings</span></button>
   <button type="button" className="nav-text" id="switch-view" aria-label={windowed?'Switch to fullscreen':'Switch to window'} title={windowed?'Show the dashboard in fullscreen':'Show the dashboard in a window'} onClick={()=>action(windowed?'fullscreen':'window')}>{windowed?<Maximize/>:<AppWindow/>}<span>{windowed?'Fullscreen':'Window'}</span></button>
   <button type="button" className="primary" aria-label="Switch to compact strip" onClick={()=>action('exit-fullscreen')}><Minimize2/>Strip <kbd>Esc</kbd></button>
  </nav>}
 </header>;
}
// Rows and dials all open one provider sheet. Remember which part was selected.
function topicOf(el){
 const row=el.closest('.bank-row,.plan-line,[data-limit]');
 return !row?null:row.matches('.bank-row')?'bank':row.matches('.plan-line')?'today':row.dataset.limit;
}
function Dashboard({state}){
 const [now,tick]=useState(Date.now),[selected,open]=useState(null);
 const zone=state.schedule?.timezone;
 const dark=state.fullscreen?.theme!=='light',windowed=state.fullscreen?.mode==='window';
 React.useLayoutEffect(()=>{document.documentElement.dataset.theme=dark?'dark':'light'},[dark]);
 useEffect(()=>{
  const resume=()=>tick(Date.now());document.addEventListener('visibilitychange',resume);
  const timer=setInterval(()=>{if(!document.hidden)resume()},1000);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',resume)};
 },[]);
 const time=Math.max(now,state.now||0);
 const base=useMemo(()=>state.dashboard.map(raw=>view(raw,time)),[state.dashboard,time]);
 const signature=base.map(a=>[a.current,a.ended,a.periodEnd&&time>=a.periodEnd].join('')).join('-');
 const dayKey=Math.floor(time/60000);
 const plots=useMemo(()=>base.map(a=>graphRows(a,time)),[state.dashboard,signature,dayKey]);
 const accounts=base.map((a,i)=>({...a,graph:plots[i]}));
 const duet=accounts.find(a=>a.name==='Claude'&&a.duet&&a.duet.status!=='expired');
 const [page,go]=useState(null),[notice,notify]=useState('');
 const origin=React.useRef(null),topic=React.useRef(null);
 const settings=React.useCallback(next=>{
  if(state.fullscreen?.peeking||page)return;
  origin.current={el:document.activeElement,y:window.scrollY};
  notify('');open(null);go(next);
 },[state.fullscreen?.peeking,page]);
 function back(label=''){go(null);notify(label)}
 React.useLayoutEffect(()=>{
  if(!page&&origin.current){
   const {el,y}=origin.current;origin.current=null;
   window.scrollTo(0,y);
   const fallback=document.querySelector('button[aria-label="Settings"]');
   (el?.isConnected&&el!==document.body?el:fallback)?.focus({preventScroll:true});
  }
 },[page]);
 useEffect(()=>window.pacerStrip.onSettings(section=>settings(section==='agents'?'agents':'usage')),[settings]);
 useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>notify(''),4500);return()=>clearTimeout(timer)},[notice]);
 const allMissing=accounts.every(a=>!a.current&&!a.ended&&a.observed===null);
 const early=accounts.find(a=>a.name===selected);
 useEffect(()=>{if(state.fullscreen?.peeking||state.fullscreen?.active===false){open(null);go(null);notify('')}},[state.fullscreen?.peeking,state.fullscreen?.active]);
 useEffect(()=>{
  function key(e){
   if(e.defaultPrevented||page||selected||e.target.closest?.('input,select,textarea'))return;
   if(e.key==='Escape'||e.key==='F11'){e.preventDefault();action(e.key==='F11'&&windowed?'fullscreen':'exit-fullscreen')}
   if(e.key===','&&(e.metaKey||e.ctrlKey)){e.preventDefault();settings('usage')}
  }
  window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
 },[selected,settings,page,windowed]);
 useEffect(()=>{if(selected&&selected!=='guide'&&!early)open(null)},[early,selected]);
 return <>
  <div hidden={!!page} className={'shell providers-'+accounts.length+(windowed?' windowed':'')}>
   <Toolbar {...{state,now:time,open,settings}}/>
   {state.fullscreen?.notice&&<div role="status" className="notice">{state.fullscreen.notice}</div>}
   {state.keyNotice&&<div className="notice" role="status">{state.keyNotice}</div>}
   {state.agentReportError&&<div className="notice" role="status">Local agents couldn’t get the latest usage. Open Local agents to reconnect.</div>}
   <main className="workspace" onClickCapture={e=>{topic.current=topicOf(e.target)}}>
    <HistoryChart primary accounts={accounts} zone={zone} settings={settings} schedule={state.schedule}/>
    <div className="heading line"><h2>Usage limits <small>· Resets in {new Intl.DateTimeFormat(undefined,{timeZone:zone||undefined,timeZoneName:'short'}).formatToParts(time).find(p=>p.type==='timeZoneName')?.value}</small></h2>
     {duet&&<button className="duet-reading" type="button" data-brand="Claude" onClick={()=>open('Claude')}><DuetStatus account={duet} zone={zone} now={time} compact/></button>}
     {!state.fullscreen?.peeking&&<Refresh state={state} accounts={accounts} time={time}/>}
    </div>
    <section id="fullscreen-cards" aria-label="Provider usage">{accounts.map(a=><AccountCard key={a.name} a={a} allMissing={allMissing} settings={settings} zone={zone} open={open} now={time} check={state.checks?.[a.name]}/>)}</section>
    <BankedResets {...{accounts,open,settings}}/>
    <DailyPlan {...{accounts,open,zone}}/>
   </main>
   {notice&&<div role="status" className="saved-note"><Check/>{notice}</div>}
   {!state.fullscreen?.peeking&&(early||selected==='guide')&&<Modal onClose={()=>open(null)} title={early?<Name name={early.name}/>: 'How Pacer works'}>
   {early?<Details a={early} topic={topic.current} now={time} settings={settings} zone={zone} check={state.checks?.[early.name]}/>:<HowItWorks schedule={state.schedule}/>}</Modal>}
  </div>
  {page&&<InlineSettings page={page} accounts={accounts} onReturn={back}/>}
 </>
}
function App(){
 const [state,set]=useState(null);
 useEffect(()=>{const unsub=window.pacerStrip.onState(set);window.pacerStrip.ready();return unsub},[]);
 return state?.dashboard?.length?<Dashboard state={state}/>:<div className="fallback"><Brand/><p role="status">Loading your usage…</p><button className="secondary" onClick={()=>action('settings')}>Settings</button></div>
}
createRoot(document.getElementById('root')).render(<ScreenGuard><App/></ScreenGuard>);

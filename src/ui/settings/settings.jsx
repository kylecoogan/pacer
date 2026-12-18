import React,{useEffect,useState,useRef} from 'react';
import {ArrowLeft,Check,CheckCircle2,CircleAlert,LoaderCircle,TriangleAlert,Clock3,SlidersHorizontal,Bot,Keyboard,Users} from 'lucide-react';
import {Providers,Hours,Distribution} from './setup-controls.jsx';
import {PaceSettings} from './guide-choice.jsx';
import {mode,choose as choosePace,customize} from '../pace-guide.cjs';
import {Onboarding} from './onboarding.jsx';
import {Brand,BackToSettings,names} from '../shared/shared.jsx';
import {ShortcutSettings} from './shortcut-settings.jsx';
import {AgentSettings} from './agent-settings.jsx';
import {TeamSettings,teamIssue} from './team-settings.jsx';
import './welcome.css';
// Compare what a save would change. Order and unused agent permissions do not count.
function editable({providers,schedule:s,agents,shortcuts}){
 const a={...agents,allowed:(agents?.allowed||[]).filter(n=>providers.includes(n))};
 return JSON.stringify([[...providers].sort(),s.timezone,s.startHour,s.endHour,s.weekdayWeights,
  Object.keys(a).sort().map(k=>[k,Array.isArray(a[k])?[...a[k]].sort():a[k]]),shortcuts?.peek||'',shortcuts?.toggle||'']);
}
export function Settings({initial,call,embedded=false,preview=false,phone=false,active=true,onBack,shortcutEditor:Keys=ShortcutSettings}){
 const container=useRef();
 useEffect(()=>{
  if(!embedded||!container.current)return;
  const direct=initial.page==='pace';
  const target=container.current.querySelector(direct?'.pace-choices [aria-pressed=true]':'h1');
  target?.focus({preventScroll:true});
  if(direct)target?.scrollIntoView({block:'center'});
 },[]);
 const first=!initial.completed,info=initial.agentInfo||{};
 // Team settings live outside this form's saved settings. The token is typed here and never sent back.
 const teamPage=!!initial.team&&!phone&&!preview;
 const [team,setTeam]=useState(()=>({enabled:false,server:'',member:'',hasToken:false,...initial.team,token:''}));
 const teamChanged=teamPage&&(team.enabled!==!!initial.team.enabled||team.server.trim()!==(initial.team.server||'')||
  team.member.trim()!==(initial.team.member||'')||!!team.token.trim());
 const [page,setPage]=useState(['agents','shortcuts'].includes(initial.page)||teamPage&&initial.page==='team'?initial.page:'usage');
 const [shortcuts,setKeys]=useState(initial.shortcuts||{peek:'',toggle:''});
 const [recording,busy]=useState(false);
 const [keyError,warnKeys]=useState('');
 const [agents,saveAgents]=useState(()=>phone?initial.agents:({...initial.agents,enabled:!!initial.agents?.enabled&&!info.disconnected,clients:first?[]:initial.agents?.enabled?initial.agents.clients:info.detected||[]}));
 const [providers,select]=useState(initial.providers);
 const [schedule,change]=useState(initial.schedule);
 const [guide,setGuide]=useState(()=>mode(initial.schedule));
 const custom=useRef(guide==='custom'?schedule:null),editHours=useRef(false);
 function applyPace(next){
  custom.current=next.custom;
  setGuide(next.guide);change(next.schedule);setProblem('');
 }
 const pace=()=>({guide,schedule,custom:custom.current});
 const chooseGuide=next=>applyPace(choosePace(pace(),next));
 function customizeGuide(){editHours.current=true;applyPace(customize(pace()))}
 useEffect(()=>{
  // The button that opened the editor is gone, so continue at the first hour.
  if(!editHours.current||guide!=='custom')return;
  editHours.current=false;
  container.current?.querySelector('#start')?.focus();
 },[guide]);
 const [states,setStates]=useState(Object.fromEntries(names.map(n=>[n,'checking'])));
 const [saving,setSaving]=useState(false),[problem,setProblem]=useState('');
 const touched=useRef(false),submitted=useRef(false),requests=useRef(new Set());
 const scroll=useRef(),place=useRef(null);
 useEffect(()=>{
  // A hidden page loses its scroll position, so put the reader back.
  if(!active||place.current===null||!scroll.current)return;
  scroll.current.scrollTop=place.current;place.current=null;
  container.current?.querySelector('h1')?.focus({preventScroll:true});
 },[active]);
 function back(){
  if(submitted.current)return;
  place.current=scroll.current.scrollTop;
  onBack({changed:recording||teamChanged||editable({providers,schedule,agents,shortcuts})!==editable(initial)});
 }
 const update=patch=>{saveAgents(a=>({...a,...patch}));setProblem('')};
 function changePage(next){
  if(page===next||submitted.current)return;
  setPage(next);scroll.current.scrollTop=0;
 }
 function revise(patch){change(s=>({...s,...patch}));setProblem('')}
 function choose(name,add,auto=false){
  if(!auto)touched.current=true;
  setProblem('');
  select(prev=>names.filter(n=>n===name?add:prev.includes(n)));
  if(add&&!initial.providers.includes(name)&&!initial.agents?.enabled)saveAgents(a=>({...a,allowed:[...new Set([...a.allowed,name])]}));
 }
 const mark=(name,state)=>setStates(prev=>({...prev,[name]:state}));
 async function detect(name,connect=false){
  if(submitted.current||requests.current.has(name))return;
  requests.current.add(name);
  if(connect)choose(name,true);
  mark(name,connect?'connecting':'checking');
  try{
   const status=await call(connect?'connect':'detect',name);
   if(!touched.current&&!submitted.current&&first&&status==='connected')choose(name,true,true);
   mark(name,status);
  }catch{mark(name,'failed')}
  finally{requests.current.delete(name)}
 }
 useEffect(()=>{names.forEach(n=>detect(n))},[]);
 const help=n=>call('help',n).catch(()=>setProblem('Could not open the setup guide. Try again.'));
 async function login(){
  choose('Gemini',true);mark('Gemini','connecting');
  try{mark('Gemini',await call('login','Gemini')?'login':'unavailable')}catch{mark('Gemini','failed')}
 }
 const issues={
  providers:!providers.length?'Select at least one provider.':'',
  hours:schedule.startHour>=schedule.endHour?'Choose an end time after the start.':'',
  week:!schedule.weekdayWeights.some(w=>w>0)?'Give at least one day a budget.':'',
  agents:agents.enabled&&!agents.allowed.some(n=>providers.includes(n))?'Allow a selected provider in Local agents.':'',
  team:teamPage?teamIssue(team):''
 };
 const invalid=recording?(phone?'Choose how to use this key or cancel.':'Finish choosing a shortcut or press Escape.'):Object.values(issues).find(Boolean)||keyError||'';
 const sameLinks=agents.enabled===initial.agents?.enabled&&agents.alerts===initial.agents?.alerts&&
  agents.clients.length===initial.agents?.clients?.length&&agents.clients.every(c=>initial.agents.clients.includes(c));
 const changes=agents.enabled&&agents.clients.length?'Updates '+agents.clients.map(c=>({codex:'Codex',claude:'Claude Code',antigravity:'Antigravity',copilot:'Copilot CLI'})[c]).join(', ')+'.':'';
 const waiting=providers.filter(n=>states[n]!=='connected');
 const message=waiting.length?'You can finish connecting '+waiting.join(' and ')+' later in Settings.':
  'Pace is a guide. It does not enforce a spending limit.';
 const cancel=()=>{if(!submitted.current)call('cancel').catch(()=>setProblem('Could not return. Please try again.'))};
 useEffect(()=>{
  if(!active)return;
  function escape(e){
   if(first||e.key!=='Escape'||e.defaultPrevented)return;
   e.preventDefault();e.stopPropagation();cancel();
  }
  window.addEventListener('keydown',escape);
  return()=>window.removeEventListener('keydown',escape);
 },[call,active]);
 async function submit(e){
  e.preventDefault();if(invalid||submitted.current)return;
  submitted.current=true;setSaving(true);setProblem('');
  try{
   // A team problem (a refusal from the server) is retried by saving again, even with nothing changed.
   const teamInput=teamChanged||teamPage&&team.problem?{team:{enabled:team.enabled,server:team.server.trim(),member:team.member.trim(),token:team.token.trim()}}:{};
   const response=preview?await call('finish'):await call('save',{providers,schedule,agents,shortcuts,...teamInput});
   if(response?.saved)return;
   setProblem(response?.error||'Pacer couldn’t save. Please try again.');
  }catch{setProblem('Pacer couldn’t save. Please try again.')}
  submitted.current=false;setSaving(false);
 }
 if(first)return <Onboarding
  {...{preview,call,info,providers,schedule,guide,chooseGuide,customizeGuide,states,detect,help,login,choose,revise,agents,update,shortcuts,setKeys,busy,recording,saving,issues,invalid,problem,submit,cancel}}
  mac={initial.platform==='darwin'} onMove={()=>{touched.current=true;setProblem('')}}/>;
 return <form id="settings" className="preferences" data-section={page} ref={container} data-preview={preview} data-embedded={embedded} data-phone={phone} onSubmit={submit}>
  <header className="setup-bar line">{onBack?active&&<BackToSettings onClick={back} disabled={saving}/>:embedded?<button type="button" className="back-home" onClick={cancel} disabled={saving}><ArrowLeft/>Dashboard</button>:<Brand/>}
   <div className="nav-heading">{phone?'Computer settings':'Settings'}</div>
   <nav className="settings-links" aria-label="Settings">
    <button type="button" id="usage-page" aria-pressed={page==='usage'} onClick={()=>changePage('usage')}><SlidersHorizontal/>Usage & pace</button>
    <button type="button" id="agents-page" aria-pressed={page==='agents'} onClick={()=>changePage('agents')}><Bot/>Local agents{agents.enabled&&<i/>}</button>
    <button type="button" id="shortcuts-page" aria-pressed={page==='shortcuts'} onClick={()=>changePage('shortcuts')}><Keyboard/>Shortcuts</button>
    {teamPage&&<button type="button" id="team-page" aria-pressed={page==='team'} onClick={()=>changePage('team')}><Users/>Team{team.enabled&&<i/>}</button>}
   </nav>
  </header>
  <main ref={scroll}>
   {page==='usage'?<>
    <div className="setup-heading"><h1 tabIndex={-1}>Usage &amp; pace</h1>
     <p>Connect your providers and choose how to compare usage across the week.</p>
    </div>
    <Providers {...{providers,choose,states,detect,help,login,preview,phone}}/>
    {initial.platform==='win32'&&providers.includes('Claude')&&Date.now()<Date.parse('2027-01-09T07:59:00Z')&&<p className="intro duet-hint"><b>Duet credit</b> · Open Claude Desktop → Settings → Usage on this computer. Pacer reads the Duet amount and reset automatically if your account has the offer.</p>}
    <PaceSettings {...{guide,schedule,chooseGuide,customizeGuide}}/>
    {guide==='custom'?<>
     <Hours {...{schedule,revise}}/>
     <Distribution weights={schedule.weekdayWeights} update={weekdayWeights=>revise({weekdayWeights})}/>
    </>:<Hours schedule={schedule} revise={revise} zoneOnly/>}
   </>:page==='team'?<TeamSettings team={team} change={patch=>{setTeam(t=>({...t,...patch}));setProblem('')}} handoff={agents.handoff} update={update}/>
   :page==='shortcuts'?<Keys call={call} preview={preview} value={shortcuts} mac={initial.platform==='darwin'} change={next=>{setKeys(next);setProblem('')}} busy={busy} warn={warnKeys}/>:<AgentSettings {...{agents,providers,info,update,preview}} call={phone?undefined:call}/>}
  </main>
  <footer className="line">
   <span id="notice" role="status" className={problem?'error':invalid?'attention':''}>
    {problem?<TriangleAlert/>:invalid?<CircleAlert/>:waiting.length?<Clock3/>:<CheckCircle2/>}
    {problem||invalid||(phone?(sameLinks?'Changes apply on your computer.':!agents.enabled&&initial.agents?.enabled?'Saving disconnects Pacer from your local agents.':agents.enabled?'Saving updates agent instructions and hooks on your computer.':'Changes apply on your computer.'):page==='agents'?(agents.enabled?changes||'Only the local Pacer command will be installed.':initial.agents?.enabled?(team.enabled?'Saving will unlink your agents. The Pacer command stays for team mode.':'Saving will unlink your agents and remove the Pacer command.'):'Local agent access is off.'):page==='team'?(team.enabled?(initial.team?.enabled?'Saving updates your team settings.':'Saving turns on team mode and installs the Pacer command.'):initial.team?.enabled?'Saving turns off team mode. Pacer stops sending your usage.':'Team mode is off.'):page==='shortcuts'?changes||'Shortcuts are optional. Change them anytime.':changes||message)}
   </span>
   <button type="button" id="cancel" disabled={saving} className="secondary" onClick={cancel}>Cancel</button>
   <button type="submit" id="save" className="primary" disabled={!!invalid||saving}>
    {saving?'Saving…':'Save changes'}{saving?<LoaderCircle className="spin"/>:<Check/>}
   </button>
  </footer>
 </form>;
}

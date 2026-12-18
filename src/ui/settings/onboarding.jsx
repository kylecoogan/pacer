import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,Check,ChevronRight,LoaderCircle,Terminal,TriangleAlert,Bell,FileText,X} from 'lucide-react';
import {Brand} from '../shared/shared.jsx';
import {Providers,Hours,Distribution,hour,presets} from './setup-controls.jsx';
import {ShortcutSettings,Keycaps} from './shortcut-settings.jsx';
import {clients} from './agent-settings.jsx';
import {GuideChoice} from './guide-choice.jsx';
import {labels,hours} from '../pace-guide.cjs';
import {SetupArt} from './setup-art.jsx';
import './onboarding.css';

const questions={
 providers:['Usage','Which providers do you use?','Choose one or more. Pacer reads usage on this computer using your existing sign-ins.'],
 pace:['Weekly pace','How would you like to pace your week?','The dashed line is a guide. It helps you compare your usage across the week without changing your limits.'],
 hours:['Your day','When do you usually work?','Your daily budget starts at this time. Usage outside these hours still counts.'],
 week:['Custom pace','Which days need more room?','Give busy days a larger share. Pacer adjusts the amounts to what’s left before each reset.'],
 peek:['Hold to peek','Want a quick look at your usage?','Hold a shortcut to see Pacer in fullscreen. Release it to return to your work.'],
 toggle:['Press to toggle','Want Pacer to stay open?','Pick a shortcut to open the full dashboard. Press it again to return to your work.'],
 agents:['Local agents','Which agents can check your pace?','Let selected agents check before large tasks. In a conversation, they show you options and you choose.'],
 alerts:['Local agents','How should agents get advice?','Pacer can add a short instruction to each selected profile and send warnings when supported.'],
 review:['Review','Ready to open Pacer?','Select any answer to change it. You can also edit everything later in Settings.']
};
const mainSteps=['providers','pace','peek','toggle','agents'];
function AgentChoices({agents,info,update}){
 const only=agents.enabled&&!agents.clients.length;
 function choose(key,yes){
  const next=yes?[...agents.clients,key]:agents.clients.filter(k=>k!==key);
  update({clients:next,enabled:!!next.length});
 }
 return <div className="agent-options">
  {Object.entries(clients).map(([key,name])=><label key={key}>
   <input type="checkbox" id={'client-'+key} checked={agents.clients.includes(key)} onChange={e=>choose(key,e.target.checked)}/>
   <span>{name}</span>{info.detected?.includes(key)&&<small>Found on this device</small>}
  </label>)}
  <label><input type="checkbox" id="cli-only" checked={only} onChange={e=>update({enabled:e.target.checked,clients:[]})}/>
   <span>Just install the Pacer command</span><Terminal/></label>
 </div>
}
function AlertChoices({agents,update}){
 return <div className="split-options">
  {[[true,'Add pace warnings','Also notify agents when usage is fast or a budget runs low.',Bell],
    [false,'Use instructions only','Agents can run the Pacer command before starting a task.',FileText]].map(([yes,label,copy,Icon])=>
   <button key={label} type="button" id={yes?'with-alerts':'instructions-only'} aria-pressed={agents.alerts===yes} onClick={()=>update({alerts:yes})}>
    <Icon/><span><strong>{label}</strong><small>{copy}</small></span><Check aria-hidden="true"/>
   </button>)}
 </div>
}
function Review({providers,schedule:s,guide,agents,shortcuts,mac,edit,alerts,preview}){
 const split=presets.find(([, ,values])=>s.weekdayWeights.every((v,i)=>v===values[i]));
 const binding=key=>shortcuts[key]?<Keycaps binding={shortcuts[key]} mac={mac}/>:'Off';
 const profiles=agents.clients.map(k=>clients[k]).join(', ');
 const rows=[
  ['providers','Providers',providers.join(', ')],
  ['pace','Pace guide',labels[guide],guide!=='custom'&&hours(s)],
  ...(guide==='custom'?[
   ['hours','Hours',hour(s.startHour)+' – '+hour(s.endHour),s.timezone.replaceAll('_',' ')],
   ['week','Weekly split',split?.[1]||'Custom split']
  ]:[]),
  ['peek','Hold to peek',binding('peek')],
  ['toggle','Press to toggle',binding('toggle')],
  ['agents','Local agents',agents.enabled?profiles||'Command only':'Off'],
 ];
 if(alerts)rows.push(['alerts','Warnings',agents.alerts?'On':'Instructions only']);
 return <div className="review">
  {rows.map(([id,label,value,note])=><button type="button" key={id} id={'edit-'+id} onClick={()=>edit(id)}>
   <span>{label}</span><strong>{value}{note&&<small>{note}</small>}</strong><ChevronRight/>
  </button>)}
  {agents.enabled&&!preview&&<p className="profile-consent">Saving installs the Pacer command{profiles?' and updates '+profiles+(alerts&&agents.alerts?' with instructions and supported hooks':' with instructions'):''}. {agents.alerts&&agents.clients.includes('codex')?'Review the hook in Codex with /hooks. ':''}You can unlink profiles in Local agents.</p>}
 </div>
}
export function Onboarding(props){
 const {preview,providers,states,agents,shortcuts,schedule,recording,issues,saving,problem,invalid,onMove,cancel,submit}=props;
 const [step,change]=useState('providers'),[editing,setEdit]=useState(false),[reverse,setReverse]=useState(false);
 const title=useRef(),stage=useRef();
 const alerts=agents.enabled&&agents.clients.some(key=>key!=='copilot');
 const custom=props.guide==='custom';
 const steps=['providers','pace',...(custom?['hours','week']:[]),'peek','toggle','agents',...(alerts?['alerts']:[]),'review'];
 const done=step==='review',keyStep=step==='peek'||step==='toggle';
 const index=steps.indexOf(step),main=step==='week'||step==='hours'?'pace':step==='alerts'?'agents':step;
 const position=done?mainSteps.length+1:mainSteps.indexOf(main)+1;
 const branch=step==='agents'&&alerts||editing==='pace'&&custom&&['pace','hours'].includes(step);
 const returning=editing&&!branch;
 const [group,question,description]=questions[step];
 const pending=providers.filter(name=>states[name]!=='connected');
 const optional=keyStep||step==='agents'||step==='pace';
 const empty=keyStep?!shortcuts[step]:step==='agents'&&!agents.enabled;
 const issue=done?invalid:issues[step];
 const disabled=saving||recording||!!issue;
 const heading=done&&preview?'How does this look?':question;
 function go(next,back=false){
  if(saving||!next)return;
  onMove();setReverse(back);change(next);
  if(next==='review')setEdit(false);
 }
 function back(){
  if(editing)go('review',true);
  else if(index>0)go(steps[index-1],true);
  else if(preview)cancel();
 }
 function next(event){
  event.preventDefault();
  if(disabled||event.nativeEvent?.detail>1)return;
  if(done){submit(event);return}
  go(returning?'review':steps[index+1]);
 }
 useEffect(()=>{
  const key=e=>{
   if(e.defaultPrevented||e.repeat)return;
   if(e.key==='Escape'){e.preventDefault();if(preview)cancel();else back()}
   else if(e.key==='Enter'&&e.target===title.current){e.preventDefault();if(!disabled)stage.current.closest('form').requestSubmit()}
  };
  window.addEventListener('keydown',key);
  return()=>window.removeEventListener('keydown',key);
 });
 useLayoutEffect(()=>{
  stage.current.scrollTop=0;
  title.current.focus({preventScroll:true});
 },[step]);
 const helper=problem||issue||(
  step==='providers'&&pending.length?'You can finish connecting '+pending.join(', ')+' later.':
  done&&pending.length?'Still to connect in Settings · '+pending.join(', '):
  step==='agents'?(agents.enabled?agents.clients.length?'Only the profiles you select will be updated.':'No agent profiles will change.':'Skip to keep agent access off.'):
  step==='alerts'?'When you’re away, Pacer recommends smaller batches if usage is fast. Adjust this later in Local agents.':
  done&&preview?'Finishing will return to your unchanged dashboard.':'');
 const button=done?preview?'Finish preview':agents.enabled?'Save and open dashboard':'Open dashboard':
  returning?'Return to review':optional&&empty?'Skip':steps[index+1]==='review'?'Review setup':'Continue';
 return <form id="settings" className="onboarding" data-preview={preview} data-step={step} onSubmit={next} aria-labelledby="question">
  <header className="journey-bar">
   <Brand/>
   {preview&&<span className="preview-label"><b>Onboarding preview</b><span>Simulated connections. Nothing is saved.</span></span>}
   <button type="button" id="cancel" disabled={saving} onClick={cancel}>{preview?'Exit preview':'Quit setup'}<X/></button>
   <div className="progress-track" role="progressbar" aria-label="Setup progress" aria-valuenow={position} aria-valuemin={0} aria-valuemax={mainSteps.length+1}><span style={{width:(position*100/(mainSteps.length+1))+'%'}}/></div>
  </header>
  <main ref={stage}>
   <div className="journey-step" key={step} data-reverse={reverse}>
    <div className="step-heading">
     <div className="question-index">{!done&&<span>{position} of {mainSteps.length}</span>}{group}{optional&&<small>Optional</small>}</div>
     <h1 id="question" ref={title} tabIndex={-1}>{heading}</h1>
     <p>{done&&preview?'Choose an answer to revisit it. Your real setup will stay as it is.':description}</p>
    </div>
    {keyStep?<ShortcutSettings only={step} mac={props.mac} call={props.call} preview={preview} value={shortcuts} change={props.setKeys} busy={props.busy}/>:<>
     <div className="step-content">
      {step==='providers'&&<Providers guided {...props}/>}
      {step==='pace'&&<GuideChoice guided {...props} customizeGuide={()=>{props.customizeGuide();go('hours')}}/>}
      {step==='hours'&&<Hours guided schedule={schedule} revise={props.revise}/>}
      {step==='week'&&<Distribution guided weights={schedule.weekdayWeights} update={weekdayWeights=>props.revise({weekdayWeights})}/>}
      {step==='agents'&&<AgentChoices {...props}/>}
      {step==='alerts'&&<AlertChoices {...props}/>}
      {done&&<Review {...props} alerts={alerts} edit={id=>{setEdit(id);go(id,true)}}/>}
     </div>
     <SetupArt {...{step,providers,schedule,agents,guide:props.guide}}/>
    </>}
    <div className="step-navigation">
     <div id="notice" role="status" className={problem||issue?'error':''}>{(problem||issue)&&<TriangleAlert/>}{helper}</div>
     <div className="step-actions">
      {index>0&&<button type="button" id="back" disabled={saving} onClick={back}><ArrowLeft/>{editing?'Review':'Back'}</button>}
      <button id={done?'save':'continue'} className="primary" type="submit" disabled={disabled}
       onClick={e=>{if(e.detail>1)e.preventDefault()}}>
       {saving?'Opening…':button}{saving?<LoaderCircle className="spin"/>:<ArrowRight/>}
      </button>
      {step==='providers'&&!editing&&<button type="button" id="use-defaults" disabled={disabled} onClick={()=>go('review')}>Skip optional setup</button>}
     </div>
    </div>
   </div>
  </main>
 </form>
}

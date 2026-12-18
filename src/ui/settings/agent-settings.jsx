import React,{useState} from 'react';
import {Terminal} from 'lucide-react';
import {DecisionSettings} from './decision-settings.jsx';
import {Name} from '../shared/shared.jsx';
import {plan} from '../../agents/agent-advice.cjs';
export const clients={codex:'Codex',claude:'Claude Code',antigravity:'Antigravity',copilot:'Copilot CLI'};
const choices=(from,to,text)=>Array.from({length:to-from+1},(_,i)=>[from+i,text(from+i)]);
function Select({id,title,items,value,onChange}){
 return <label className="choice">{title}<select id={id} value={value} onChange={e=>onChange(typeof value==='number'?Number(e.target.value):e.target.value)}>{items.map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>;
}
function Toggle({value,onChange,children,id}){
 return <label className="toggle"><input id={id} type="checkbox" checked={value} onChange={e=>onChange(e.target.checked)}/>{children}</label>;
}
function Advice({agents,providers,info}){
 const [example,set]=useState('current'),[chosen,choose]=useState('');
 const names=providers.filter(n=>agents.allowed.includes(n));
 const active=names.includes(chosen)?chosen:names[0],now=Date.now();
 const demo=example!=='current',ahead=agents.warnAhead;
 const accounts=demo?names.map(n=>({name:n,state:'ready',observedAt:now,weekLeft:65,resetAt:now+259200000,
  todayLeft:n===active&&example==='spent'?0:8,budget:13,dayEnds:now+43200000,delta:n===active&&example==='fast'?Math.max(7,ahead):0})):
  (info.report?.accounts||[]).filter(a=>names.includes(a.name));
 const data={...info.report,version:1,updatedAt:demo?now:info.report?.updatedAt,accounts,preferences:agents};
 const advice=plan(data,{provider:active,mode:'autonomous',workers:8},now);
 const result={verify:'Waiting for usage',ask:'Ask first',pause:'Pause new work',switch:'Switch to '+advice.provider,
  proceed:'Up to '+advice.workers+' at once',slow:'One agent at a time',solo:'No new agents'}[advice.action];
 return <div className="preview-advice">
  <div className="line"><h3>What Pacer would suggest</h3>
   <select aria-label="Preview provider" disabled={!active} value={active||''} onChange={e=>choose(e.target.value)}>{names.map(n=><option key={n}>{n}</option>)}</select>
  </div>
  <div className="segments" role="group" aria-label="Preview usage">
   {[['current','Current usage'],['fast','Fast usage'],['spent','Budget spent']].map(([key,text])=><button type="button" key={key} id={'preview-'+key} aria-pressed={example===key} onClick={()=>set(key)}>{text}</button>)}
  </div>
  <div id="advice" aria-live="polite"><small>{demo?'Example · ':''}{active||'No provider selected'}{example==='fast'?' · '+Math.max(7,ahead)+' points ahead':''}</small>
   <strong>{active?result:'Choose a provider'}</strong><p>{!active?'Choose an allowed provider.':advice.reason==='no-report'?'Suggestions start with '+active+'’s next reading. Choose another example to see how they work.':advice.message}</p>
  </div>
 </div>;
}
export function AgentSettings({agents:a,update,info,providers,preview,call}){
 const toggle=(key,item,yes)=>update({[key]:yes?[...new Set([...a[key],item])]:a[key].filter(k=>k!==item)});
 const notice=info.publishError||info.warning||info.changed?.length;
 return <>
  <div className="setup-heading"><h1 tabIndex={-1}>Local agents</h1>
   <p>Let coding agents on this computer check your usage before a big task.</p>
  </div>
  <section className="allow">
   <div className="line">
    <div><h2>Share usage with local agents</h2><p className="intro">Choose which agents can read your limits and pace. Your prompts and sign-in details stay private.</p></div>
    <label className="switch"><input type="checkbox" id="agents-enabled" aria-label="Enable local agent access" checked={a.enabled} onChange={e=>update({enabled:e.target.checked})}/><span/></label>
   </div>
   {a.enabled&&<>
    <div className="clients">{Object.entries(clients).map(([key,name])=><Toggle key={key} id={'client-'+key} value={a.clients.includes(key)} onChange={v=>toggle('clients',key,v)}>
     {name}{info.connected?.includes(key)?<small>Linked</small>:info.detected?.includes(key)?<small>Found</small>:null}
    </Toggle>)}</div>
    <Toggle id="agent-alerts" value={a.alerts} onChange={alerts=>update({alerts})}>Also tell these agents when usage is fast, a budget runs low or usage would go unused</Toggle>
    <p className="intro agent-disclosure">{a.clients.length?'Saving adds a short instruction to each selected agent’s settings'+(a.alerts?', plus a warning step where the agent supports one.':'.')+' Start a new agent session to use it.':'Saving only installs the Pacer command. Your agents’ settings won’t change.'}{a.alerts&&a.clients.includes('codex')?' In Codex, run /hooks to review the warning step.':''}</p>
    {notice?<p className="attention">Pacer couldn’t confirm an agent link. Save these settings to reconnect.</p>:null}
   </>}
  </section>
  {a.enabled?<section className="agent-grid">
   <div>
    <h2>When you’re away</h2>
    <p className="intro">What agents should do when you aren’t there to ask. In a conversation, you decide.</p>
    <div className="agent-choices">
     <Select title="Warn when ahead of pace by" id="warn-ahead" items={choices(1,20,n=>n+'% of the week')} value={a.warnAhead} onChange={warnAhead=>update({warnAhead})}/>
     <Select title="Keep in reserve" id="reserve" items={choices(0,50,n=>n?n+'% of the week':'No reserve')} value={a.reserve} onChange={reserve=>update({reserve})}/>
     <Select title="If usage is fast" id="when-fast" items={[['slow','Run one agent at a time'],['pause','Pause new work'],['continue','Keep working']]} value={a.whenFast} onChange={whenFast=>update({whenFast})}/>
     <Select title="If today’s budget runs out" id="when-spent" items={[['pause','Pause new work'],['solo','Continue without new agents']]} value={a.whenSpent} onChange={whenSpent=>update({whenSpent})}/>
     <Select title="New agents at once" id="worker-count" items={choices(1,8,n=>'Up to '+n)} value={a.maxWorkers} onChange={maxWorkers=>update({maxWorkers})}/>
    </div>
    <p className="intro">Pacer also warns when 10% of a daily or 5-hour budget is left.</p>
    <h3 className="allowed-label">Providers agents can use</h3>
    <div className="agent-providers">{providers.map(n=><Toggle key={n} id={'allowed-'+n} value={a.allowed.includes(n)} onChange={v=>toggle('allowed',n,v)}><Name name={n}/></Toggle>)}</div>
    <Toggle id="allow-switch" value={a.allowSwitch} onChange={allowSwitch=>update({allowSwitch})}>Let agents switch between these providers</Toggle>
    <p className="intro">If you ask for a provider or model, agents stay with it.</p>
   </div>
   <div>
    <Advice agents={a} providers={providers} info={info}/>
    <details><summary>Commands and unlinking</summary><p className="intro">Try <code>pacer status</code> in a terminal. Agents run <code>pacer plan --json</code> before starting other agents. These are suggestions. In a conversation, agents should show you the options and let you choose. Pacer can’t stop a running task, approve spending or use a reset.</p>
    <p className="intro">To unlink an agent, uncheck it and save. Turning access off removes everything Pacer added to your agents. It also removes the Pacer command, unless team mode is on. Your other agent settings stay in place.</p></details>
   </div>
  </section>:<section className="agent-explain">
   <Terminal/><h2>Check before a big task</h2>
   <p>Agents can check today’s budget and weekly pace, then suggest running fewer agents or using another provider you allow. You choose how they work while you’re away.</p>
   <code>pacer plan --provider Codex --workers 3</code>
   <p>Turn on sharing to choose agents and try the suggestions. Nothing changes until you save.</p>
  </section>}
  {call&&!preview&&<DecisionSettings call={call}/>}
 </>;
}

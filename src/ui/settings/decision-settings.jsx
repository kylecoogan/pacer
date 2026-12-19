import React,{useEffect,useState} from 'react';
// The user's saved usage decisions: see, edit and delete them. A change is saved at once, apart from the Save button,
// because agents save decisions too while this page is open.
const ends={reset:'At the next reset',never:'When I change it',date:'After a date'};
const scopes=['Every provider','Codex','Claude','Claude · Fable','Gemini'];
// The option an agent saved with the decision (optionIds in decisions.cjs). It affects what Pacer suggests, so it is shown here.
const options={more:'Do more',keep:'Keep the pace',slow:'Slow down',essential:'Only the most important work',lighter:'Use a lighter model',
 other:'Use another provider',wait:'Wait',prepare:'Prepare other work',save:'Take it easy'};
const scopeOf=d=>d.model?'Claude · Fable':d.provider??'Every provider';
const day=iso=>{const d=new Date(Date.parse(iso)-1);return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
function Editor({decision:d,save,close}){
 const start={text:d.text,scope:scopeOf(d),ends:d.ends,date:d.ends==='date'?day(d.endsAt):'',option:d.option??''};
 const [draft,set]=useState(start),change=(key,value)=>set(s=>({...s,[key]:value}));
 const ready=draft.text.trim()&&(draft.ends!=='date'||draft.date);
 function submit(){
  if(!ready)return;
  const patch={};
  if(draft.text!==start.text)patch.text=draft.text;
  if(draft.scope!==start.scope)Object.assign(patch,{model:draft.scope==='Claude · Fable'?'fable':null,limit:null,
   provider:draft.scope==='Every provider'?null:draft.scope==='Claude · Fable'?'Claude':draft.scope});
  if(draft.ends!==start.ends||draft.date!==start.date)patch.ends=draft.ends==='date'?draft.date:draft.ends;
  if(draft.option!==start.option)patch.option=null;
  if(Object.keys(patch).length)save(patch);else close();
 }
 // Enter and Escape belong to this decision here, not to the whole settings page.
 function keys(e){
  if(e.key!=='Escape'&&(e.key!=='Enter'||e.target.tagName!=='INPUT'))return;
  e.preventDefault();e.stopPropagation();
  if(e.key==='Enter')submit();else close();
 }
 return <div className="decision-editor" onKeyDown={keys}>
  <label className="choice">Decision<input id="decision-text" autoFocus maxLength={200} value={draft.text} onChange={e=>change('text',e.target.value)}/></label>
  {d.option&&<label className="choice">Saved option<select id="decision-option" value={draft.option} onChange={e=>change('option',e.target.value)}><option value={d.option}>{options[d.option]}</option><option value="">None</option></select></label>}
  <label className="choice">Covers<select id="decision-scope" value={draft.scope} onChange={e=>change('scope',e.target.value)}>{scopes.map(s=><option key={s}>{s}</option>)}</select></label>
  <label className="choice">Ends<select id="decision-ends" value={draft.ends} onChange={e=>change('ends',e.target.value)}>{Object.entries(ends).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
  {draft.ends==='date'&&<label className="choice">Last day<input id="decision-date" type="date" value={draft.date} onChange={e=>change('date',e.target.value)}/></label>}
  <div className="connect-actions"><button type="button" className="secondary" id="decision-save" disabled={!ready} onClick={submit}>Save decision</button>
   <button type="button" className="learn" onClick={close}>Cancel</button></div>
 </div>;
}
export function DecisionSettings({call}){
 const [found,show]=useState(null),[problem,setProblem]=useState(''),[open,setOpen]=useState(null),[removing,setRemoving]=useState(null);
 async function ask(request){
  try{
   const answer=await call('decisions',request);
   if(answer?.decisions)show(answer);
   setProblem(answer?.error||'');
   return !answer?.error;
  }catch{setProblem('Pacer couldn’t open your saved decisions. Please try again.');return false}
 }
 useEffect(()=>{ask({action:'list'})},[]);
 // Agents save decisions too. The list stays as it is while one is being edited or deleted.
 const busy=open!==null||removing!==null;
 useEffect(()=>{
  if(busy)return;
  let live=true;
  const timer=setInterval(()=>call('decisions',{action:'list'}).then(answer=>{if(live&&answer?.decisions)show(answer)},()=>{}),5000);
  return()=>{live=false;clearInterval(timer)};
 },[busy,call]);
 async function edit(id,patch){if(await ask({action:'change',id,patch}))setOpen(null)}
 async function remove(id){
  if(removing!==id)return setRemoving(id);
  await ask({action:'remove',id});setRemoving(null);
 }
 if(!found&&!problem)return null;
 return <section className="decisions" id="decisions">
  <h2>Your saved decisions</h2>
  <p className="intro">What you told an agent about using your limits. Every linked agent sees these as a starting point. They stay on this computer, and changes here are saved right away.</p>
  {problem&&<p className="attention" role="alert">{problem}</p>}
  {found?.problem&&<p className="attention">{found.problem}</p>}
  {found&&!found.decisions.length&&<p className="intro">No saved decisions yet.</p>}
  <ul>{found?.decisions.map(d=><li key={d.id}>{open===d.id?<Editor decision={d} save={patch=>edit(d.id,patch)} close={()=>setOpen(null)}/>:<>
   <div><strong>{d.text}</strong><small>{d.active?'':'Ended · '}{d.covers} · {d.ends==='never'?'until you change it':d.until} · saved {d.saved} by {d.savedBy}</small></div>
   <div className="connect-actions">
    <button type="button" className="learn" aria-label={'Edit “'+d.text+'”'} onClick={()=>{setRemoving(null);setOpen(d.id)}}>Edit</button>
    <button type="button" className="secondary" aria-label={(removing===d.id?'Confirm deleting “':'Delete “')+d.text+'”'} onBlur={()=>setRemoving(null)} onClick={()=>remove(d.id)}>{removing===d.id?'Delete it?':'Delete'}</button>
   </div></>}</li>)}</ul>
 </section>;
}

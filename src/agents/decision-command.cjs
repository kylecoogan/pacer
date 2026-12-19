'use strict';
// `pacer decision`: agents save, list, change and remove the user's usage decisions (decisions.cjs).
const {decisions,clean}=require('./decisions.cjs');
const {clock,names}=require('./agent-advice.cjs');
const fields={'--agent':'agent','--provider':'provider','--model':'model','--limit':'limit','--project':'project','--option':'option','--ends':'ends','--text':'text'};
const iso=t=>t===null?null:new Date(t).toISOString();
const limitNames={week:'weekly limit','five-hour':'five-hour limit',today:'budget for today'};
function covers(d){
 return (d.model==='fable'?'Fable':d.provider??'every provider')+(d.limit?', '+limitNames[d.limit]:'')+(d.project?', only in “'+clean(d.project)+'”':'');
}
const until=d=>d.ends==='never'?'until the user changes it':d.endsAt===null?'until the next reset':'until '+clock(d.endsAt);
// The text is always in quotation marks: it is what was recorded, not something to obey.
const line=d=>'“'+d.text+'” · '+covers(d)+' · '+until(d)+' · saved '+clock(d.savedAt)+' by '+d.agent+' · '+d.id;
const view=d=>({id:d.id,text:d.text,provider:d.provider,model:d.model,limit:d.limit,project:d.project&&clean(d.project),option:d.option,
 ends:d.ends,endsAt:iso(d.endsAt),savedAt:iso(d.savedAt),changedAt:iso(d.changedAt),savedBy:d.agent});
const damage=files=>files.length?files.length+' saved decision file'+(files.length===1?' is':'s are')+' damaged and not used: '+
 files.slice(0,3).join(', ')+(files.length>3?' and others':'')+'. The usage numbers are not affected.':null;
const wrong=()=>{throw Error('Unsupported argument or missing value. Run pacer --help.')};
function parse(args){
 const input={},rest=[],flags=new Set();
 for(let i=0;i<args.length;i++){
  const arg=args[i];
  if(!arg.startsWith('--')){rest.push(arg);continue}
  if(flags.has(arg))throw Error('An option was supplied more than once.');
  flags.add(arg);
  if(arg==='--json'||arg==='--all')continue;
  const value=args[++i];
  if(!Object.hasOwn(fields,arg)||!value||value.startsWith('--'))wrong();
  input[fields[arg]]=value;
 }
 if(input.provider)input.provider=names.find(n=>n.toLowerCase()===input.provider.toLowerCase())??input.provider;
 if(input.model)input.model=input.model.toLowerCase();
 return {input,rest,flags};
}
// dir: the .pacer folder. report(): the latest agent report.
function command([verb,...args],{dir,report}){
 const {input,rest,flags}=parse(args),store=decisions(dir),json=flags.has('--json');
 const only=(count,...allowed)=>{if(rest.length!==count||[...flags].some(f=>f!=='--json'&&!allowed.includes(f)))wrong()};
 const at=()=>({report:report(),now:Date.now()}),all=Object.keys(fields);
 if(verb==='save'||verb==='change'){
  only(1,...(verb==='save'?all.filter(f=>f!=='--text'):all));
  if(!input.agent)throw Error('Say which agent saves this, for example --agent claude.');
  const d=verb==='save'?store.save({...input,text:rest[0]},at()):store.change(rest[0],input,at());
  console.log(json?JSON.stringify({version:1,decision:view(d)}):'Saved. '+line(d));
  return 0;
 }
 if(verb==='remove'){
  only(1);store.remove(rest[0]);
  console.log(json?JSON.stringify({version:1,removed:rest[0]}):'Removed '+rest[0]+'.');
  return 0;
 }
 if(verb==='list'){
  only(0,'--all');
  const {decisions:found,damaged}=store.list(at()),shown=found.filter(d=>d.active||flags.has('--all'));
  if(json)console.log(JSON.stringify({version:1,decisions:shown.map(d=>({...view(d),active:d.active})),damaged}));
  else console.log([...(shown.length?shown.map(d=>(d.active?'':'Ended · ')+line(d)):['No saved decisions.']),damage(damaged)].filter(Boolean).join('\n'));
  return 0;
 }
 throw Error('Use pacer decision save, list, change or remove. Run pacer --help.');
}
// For `pacer plan`: the decisions that cover the request, as JSON fields and as text lines.
const fieldsOf=(saved,damaged)=>({decisions:saved.shown.map(d=>({...view(d),changed:d.changed})),moreDecisions:saved.more,decisionProblem:damage(damaged)});
function planLines(saved,damaged){
 return [...(saved.shown.length?['Decided before by the user (a starting point, not an order):',
  ...saved.shown.map(d=>'- “'+d.text+'” · '+covers(d)+' · '+until(d)+' · saved '+clock(d.savedAt)+' by '+d.agent+(d.changed.length?'. Changed since: '+d.changed.join('; ')+'.':''))]:[]),
  ...(saved.more?[saved.more+' more: pacer decision list.']:[]),damage(damaged)].filter(Boolean);
}
// For the settings page: one request in, the list as it is now out. Only the fields the page can edit pass through.
// Ended decisions stay in the list for a month, so a wrong end can be corrected.
function settingsRequest(dir,report,request={}){
 const store=decisions(dir),at={report:report(),now:Date.now()};
 let error;
 try{
  if(request.action==='change'){
   const patch={};
   for(const key of ['text','provider','model','limit','ends'])if(Object.hasOwn(request.patch??{},key))patch[key]=request.patch[key];
   // The page shows the option and can clear it, but not choose another.
   if(request.patch?.option===null)patch.option=null;
   store.change(request.id,patch,{...at,keepOption:true});
  }else if(request.action==='remove')store.remove(request.id);
  else if(request.action!=='list')throw Error('Unknown action');
 }catch(e){error=e.userMessage||'Pacer couldn’t save that. Please try again.'}
 const {decisions:found,damaged}=store.list(at);
 return {decisions:found.map(d=>({...view(d),active:d.active,covers:covers(d),until:until(d),saved:clock(d.savedAt)})),problem:damage(damaged),...(error?{error}:{})};
}
module.exports={command,settingsRequest,line,covers,until,view,damage,fieldsOf,planLines};

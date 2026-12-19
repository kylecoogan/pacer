'use strict';
// The user's own usage decisions, kept on this computer only (#17). Agents save them with `pacer decision save` and
// every `pacer plan` shows the ones that apply. Each decision is its own file in ~/.pacer/decisions, so two agents
// saving at once cannot overwrite each other, and a damaged file costs one decision and never the usage numbers.
//
// A decision is a record of what the user said. It never changes handoff, an action, a worker count or the need for
// the user's yes. Its text was written by an agent, so it is untrusted: short, one line, no control characters,
// and always shown as a quotation. The command cannot check who said something; the installed instructions say that
// only the user's own words count.
//
// const store = decisions(dir);              // dir: the .pacer folder
// store.list({ report, now })                // { decisions: newest first, each with `active`; damaged: file names }
// store.save(input, { report, now })         // input: text, agent, provider, model, limit, project, option, ends
// store.change(id, input, { report, now })   // only the fields given
// store.remove(id)
// input.ends: 'reset' (the default), 'never', a date or a time. report: the agent report, for the resets and the
// situation at the time, or null.
const fs=require('node:fs'),path=require('node:path'),{createHash,randomBytes,randomUUID}=require('node:crypto');
const {plan,names}=require('./agent-advice.cjs');
const hour=3600000,day=24*hour;
const maxText=200,maxFiles=200,maxBytes=32768,maxPath=4096,keepEnded=30*day;
// The choices `pacer plan` can offer (agent-advice.cjs). A decision can name the one the user picked.
const optionIds=['more','keep','slow','essential','lighter','other','wait','prepare','save'];
// How long each limit's window is. With no reading, a decision never outlasts one window.
const windows={week:7*day,'five-hour':5*hour,today:day,fable:7*day};
const limits=['week','five-hour','today'];
const fail=message=>{throw Object.assign(Error(message),{userMessage:message})};
const time=v=>Number.isSafeInteger(v)&&v>0&&v<=8640000000000000;
// One line of plain text. Control, invisible and direction-changing characters could hide or fake something. Every kind
// of double quotation mark becomes a single one, so the text cannot end its own quotation, and < and > become ‹ and ›,
// so it cannot pass for a tag.
function clean(value){
 return typeof value==='string'?value.normalize('NFC').replace(/[\s\u2800]/gu,' ').replace(/[\p{C}\p{Default_Ignorable_Code_Point}]/gu,'').replace(/ +/g,' ')
  .replace(/["“”„‟«»＂″‶〝〞〟❝❞ʺ˝״]/gu,"'").replace(/’/g,"'").replace(/[<＜]/g,'‹').replace(/[>＞]/g,'›').trim():'';
}
function text(value){
 const result=clean(value);
 if(!/[\p{L}\p{N}]/u.test(result))fail('Say what the user decided, in plain words.');
 if([...result].length>maxText)fail('Keep the decision to '+maxText+' characters. Say only what the user decided.');
 return result;
}
function agent(value){
 const result=clean(value);
 if(!/^[\p{L}\p{N}][\p{L}\p{N}._-]{0,29}$/u.test(result))fail('Say which agent saves this in one word, for example --agent claude.');
 return result;
}
const choose=(value,allowed,message)=>value==null?null:allowed.includes(value)?value:fail(message);
// The project a folder belongs to: its repository, also from a subfolder or a git worktree, or else the folder.
function projectOf(folder){
 const real=p=>{try{return fs.realpathSync.native(p)}catch{return p}},dir=real(path.resolve(folder));
 for(let at=dir;;at=path.dirname(at)){
  const git=path.join(at,'.git');
  try{
   if(fs.statSync(git).isDirectory())return at;
   const main=/^gitdir: (.+?)[\\/]\.git[\\/]worktrees[\\/]/.exec(fs.readFileSync(git,'utf8').slice(0,4096));
   return main?real(path.resolve(at,main[1])):at;
  }catch{}
  if(at===path.dirname(at))return dir;
 }
}
// path.relative ignores case on Windows, as its folders do.
// The folder a new decision is limited to. One that does not exist is a typing mistake and would never match.
function projectFor(folder){
 let found=false;
 try{found=fs.statSync(folder).isDirectory()}catch{}
 if(!found)fail('The --project folder does not exist.');
 const project=projectOf(folder);
 return project.length>maxPath?fail('The path of the --project folder is too long.'):project;
}
function inProject(project,folder){
 const relative=path.relative(project,projectOf(folder));
 return !relative||relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);
}
// When the limit a decision covers next resets, by the latest reading, or null. Without a provider: the earliest.
function nextReset(d,report,now){
 const read=row=>d.model==='fable'?row.fable?.resetAt:d.limit==='five-hour'?row.session?.resetAt:
  d.limit==='today'?row.dayEnds??row.last?.dayEnds:row.resetAt??row.last?.resetAt;
 const rows=Array.isArray(report?.accounts)?report.accounts.filter(a=>a&&(!d.provider||a.name===d.provider)):[];
 const found=rows.map(read).filter(t=>time(t)&&t>now&&t<=now+8*day);
 return found.length?Math.min(...found):null;
}
const windowOf=d=>windows[d.model==='fable'?'fable':d.limit??'week'];
function ended(d,report,now){
 if(d.ends==='never')return false;
 if(d.endsAt!==null&&now>=d.endsAt)return true;
 if(d.ends==='date')return false;
 const next=nextReset(d,report,now);
 // The limit was reset early, for example with a banked reset: its next reset has moved on. Readings drift a little.
 if(d.endsAt!==null)return d.provider!==null&&next!==null&&next>d.endsAt+hour;
 const length=windowOf(d);
 // The five-hour window starts with the first use. Decided before that, it is for the window that starts next.
 if(waits(d))return next===null?now>=d.from+2*length:next-length>d.from+length;
 // Saved without a reading: it ends with the window it was saved in, as soon as a reading shows which one that was.
 return now>=d.from+length||next!==null&&next-length>d.from;
}
const waits=d=>d.ends==='reset'&&d.endsAt===null&&d.limit==='five-hour'&&Object.keys(d.seen).length>0;
function ending(value,d,report,now){
 const ends=value??'reset';
 if(ends==='never')return {ends,endsAt:null};
 if(ends==='reset')return {ends,endsAt:nextReset(d,report,now)};
 const date=/^(\d{4})-(\d{2})-(\d{2})$/.exec(ends);
 // A day ends at midnight where the user is.
 const at=date?new Date(+date[1],date[2]-1,+date[3]+1).getTime():/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(ends)?Date.parse(ends):NaN;
 if(!time(at)||date&&new Date(+date[1],date[2]-1,+date[3]).getDate()!==+date[3])fail('Use --ends reset, --ends never, or a date such as 2027-05-07.');
 if(at<=now)fail('That end has already passed.');
 return {ends:'date',endsAt:at};
}
// What the numbers were when the user decided, so a later check can say what has changed since.
// covered: what is left of the Fable, five-hour or today's limit that the decision names.
const amounts={fable:row=>row.fable?.left,'five-hour':row=>row.session?.left,today:row=>row.todayLeft};
const named=d=>d.model??(amounts[d.limit]?d.limit:null);
function situation(row,d){
 return row&&!row.old&&row.weekLeft!==null?{ahead:row.aheadBy,left:row.weekLeft,reset:Date.parse(row.resetAt),covered:amounts[named(d)]?.(row)??null,
  state:[['ready','fast'].includes(row.state)?'open':row.state,...row.reasons.filter(r=>r==='low-five-hour'||r==='low-fable')].join(' ')}:null;
}
function situations(d,report,now){
 const rows=plan(report,{provider:d.provider??undefined,model:d.model??undefined},now).providers;
 return Object.fromEntries(rows.filter(r=>!d.provider||r.name===d.provider).map(r=>[r.name,situation(r,d)]).filter(e=>e[1]));
}
const good=s=>s&&typeof s==='object'&&['ahead','left','reset','covered'].every(k=>s[k]===null||Number.isFinite(s[k]))&&typeof s.state==='string'&&s.state.length<80;
function scope(input){
 const provider=choose(input.provider,names,'Choose Codex, Claude or Gemini.'),model=choose(input.model,['fable'],'The only model with its own limit is fable.');
 const limit=choose(input.limit,limits,'Choose --limit week, five-hour or today.');
 if(model&&provider&&provider!=='Claude')fail('Fable uses Claude.');
 if(model&&limit)fail('Fable has its own limit. Use --model fable or --limit, not both.');
 return {provider:model?'Claude':provider,model,limit};
}
function check(v,id){
 if(v?.version!==1||v.id!==id||!['reset','never','date'].includes(v.ends)||!time(v.savedAt)||!time(v.changedAt)||!time(v.from)||
  !(v.endsAt===null||time(v.endsAt))||v.ends==='date'&&v.endsAt===null||
  !(v.project===null||typeof v.project==='string'&&path.isAbsolute(v.project)&&v.project.length<=maxPath))throw Error('damaged');
 const seen=v.seen&&typeof v.seen==='object'?Object.fromEntries(names.filter(n=>good(v.seen[n])).map(n=>[n,v.seen[n]])):{};
 return {version:1,id,text:text(v.text),agent:agent(v.agent),...scope(v),project:v.project,option:choose(v.option,optionIds,'damaged'),
  savedAt:v.savedAt,changedAt:v.changedAt,from:v.from,ends:v.ends,endsAt:v.endsAt,seen};
}
const busy=error=>['EPERM','EACCES','EBUSY'].includes(error.code);
const pause=()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
// Windows refuses some reads and replacements while another agent has the file open. That takes a moment.
const patience=()=>performance.now()+250;
function patient(work,until=patience()){
 for(;;pause())try{return work()}catch(error){if(!busy(error)||performance.now()>until)throw error}
}
const lockWait=5000,lockAge=30000;
// One writer at a time. The lock file holds the writer's process id and a random mark. It is taken over when that
// process is gone or the file is 30 seconds old, so a crash cannot block saving for long. Reading needs no lock.
// work gets a check that throws when another writer has taken the lock over, for just before it replaces a file.
function locked(folder,work,wait=lockWait){
 const lock=path.join(folder,'.lock'),mine=process.pid+' '+randomUUID(),until=performance.now()+wait;
 const look=()=>{try{return {text:fs.readFileSync(lock,'utf8'),age:Math.abs(Date.now()-fs.statSync(lock).mtimeMs)}}catch{return null}};
 const alive=pid=>{try{process.kill(pid,0);return true}catch(error){return error.code!=='ESRCH'}};
 const left=held=>held.age>lockAge||/^\d+ /.test(held.text)&&!alive(Number.parseInt(held.text,10));
 // Only who makes the claim for this very lock may remove it, and only while it is still that lock. Otherwise two
 // writers could both see an old lock, and the slower one would remove the new lock of the faster one.
 function clear(held){
  const claim=lock+'.'+createHash('sha256').update(held.text).digest('hex').slice(0,16);
  try{fs.writeFileSync(claim,'',{flag:'wx',mode:0o600})}catch{
   try{if(Math.abs(Date.now()-fs.statSync(claim).mtimeMs)>lockAge)fs.unlinkSync(claim)}catch{}
   return;
  }
  try{const now=look();if(now?.text===held.text&&left(now))fs.unlinkSync(lock)}catch{}finally{try{patient(()=>fs.unlinkSync(claim))}catch{}}
 }
 for(let refused=0;;pause()){
  try{fs.writeFileSync(lock,mine,{flag:'wx',mode:0o600});break}catch(error){
   const held=look();
   // Windows also refuses for a moment while the lock is being removed. A folder nobody may write stays refused.
   if(error.code!=='EEXIST'&&(!busy(error)||!held&&++refused>50))throw error;
   if(held&&left(held))clear(held);
  }
  if(performance.now()>until)fail('Another agent is saving a decision. Try again in a minute.');
 }
 const still=()=>{
  let held=null;
  try{held=fs.readFileSync(lock,'utf8')}catch(error){if(error.code!=='ENOENT')throw error}
  if(held!==mine)fail('Another agent changed the decisions in the meantime. Try again.');
 };
 try{return work(still)}finally{if(look()?.text===mine)try{patient(()=>fs.unlinkSync(lock))}catch{}}
}
function decisions(dir){
 const folder=path.join(dir,'decisions'),fileOf=id=>path.join(folder,id+'.json');
 // files() refuses a decisions folder that leads somewhere else, so nothing outside .pacer is changed.
 const alone=work=>{
  try{fs.mkdirSync(folder,{recursive:true,mode:0o700});files();return locked(folder,work)}catch(error){
   if(busy(error)||error.code==='EROFS')fail('Pacer cannot write in the decisions folder in .pacer. Check its permissions, or try again in a minute.');
   throw error;
  }
 };
 function files(){
  try{
   if(!fs.lstatSync(folder).isDirectory())fail('The decisions folder in .pacer is not a normal folder.');
   return fs.readdirSync(folder).filter(f=>f.endsWith('.json'));
  }catch(error){if(error.code==='ENOENT')return [];throw error}
 }
 function read(name,until){
  const file=path.join(folder,name),stat=patient(()=>fs.lstatSync(file),until),id=name.slice(0,-5);
  if(!stat.isFile()||stat.size>maxBytes||!/^[0-9a-f]{8}$/.test(id))throw Error('damaged');
  return check(JSON.parse(patient(()=>fs.readFileSync(file,'utf8'),until)),id);
 }
 // Never throws: the usage numbers must come through whatever is in the folder. All files share one short wait.
 function list({report=null,now=Date.now()}={}){
  const found=[],damaged=[],until=patience();
  let all=[];
  try{all=files()}catch{damaged.push('decisions')}
  for(const name of all)try{found.push(read(name,until))}catch(error){if(error.code!=='ENOENT')damaged.push(clean(name).slice(0,80))}
  found.sort((a,b)=>b.changedAt-a.changedAt||(a.id<b.id?-1:1));
  // Recording early resets shares one short wait too, and stops at the first refusal. The next check records the rest.
  const recording=patience();
  let record=true;
  return {decisions:found.map(d=>{
   const active=!ended(d,report,now),end=active?waits(d)?nextReset(d,report,now):null:d.ends==='reset'&&!(d.endsAt<=now&&d.endsAt)?now:null;
   if(end&&record)record=remember(d,end,recording)&&performance.now()<recording;
   return {...d,active};
  }),damaged};
 }
 // Keeps an end that only this reading shows, such as an early reset, for a later check without one. When it cannot be
 // written at once, it says so and the next check tries again.
 function remember(d,endsAt,until){
  try{
   locked(folder,still=>{const now=read(d.id+'.json',until);if(now.from===d.from&&now.ends===d.ends&&now.endsAt===d.endsAt)write({...now,endsAt},still,until)},0);
   return true;
  }catch{return false}
 }
 function write(value,still,until){
  // What reading checks is checked here first, so a decision that was saved can always be read.
  const d=check(JSON.parse(JSON.stringify(value)),value.id),body=JSON.stringify(d,null,1)+'\n',tmp=path.join(folder,d.id+'.'+randomUUID()+'.tmp');
  if(Buffer.byteLength(body)>maxBytes)fail('This decision is too long to save.');
  try{
   fs.writeFileSync(tmp,body,{flag:'wx',mode:0o600});
   patient(()=>{still();fs.renameSync(tmp,fileOf(d.id))},until);
  }finally{try{fs.unlinkSync(tmp)}catch{}}
  return d;
 }
 function build(old,input,{report=null,now=Date.now(),keepOption=false}){
  const pick=key=>input[key]===undefined?old?.[key]??null:input[key];
  // Naming a provider, model or limit replaces all three, so a change cannot leave half of the earlier scope.
  const rescoped=['provider','model','limit'].some(k=>input[k]!==undefined);
  const covers=scope(rescoped||!old?input:old),project=input.project?projectFor(input.project):pick('project'),words=text(pick('text'));
  // New words can mean another option, so the earlier one goes unless it is named again. The settings page shows the
  // option next to the words, so there it stays until the user clears it.
  const option=!keepOption&&old&&words!==old.text&&input.option===undefined?null:pick('option');
  const d={version:1,id:old?.id??randomBytes(4).toString('hex'),text:words,agent:agent(pick('agent')),...covers,
   project,option:choose(option,optionIds,'Choose an option that pacer plan lists: '+optionIds.join(', ')+'.'),
   savedAt:old?.savedAt??now};
  const end=input.ends===undefined&&old&&!(rescoped&&old.ends==='reset')?{ends:old.ends,endsAt:old.endsAt,from:old.from}:{...ending(input.ends,d,report,now),from:now};
  // Other words or another end correct a decision. Naming what it covers or the option is deciding again: it becomes the
  // newest, also when the clock was set back, and later checks compare with the usage of now.
  const again=!old||rescoped||input.project!==undefined||input.option!==undefined;
  return {...d,...end,...(again?{changedAt:Math.max(now,...list().decisions.map(x=>x.changedAt+1)),seen:situations(d,report,now)}:{changedAt:old.changedAt,seen:old.seen})};
 }
 function known(id){
  if(!/^[0-9a-f]{8}$/.test(id??''))fail('Give the decision’s id. Run pacer decision list to see it.');
  return id;
 }
 function get(id){
  known(id);
  try{return read(id+'.json')}catch(error){fail(error.code==='ENOENT'?'There is no saved decision '+id+'.':'The saved decision '+id+' is damaged. Remove it and save it again.')}
 }
 function save(input,at,still){
  const now=at.now??Date.now(),d=build(null,input,{...at,now});
  // Decisions that ended a month ago go, so the folder stays small.
  for(const old of list({report:at.report,now}).decisions)
   if(!old.active&&now-(old.endsAt??old.from+2*windowOf(old))>keepEnded)try{fs.unlinkSync(fileOf(old.id))}catch{}
  if(files().length>=maxFiles)fail('There are already '+maxFiles+' saved decisions. Ask the user which to remove.');
  return write(d,still);
 }
 return {list,save:(input,at={})=>alone(still=>save(input,at,still)),
  change:(id,input,at={})=>alone(still=>write(build(get(id),input,at),still)),
  remove:id=>{known(id);alone(()=>drop(id))}};
 function drop(id){
   try{patient(()=>fs.unlinkSync(fileOf(id)))}catch(error){if(error.code==='ENOENT')fail('There is no saved decision '+id+'.');throw error}
 }
}
const states={open:'open for work',spent:'today’s budget used up',limited:'a limit used up',reserved:'the reserve reached',unscheduled:'outside the planned hours',
 'low-five-hour':'five-hour limit low','low-fable':'Fable limit low'};
const inWords=state=>state.split(' ').map(s=>states[s]??s).join(', ');
const pace=n=>n===0?'on plan':Number(Math.abs(n).toFixed(1))+' points '+(n>0?'ahead of':'behind')+' plan';
const unknown='Pacer cannot compare usage with when this was decided';
const coveredNames={fable:'the Fable limit','five-hour':'the five-hour limit',today:'the budget for today'};
// What is different since the user decided, in words. Agents follow a decision without asking when this is empty, so
// it is empty only when both readings are known and nothing important is different. A general preference is meant
// to outlast a reset, so a new week is no change for it.
function changes(d,row){
 const then=d.seen[row?.name],now=situation(row,d),limit=named(d);
 if(!then||!now||then.ahead===null||now.ahead===null||limit&&(then.covered===null||now.covered===null))return [unknown];
 const found=[];
 if(then.state!==now.state)found.push('then '+inWords(then.state)+', now '+inWords(now.state));
 if(Math.abs(now.ahead-then.ahead)>=10)found.push('then '+pace(then.ahead)+', now '+pace(now.ahead));
 // 10 points as for the week. A whole day's budget is often not much more than that, so for today it is half of what was left.
 if(limit&&then.covered>0&&then.covered-now.covered>=(limit==='today'?then.covered/2:10))
  found.push(coveredNames[limit]+' had '+then.covered+'% left, now '+now.covered+'%');
 if(d.ends!=='never'&&Math.abs(now.reset-then.reset)>hour)found.push('the weekly reset has moved');
 return found;
}
// Whether a newer decision takes the place of an older one in an answer for the target provider: they name different
// options, and the newer one covers all that the older one means for this answer. A Fable decision covers a request for
// Fable. A decision for one limit leaves what a general one says about the other limits.
const replaces=(newer,older,target)=>newer.option&&older.option&&newer.option!==older.option&&
 (!newer.provider||newer.provider===(older.provider??target))&&(newer.limit||newer.model&&older.limit?newer.limit===older.limit:true);
const shownAtOnce=3;
// The active decisions that cover one `pacer plan` request, newest first. found: from list(). answer: from plan().
// options: the request. folder: where the agent works. Where two name different options, the newer one counts. The
// older one is only set aside, so it returns when the newer one ends. prefer: the option to suggest, for plan().
function applying(found,answer,options,folder){
 const wanted=options.model?'Claude':options.provider??null,target=wanted??answer.provider;
 const covers=d=>d.active&&(!d.model||d.model===options.model)&&
  (!d.provider||(wanted?d.provider===wanted:!options.available||options.available.includes(d.provider)))&&(!d.project||inProject(d.project,folder));
 const all=found.filter(covers),kept=all.filter((d,i)=>!all.slice(0,i).some(newer=>replaces(newer,d,target)));
 const row=d=>answer.providers.find(p=>p.name===(d.provider??target));
 const here=d=>!d.provider||d.provider===target,first=kept.find(here);
 // The ones for the provider in the answer come first when there is no room for all.
 const chosen=new Set([...kept.filter(here),...kept.filter(d=>!here(d))].slice(0,shownAtOnce));
 return {shown:kept.filter(d=>chosen.has(d)).map(d=>({...d,changed:changes(d,row(d))})),more:all.length-Math.min(kept.length,shownAtOnce),
  // Another provider needs the user's yes each time, so an earlier decision never makes that the suggestion.
  prefer:first?.option&&first.option!=='other'?{option:first.option,text:first.text,at:first.changedAt}:null};
}
module.exports={decisions,applying,clean,optionIds,limits,maxText};

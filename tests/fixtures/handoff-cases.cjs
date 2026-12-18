'use strict';
// Every kind of reading against every unattended setting. tests/fixtures/handoff-answers.json holds what handoff
// answered for them on team-mode before `pacer plan` offered options (#16). handoff acts on a teammate's usage with nobody
// there, so it must not change together with the advice. Regenerate only when a change to handoff is agreed:
//   node tests/fixtures/handoff-cases.cjs <built agent-advice.cjs> > tests/fixtures/handoff-answers.json
const {createHash}=require('node:crypto');
const now=Date.parse('2027-05-03T16:00Z'),hour=3600000;
const limit=(left,hours=2,at=now-60000)=>({left,observedAt:at,resetAt:now+hours*hour});
const claude={name:'Claude',state:'ready',observedAt:now-60000,weekLeft:50,resetAt:now+72*hour,todayLeft:10,budget:16,
 dayEnds:now+8*hour,delta:0,session:limit(60),fable:limit(60,72),banked:{remaining:2,observedAt:now-60000,expiresAt:null}};
const readings={
 'on plan':{},'behind plan':{delta:-12},'ahead of plan':{delta:6},'little of today left':{todayLeft:1},
 'low five-hour':{session:limit(6)},'low Fable':{fable:limit(6,72)},'low five-hour and Fable':{session:limit(6),fable:limit(6,72)},
 'ahead with a low five-hour':{delta:6,session:limit(6)},'today spent':{todayLeft:0},'outside the plan':{todayLeft:-2,budget:0},
 'nothing scheduled':{todayLeft:0,budget:0},'week used up':{weekLeft:0},'five-hour used up':{session:limit(0)},'Fable used up':{fable:limit(0,72)},
 'near the reserve':{weekLeft:4},'no Fable reading':{fable:null},'old five-hour reading':{session:limit(60,2,now-hour)},
 'old reading':{observedAt:now-hour},'signed out':{state:'signin'},'signed out, then no answer':{state:'signin',attempt:{at:now-60000,state:'error',reason:'no-answer'}},
 'five-hour limit unknown':{session:{...limit(60),left:null}},'Fable limit unknown':{fable:{...limit(60,72),left:null}},
 'new schedule':{todayLeft:null,budget:null,dayEnds:null,delta:null},'offline':{state:'offline'},'no pace':{delta:null},'reset soon':{weekLeft:40,resetAt:now+10*hour}
};
const settings=[];
for(const handoff of ['proceed','proceed-or-slow','proceed-slow-or-solo'])for(const whenFast of ['slow','pause','continue'])for(const whenSpent of ['pause','solo'])
 settings.push({enabled:true,warnAhead:3,reserve:5,maxWorkers:2,allowSwitch:true,allowed:['Codex','Claude'],handoff,whenFast,whenSpent});
// The fields handoff had before #16. New fields may be added beside them.
const fields=['version','mode','requested','asOf','provider','action','workers','recheckAt','reason','message','alternatives','providers','old','lastKnown','problem'];
function answers(handoff){
 const all={};
 for(const [name,patch] of Object.entries(readings))for(const model of [undefined,'fable']){
  const full=[],short=[];
  for(const preferences of settings){
   const report={version:1,updatedAt:now,preferences,accounts:[{...claude,...patch},{...claude,name:'Codex',fable:null}]};
   const r=handoff(report,{provider:'Claude',model,workers:3},now);
   short.push((r.handoff?'yes':'no')+':'+r.answer.action+':'+r.answer.workers);
   full.push([r.handoff,fields.map(f=>r.answer[f])]);
  }
  all[name+(model?' · Fable':'')]={answers:[...new Set(short)].join(' '),digest:createHash('sha256').update(JSON.stringify(full)).digest('hex')};
 }
 return all;
}
module.exports={answers};
if(require.main===module)console.log(JSON.stringify(answers(require(require('node:path').resolve(process.argv[2])).handoff),null,1));

import React from 'react';
import {Users} from 'lucide-react';
// Which unattended answers mean this member takes handoffs. The value is saved with the agent preferences,
// so it travels in the team snapshot.
export const handoffChoices=[['proceed-or-slow','When Pacer says proceed or slow'],['proceed','Only when Pacer says proceed'],
 ['proceed-slow-or-solo','When Pacer says proceed, slow or solo']];
// A problem that blocks saving these team settings, or ''. The main process checks them again.
export function teamIssue(team){
 if(!team?.enabled)return '';
 const server=team.server.trim();
 if(!/^https:\/\/[^\s/?#@]+(\/[^\s?#]*)?$/i.test(server)&&!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/[^\s?#]*)?$/i.test(server))return 'Enter the team server’s https address.';
 if(!/^[a-z0-9_-]{1,64}$/i.test(team.member.trim()))return 'Enter your member name: letters, digits, “_” or “-”.';
 if(!team.hasToken&&!team.token.trim())return 'Enter your member token.';
 return '';
}
export function TeamSettings({team,change,handoff,update}){
 const field=(id,title,key,props)=><label className="choice">{title}
  <input id={id} value={team[key]} spellCheck={false} autoComplete="off" onChange={e=>change({[key]:e.target.value})} {...props}/>
 </label>;
 return <>
  <div className="setup-heading"><h1 tabIndex={-1}>Team</h1>
   <p>Share your usage with your team’s Pacer server, so teammates and their agents can see who has room for a task.</p>
  </div>
  <section className="allow">
   <div className="line">
    <div><h2>Share usage with my team</h2><p className="intro">Pacer sends your usage, daily history and preferences about once a minute. Your prompts and sign-in details stay private.</p></div>
    <label className="switch"><input type="checkbox" id="team-enabled" aria-label="Enable team mode" checked={team.enabled} onChange={e=>change({enabled:e.target.checked})}/><span/></label>
   </div>
   {team.problem&&<p className="team-problem" id="team-problem" role="alert">{team.problem} Pacer stopped sending until you save the team settings again.</p>}
   {team.enabled&&<div className="team-fields">
    {field('team-server','Server address','server',{type:'url',placeholder:'https://'})}
    {field('team-member','Member name','member',{placeholder:'As your admin registered you'})}
    {field('team-token','Member token','token',{type:'password',placeholder:team.hasToken?'Saved. Enter a new token to replace it':'Paste the token your admin sent'})}
   </div>}
  </section>
  {team.enabled?<section>
   <h2>Taking handoffs</h2>
   <p className="intro">Choose when teammates’ agents may hand you work. Pacer checks your own pace for the provider they ask about.</p>
   <div className="agent-choices">
    <label className="choice">Take handoffs<select id="team-handoff" value={handoff} onChange={e=>update({handoff:e.target.value})}>
     {handoffChoices.map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select></label>
   </div>
   <p className="intro">Saving installs the <code>pacer</code> command, so you can run <code>pacer team</code> in a terminal. The token is kept in Windows protected storage.</p>
  </section>:<section className="agent-explain">
   <Users/><h2>Hand work to whoever has room</h2>
   <p>With team mode on, you and your agents can see how much each teammate has left. Each person’s agents still run only on that person’s own plan.</p>
   <code>pacer team</code>
   <p>Team mode is off. Pacer works exactly as before until you turn it on and save.</p>
  </section>}
 </>;
}

const {test}=require('node:test'),assert=require('node:assert/strict');
const sanitize=require('../../collectors/mac/mac-collector-sanitize.cjs'),R=require('../../build/app/usage/manual-resets.js');
const now=Date.parse('2026-11-01T12:00:00Z'),at=new Date(now).toISOString();
function make(count=3){
 const credits=[{status:'available',resetType:'codexRateLimits',title:'Full reset',expiresAt:now/1000+3600,grantedAt:now/1000-60,id:'private-id',secret:'private-note'},
 {status:'redeemed',id:'private-id',title:'Should not appear'}];
 return {rateLimits:{limitId:'codex'},rateLimitResetCredits:{availableCount:count,credits}};
}
function read(input){return R.fromSource('Codex',{automatic:true,lastSuccess:at,snapshot:{observedAt:at,result:sanitize(input)}})}
test('banked count stays authoritative with capped detail rows and no private identifiers',()=>{
 const input=make(),result=sanitize(input);
 assert.doesNotMatch(JSON.stringify(result),/private-|Should not appear/);
 const active=R.current(read(input),now);assert.equal(active.remaining,3);
 assert.equal(active.credits.length,1);assert.equal(active.credits[0].title,'Full reset');
 assert.equal(active.credits[0].expiresAt,now/1000+3600);
 assert.deepEqual(R.current(read(make(0)),now).credits,[]);
 assert.deepEqual(R.current(read(input),now+16*60000).credits,[]);
});
test('Claude weekly and Fable balances cannot be interpreted as reset credits',()=>{
 const input=make();input.windows=[{slot:'seven_day',remaining:75},{slot:'seven_day_fable',remaining:40}];
 const state=R.current(R.fromSource('Claude',input),now);
 assert.equal(state.remaining,null);assert.equal(state.text,'Not reported');
});
test('a credit expiring between polls invalidates the displayed total without inventing a replacement count',()=>{
 const input=make();input.rateLimitResetCredits.credits[0].expiresAt=now/1000+30;
 const reading=read(input);
 assert.equal(R.current(reading,now).remaining,3);
 assert.equal(R.current(reading,now+30000).remaining,null);
});
const {button,details}=require('../../build/app/usage/reset-panel.js');
test('Fable reset details appear only with an independent reading and never claim an account count',()=>{
 const m={name:'Claude',manualResets:{text:'Not reported',credits:[]},constraints:[]};
 assert.doesNotMatch(details({},m),/Fable reset/);
 m.constraints.push({slot:'seven_day_fable',available:true,amount:'37',exactReset:'Oct 1, 9:00 AM UTC'});
 const html=details({},m);
 assert.match(html,/37%/);assert.match(html,/Oct 1/);assert.match(html,/Count not reported/);
 assert.match(html,/five-hour limit/);assert.match(button(m),/Weekly date stays/);
 assert.equal(button({name:'Gemini'}),'');
});
test('Codex shows only provider details, escapes labels and distinguishes a partial list',()=>{
 const input=make();input.rateLimitResetCredits.credits[0].title='<b>Full</b>';
 const m={name:'Codex',manualResets:R.current(read(input),now)};
 const html=details({},m,'UTC');
 assert.match(html,/1 of 3/);assert.match(html,/Expires/);assert.match(html,/&lt;b&gt;/);
 assert.doesNotMatch(html,/private-id|<b>Full/);assert.match(button(m),/Date can move/);
});

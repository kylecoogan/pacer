'use strict';
// Anthropic Help Center 18518702. The final minute is the published cutoff.
// A confirmed balance is an observation, never a grant or pacing input.
const expiresAt='2027-01-09T07:59:00.000Z';
const end=Date.parse(expiresAt),week=7*86400000,fresh=15*60000;
function time(value){
 if(typeof value!=='string'||value.length!==24)return NaN;
 const ms=Date.parse(value);
 return Number.isFinite(ms)&&new Date(ms).toISOString()===value?ms:NaN;
}
function view(record,now=Date.now()){
 if(record?.source!=='claude-desktop'||!Number.isFinite(now))return null;
 const {limitCents,remainingCents,observedAt,resetAt}=record;
 const observed=time(observedAt),reset=time(resetAt);
 if(!(observed<=now&&observed<end&&reset>observed&&reset-observed<=week))return null;
 if(!Number.isInteger(limitCents)||limitCents<1||limitCents>50000)return null;
 const status=now>=end?'expired':now>=reset?'reset':now-observed>fresh||record.status==='stale'?'stale':'fresh';
 const hidden=status==='expired'||status==='reset';
 if(!(hidden&&remainingCents===null)&&(!Number.isInteger(remainingCents)||remainingCents<0||remainingCents>limitCents))return null;
 return {source:'claude-desktop',observedAt,resetAt,expiresAt,status,limitCents,remainingCents:hidden?null:remainingCents};
}
function observe(input,now=Date.now()){
 const {limitCents,usedCents,observedAt,resetAt}=input;
 const record={source:'claude-desktop',limitCents,remainingCents:limitCents-usedCents,observedAt,resetAt};
 if(!Number.isInteger(usedCents)||Object.hasOwn(input,'remainingCents')||view(record,now)?.status!=='fresh')
  throw new RangeError('The Claude Desktop credit fields are invalid or out of date.');
 return record;
}
module.exports={observe,view,expiresAt};

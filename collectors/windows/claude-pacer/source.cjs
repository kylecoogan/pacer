const crypto=require('node:crypto');
const durations={five_hour:5*3600000,seven_day:7*86400000,seven_day_fable:7*86400000},FRESH_MS=15*60000;
function sanitize(payload,receivedAt=Date.now()){
 const windows=[];
 for(const slot of ['five_hour','seven_day']){
  const w=payload?.rate_limits?.[slot];if(w==null)continue;
  if(typeof w.used_percentage!=='number'||!Number.isFinite(w.used_percentage)||w.used_percentage<0||typeof w.resets_at!=='number'||!Number.isFinite(w.resets_at))throw Error('Invalid documented quota fields');
  windows.push({slot,usedPercent:w.used_percentage,resetAt:new Date(w.resets_at*1000).toISOString(),durationMs:durations[slot]});
 }
 // Fingerprint detects repeated data; callback receipt is not an account-fetch timestamp.
 const fingerprint=crypto.createHash('sha256').update(JSON.stringify(windows)).digest('hex');
 return {version:1,receivedAt:new Date(receivedAt).toISOString(),source:'Claude Code documented statusLine',accountFetchedAt:null,fingerprint,windows};
}
function ingest(snapshot,previous=null,now=Date.now()){
 if(!snapshot||snapshot.version!==1||!Array.isArray(snapshot.windows)||!Number.isFinite(Date.parse(snapshot.receivedAt)))throw Error('Invalid callback snapshot');
 for(const w of snapshot.windows){if(!Object.hasOwn(durations,w.slot)||typeof w.usedPercent!=='number'||!Number.isFinite(w.usedPercent)||w.usedPercent<0||!Number.isFinite(Date.parse(w.resetAt))||w.durationMs!==durations[w.slot])throw Error('Invalid sanitized quota window');}
 const ui=snapshot.collectionMethod==='official-ui-read';
 if(ui){if(snapshot.percentPrecisionPoints!==1||!Number.isFinite(Date.parse(snapshot.uiRefreshStartedAt))||Date.parse(snapshot.uiRefreshStartedAt)>Date.parse(snapshot.receivedAt)||snapshot.windows.some(w=>w.resetPrecisionMs!==60000))throw Error('Invalid official UI observation metadata');
  // Allowlist persisted quota data; no terminal text, identities, or session metadata.
  snapshot={version:1,source:'Official Claude Code /usage UI',receivedAt:snapshot.receivedAt,accountFetchedAt:null,collectionMethod:'official-ui-read',refreshEvidence:snapshot.refreshEvidence,collectionTrigger:snapshot.collectionTrigger,uiRefreshStartedAt:snapshot.uiRefreshStartedAt,desktopOnlyFreshnessVerified:false,percentPrecisionPoints:1,extraUsageEnabled:snapshot.extraUsageEnabled===false?false:null,windows:snapshot.windows.map(w=>({slot:w.slot,usedPercent:w.usedPercent,resetAt:w.resetAt,durationMs:w.durationMs,resetPrecisionMs:60000,timezone:w.timezone}))};
  snapshot.fingerprint=crypto.createHash('sha256').update(JSON.stringify(snapshot.windows)).digest('hex');
 }
 const repeated=previous?.fingerprint===snapshot.fingerprint;
 const windows=snapshot.windows.map(w=>{const before=previous?.windows.find(p=>p.slot===w.slot),same=before&&before.usedPercent===w.usedPercent&&before.resetAt===w.resetAt;
  // Minute-rounded reset drift does not grant a second allowance for the same window.
  const continuity=ui&&before&&Date.parse(before.epochResetAt||before.resetAt)>Date.parse(snapshot.receivedAt)&&Math.abs(Date.parse(before.resetAt)-Date.parse(w.resetAt))<=60000;
  return {...w,epochResetAt:continuity?(before.epochResetAt||before.resetAt):w.resetAt,firstSeenAt:ui?snapshot.receivedAt:same?before.firstSeenAt:snapshot.receivedAt};});
 return {...snapshot,windows,firstSeenAt:ui?snapshot.receivedAt:repeated?previous.firstSeenAt:snapshot.receivedAt,lastReceivedAt:snapshot.receivedAt,changed:!repeated,freshness:'account fetch time unavailable',confidence:ui?'official usage UI read; Desktop propagation unverified':'unverified Desktop freshness'};
}
function availability(source,now=Date.now(),paused=false){
 if(paused)return {status:'paused',numeric:false};if(!source)return {status:'waiting',numeric:false,reason:'Waiting for the official usage screen. No account balance has been assumed.'};
 if(!source.windows.length)return {status:'missing',numeric:false,reason:'The official callback did not supply subscription quota windows.'};
 const principal=source.windows.find(w=>w.slot==='seven_day')||source.windows[0];
 const age=now-Date.parse(principal.firstSeenAt||source.firstSeenAt),receiptAge=now-Date.parse(source.lastReceivedAt);
 if(age<0||receiptAge<0)return {status:'clock',numeric:false,reason:'Callback time is in the future.'};
 if(age>FRESH_MS||receiptAge>FRESH_MS)return {status:'stale',numeric:false,reason:'Last reported quota is stale or unchanged beyond 15 minutes. Callback timers cannot prove a fresh account fetch.'};
 return {status:'reported',numeric:true,ageMs:age,receiptAgeMs:receiptAge,reason:source.collectionMethod==='official-ui-read'?'Official usage screen read successfully. Percentages have one-point precision; reset times have minute precision. Provider fetch time and Desktop propagation delay are unavailable.':'Last reported shared-account quota; account fetch time and Desktop-only freshness are unverified.'};
}
function observations(source){return source.windows.map(w=>({limitId:'claude-shared',slot:w.slot,label:w.slot==='seven_day'?'Shared account - weekly':w.slot==='seven_day_fable'?'Fable - separate weekly constraint':'Shared account - 5-hour session',usedPercent:w.usedPercent,resetAt:w.epochResetAt||w.resetAt,startAt:new Date(Date.parse(w.epochResetAt||w.resetAt)-durations[w.slot]).toISOString(),startInferred:true,observedAt:w.firstSeenAt||source.firstSeenAt,source:source.source,sourceFreshness:source.confidence})).filter(w=>Date.parse(w.observedAt)>=Date.parse(w.startAt)&&Date.parse(w.observedAt)<Date.parse(w.resetAt));}
module.exports={sanitize,ingest,availability,observations,FRESH_MS,durations};

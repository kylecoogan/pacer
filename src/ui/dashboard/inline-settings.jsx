import React,{useEffect,useState} from 'react';
import {ArrowLeft,LoaderCircle} from 'lucide-react';
import {Settings} from '../settings/settings.jsx';
import {Fallback} from '../shared/shared.jsx';

// Keep the replay strictly local. Only opening and closing it reach the host.
// Even an unexpected method from a future control fails closed.
export function InlineSettings({page,accounts,onReturn}){
 const preview=page==='preview';
 const [boot,setBoot]=useState(null),[attempt,retry]=useState(0);
 useEffect(()=>{
  let closed=false,active=true;
  const request=window.pacerStrip.setup;
  async function close(message=''){
   if(closed)return;
   await request('cancel');
   closed=true;
   if(active)onReturn(message);
   return {saved:true};
  }
  async function simulate(method,value){
   if(method==='cancel')return close();
   if(method==='finish')return close('Preview finished. Your settings are unchanged.');
   if(method==='detect')return accounts.some(a=>a.name===value&&a.current)?'connected':'missing';
   if(method==='connect')return 'connected';
   if(method==='key-test')return true;
   throw Error('This action is unavailable in preview.');
  }
  async function call(method,value){
   if(method==='cancel')return close();
   const result=await request(method,value);
   if(method==='save'&&result?.saved){
    closed=true;
    if(active)onReturn('Settings saved.');
   }
   return result;
  }
  request(preview?'preview':'init').then(initial=>{
   if(active)setBoot({initial:{...initial,page:preview?'usage':page},call:preview?simulate:call});
  },()=>{if(active)setBoot(false)});
  return()=>{
   active=false;
   // Leaving the dashboard removes this page without a click on Cancel.
   if(!closed)request('cancel').catch(()=>{});
  };
 },[page,attempt]);
 // Settings handles Escape once it is open. Before that, or after a failed start, go straight back.
 useEffect(()=>{
  if(boot)return;
  function escape(e){if(e.key==='Escape'&&!e.defaultPrevented){e.preventDefault();onReturn()}}
  window.addEventListener('keydown',escape);
  return()=>window.removeEventListener('keydown',escape);
 },[boot,onReturn]);
 if(boot===false)return <div className="inline-error"><button type="button" className="secondary" onClick={()=>onReturn()}><ArrowLeft/> Dashboard</button>
  <Fallback message="Pacer couldn’t open settings." action={()=>{setBoot(null);retry(n=>n+1)}}/></div>;
 if(!boot)return <div className="fallback" role="status"><LoaderCircle className="spin"/>Opening {preview?'preview':'settings'}…</div>;
 return <Settings {...boot} embedded preview={preview}/>;
}

import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Brand,ScreenGuard} from '../shared/shared.jsx';
import {ShieldCheck,Shield,Wifi,Check,Smartphone,ArrowRight,ChevronDown,Link2Off,LoaderCircle,Tablet,Monitor} from 'lucide-react';
import {HomeScreenGuide} from './home-screen.jsx';
import appIcon from '../../../assets/28-Quarter-1024.png';
import './phone.css';
const api=window.pacerStrip;
const modes=[
 ['tailscale','Tailscale only',Shield,'Encrypted between your devices. No public certificate record. Your browser may say “Not Secure” because it can’t see the tunnel.'],
 ['tailscale-https','Tailscale + HTTPS',ShieldCheck,'Your browser also verifies the computer’s identity. Tailscale handles the certificate automatically. The computer’s Tailscale name can appear in a permanent public certificate log.'],
 ['wifi','Same Wi-Fi',Wifi,'No Tailscale needed. Both devices must stay on the same trusted network. The local link uses unencrypted HTTP.']
];
function Choose({choice,choose,network,select,addresses,start,disabled}){
 const wifi=choice==='wifi';
 return <>
  <h1>Connect your phone</h1>
  <p>Check usage away from your desk. Your dashboard stays open. Each phone starts with read-only access. You can approve controls here after pairing.</p>
  <fieldset disabled={disabled}><legend>Choose a connection</legend>
   {modes.map(([id,label,Icon,description])=><label key={id} className="connection-choice">
    <Icon/><span><b>{label}</b><small>{description}</small></span>
    <input type="radio" id={'use-'+id} name="method" checked={choice===id} onChange={()=>choose(id)}/>
   </label>)}
  </fieldset>
  {wifi?<label className="address">Computer address
   <select id="network" value={network} onChange={e=>select(e.target.value)} disabled={disabled||!addresses.length}>
    {addresses.length?addresses.map(n=><option value={n.address} key={n.address}>{n.name} · {n.address}</option>):<option value="">Connect to a trusted Wi-Fi network</option>}
   </select>
  </label>:<p className="connection-hint">Connect both devices to your private Tailscale network first. Neither Tailscale option makes your usage public.</p>}
  <button className="primary" id="start" disabled={disabled||wifi&&!network} onClick={()=>start(wifi?network:choice)}>
    {choice==='tailscale-https'?'Enable HTTPS and show QR code':'Show pairing code'}<ArrowRight/>
  </button>
 </>;
}
function Code({state:s}){
 const [show,set]=useState(false);
 const code=new URL(s.url).hash.slice(1);
 const minutes=Math.max(1,Math.ceil((Date.parse(s.expiresAt)-Date.now())/60000));
 return <div className="qr-body">
  <img id="qr" width="234" height="234" alt="One-time Pacer pairing code" src={s.qr}/>
  <p>One use · Expires in {minutes} min</p>
  <button className="text-link" type="button" id="reveal-code" onClick={()=>set(!show)} aria-expanded={show}>
   {show?'Hide manual code':'Can’t scan?'}<ChevronDown/>
  </button>
  {show&&<div className="manual-join">
   <p>Open <strong>{s.origin}</strong> on the device. Type this code exactly as shown.</p>
   <code id="manual-code">{code.match(/.{1,5}/g).join(' ')}</code>
  </div>}
 </div>;
}
function Devices({devices,forget,permission,busy,wifi}){
 const [pending,ask]=useState(null);
 if(!devices.length)return null;
 return <section className="saved-devices">
  <h2>Paired devices</h2>
  <p className="pair-match">Match the ID in Mobile view on your phone before allowing controls.</p>
  <ul id="devices">{devices.map(device=>{
   const Icon=device.label==='Phone'?Smartphone:device.label==='iPad'?Tablet:Monitor;
   const code=device.id.slice(-8).toUpperCase();
   const date=new Date(device.lastSeenAt).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
   const confirming=pending?.id===device.id?pending.action:null;
   const setAccess=value=>{ask(null);permission(device.id,value)};
   return <li key={device.id}>
    <div className="line device-row"><Icon/>
     <div><strong>{device.label} · <span className="pair-code">{code}</span></strong><small>Last connected {date}</small>
      <small className="access-level" data-enabled={device.control}>{device.control?'Controls allowed':'Read-only'}</small>
     </div>
     {!confirming&&<div className="device-actions">
      <button type="button" disabled={busy} aria-label={'Forget '+device.label+' '+code} onClick={()=>ask({id:device.id,action:'forget'})}>Forget</button>
      {device.control?<button type="button" className="revoke-control" disabled={busy} onClick={()=>setAccess(false)}>Revoke controls</button>:
       device.canApprove?<button type="button" className="grant" disabled={busy} onClick={()=>ask({id:device.id,action:'grant'})}>Allow controls</button>:null}
     </div>}
    </div>
    {confirming==='forget'&&<div className="confirmation">
     <p>Disconnect this device? It will need a new code to reconnect.</p>
     <button id="confirm-forget" disabled={busy} onClick={()=>{ask(null);forget(device.id)}}>Forget device</button>
     <button type="button" disabled={busy} onClick={()=>ask(null)}>Cancel</button>
    </div>}
    {confirming==='grant'&&device.canApprove&&!device.control&&<div className="confirmation">
     <h3>Allow {device.label} {code} to control Pacer?</h3>
     <p>Anyone using this paired browser can refresh providers, change your schedule and shortcuts, and update agent preferences, instructions and hooks on this computer.</p>
     <p>Approve once. Access continues after restarts until you choose <b>Revoke controls</b>. Revoking keeps the dashboard view.</p>
     {wifi&&<p className="wifi-caution">This Wi-Fi connection is unencrypted. Only continue if you trust everyone on this network. Tailscale encrypts the connection.</p>}
     <button id="confirm-control" className="primary" disabled={busy} onClick={()=>setAccess(true)}>Allow until revoked</button>
     <button type="button" disabled={busy} onClick={()=>ask(null)}>Cancel</button>
    </div>}
   </li>
  })}</ul>
 </section>
}
function Pairing(){
 const [s,update]=useState(null),[choice,choose]=useState('tailscale'),[address,select]=useState('');
 const [busy,setBusy]=useState(false),[failure,warn]=useState('');
 const inflight=useRef(false);
 useEffect(()=>{
  let initialized=false;
  function receive(next){
   if(!next)return;
   if(!initialized){choose(next.transport);if(next.address)select(next.address);initialized=true}
   update(next);
  }
  const remove=api.onPhoneState(receive);
  api.phoneState().then(receive).catch(()=>warn('Reopen Mobile view from Pacer to try again.'));
  return remove;
 },[]);
 async function act(op){
  if(inflight.current)return;
  inflight.current=true;setBusy(true);warn('');
  try{
   const result=await op();
   if(result===false||!result)warn('Couldn’t save that change. Try again.');
   else update(result===true?await api.phoneState():result);
  }catch{warn('Pacer couldn’t complete that change. Try again.')}
  finally{inflight.current=false;setBusy(false)}
 }
 if(!s)return <p role="status">{failure||'Checking connections…'}</p>;
 const disabled=busy||s.stopping;
 const network=s.networks.some(n=>n.address===address)?address:s.networks[0]?.address||'';
 const method=modes.find(row=>row[0]===s.transport)?.[1];
 return <main className="pairing">
  <header className="line"><Brand/><span>Mobile view</span></header>
  {s.active?<section className="share-active">
   <div className="badge"><Check/>{method} · Sharing on</div>
   {s.qr?<><h1>Scan with your camera</h1>
     <p>{s.transport==='wifi'?'Use the same Wi-Fi as this computer.':'Keep Tailscale connected on your phone.'} Scan the code and open the link. Bookmark the page to come back.</p>
     <Code key={s.expiresAt} state={s}/></>:<>
     <h1>{s.connected?'Phone connected':s.devices.length?'Ready to reconnect':'Pair your phone'}</h1>
     <p>{s.connected?'Your dashboard is available on your phone. You can close this window.':s.devices.length?'Open the bookmark on your paired device.':'The old code expired. Get a new code to connect.'}</p>
     <div className="mobile-url">{s.origin}</div>
    </>}
   <div className="pair-actions">
    <button id="pair" className="secondary" disabled={disabled||s.devices.length>=8} onClick={()=>act(()=>api.phonePair())}>{s.qr?'New code':s.devices.length?'Pair another device':'Show pairing code'}</button>
    <button id="stop" type="button" disabled={disabled} onClick={()=>act(()=>api.phoneStop())}><Link2Off/>Stop sharing</button>
   </div>
   {s.devices.length>=8&&<p>All eight slots are in use. Forget a device to pair another.</p>}
   <p className="connection-hint">Keep this computer awake with Pacer running. Stop sharing to change connection. A different address needs a new pairing.</p>
  </section>:s.starting||s.stopping?<div className="working"><LoaderCircle className="spin"/><p role="status">{s.message}</p>
   {s.starting&&<button type="button" onClick={()=>api.phoneStop().then(update)}>Cancel</button>}</div>:<>
    <Choose {...{choice,choose,network,select,disabled}} addresses={s.networks} start={value=>act(()=>api.phoneStart(value))}/>
    {s.requested&&<button id="stop" type="button" onClick={()=>act(()=>api.phoneStop())}>Stop sharing</button>}
   </>}
  <div id="status" role="status" aria-live="polite">{failure||s.error}{s.retrying?' Pacer will retry automatically.':''}</div>
  <Devices key={s.origin||'inactive'} devices={s.devices} forget={id=>act(()=>api.phoneForget(id))} permission={(id,enabled)=>act(()=>api.phoneControl(id,enabled))} busy={disabled} wifi={s.transport==='wifi'}/>
  <HomeScreenGuide desktop icon={appIcon}/>
  <button id="close" type="button" disabled={disabled} onClick={()=>window.close()}>{s.active?'Close and keep sharing':'Close window'}</button>
 </main>
}
createRoot(document.getElementById('root')).render(<ScreenGuard><Pairing/></ScreenGuard>);
